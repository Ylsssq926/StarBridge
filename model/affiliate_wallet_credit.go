package model

import (
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

type AffiliateTransferCommand struct {
	UserID    int
	Quota     int
	RequestID string
}

type AffiliateWalletCreditReceipt struct {
	ID          int64  `json:"id" gorm:"primaryKey"`
	UserID      int    `json:"user_id" gorm:"uniqueIndex:idx_affiliate_wallet_credit_version,priority:1"`
	BusinessKey string `json:"business_key" gorm:"type:varchar(128);uniqueIndex"`
	Quota       int    `json:"quota"`
	Version     int64  `json:"version" gorm:"uniqueIndex:idx_affiliate_wallet_credit_version,priority:2"`
	CacheSynced bool   `json:"cache_synced" gorm:"index"`
	CreatedAt   int64  `json:"created_at"`
}

func affiliateWalletCreditVersionKey(userID int) string {
	return fmt.Sprintf("auth:user:affiliate-credit-version:{%s}", getUserCacheKey(userID))
}

func migrateAffiliateWalletCreditModels(db *gorm.DB) error {
	return db.AutoMigrate(&AffiliateWalletCreditReceipt{})
}

func TransferAffiliateRewards(command AffiliateTransferCommand) error {
	if command.UserID <= 0 || int64(command.Quota) < int64(common.QuotaPerUnit) {
		return common.NewMessage("Minimum transfer quota is {{min}}!", map[string]any{"min": logger.FormatQuota(common.QuotaFromFloat(common.QuotaPerUnit))})
	}
	if err := common.ValidateWalletQuota(command.Quota); err != nil {
		return err
	}
	requestID := strings.TrimSpace(command.RequestID)
	if requestID == "" {
		requestID = common.NewRequestId()
	}
	if len(requestID) > 68 || strings.HasPrefix(requestID, "credit:") {
		return ErrAffiliateInvalid
	}
	businessKey := fmt.Sprintf("transfer:user:%d:%s", command.UserID, requestID)
	var receipt AffiliateWalletCreditReceipt
	err := DB.Transaction(func(tx *gorm.DB) error {
		var prior AffiliateWalletCreditReceipt
		priorErr := tx.Where("user_id = ? AND business_key = ?", command.UserID, businessKey).First(&prior).Error
		if priorErr == nil {
			if prior.Quota != command.Quota {
				return ErrAffiliateWalletConflict
			}
			receipt = prior
			return nil
		}
		if !errors.Is(priorErr, gorm.ErrRecordNotFound) {
			return priorErr
		}
		if !operation_setting.IsPaymentComplianceConfirmed() {
			return ErrAffiliateReleaseBlocked
		}
		var partner AffiliatePartner
		partnerErr := tx.Where("user_id = ?", command.UserID).First(&partner).Error
		partnerFound := partnerErr == nil
		if partnerErr != nil && !errors.Is(partnerErr, gorm.ErrRecordNotFound) {
			return partnerErr
		}
		if partnerFound {
			if err := lockForUpdate(tx).First(&partner, partner.ID).Error; err != nil {
				return err
			}
			if partner.Status == "paused" {
				return ErrAffiliateReleaseBlocked
			}
		}
		partnerID := int64(0)
		if partnerFound {
			partnerID = partner.ID
		}
		var releases []AffiliateLedgerEntry
		if partnerFound {
			var attributionHints []AffiliateAttribution
			if err := tx.Where("partner_id = ?", partner.ID).Order("id").Find(&attributionHints).Error; err != nil {
				return err
			}
			hintIDs := make([]int64, 0, len(attributionHints))
			for _, attribution := range attributionHints {
				hintIDs = append(hintIDs, attribution.ID)
			}
			var releaseHints []AffiliateLedgerEntry
			if len(hintIDs) > 0 {
				if err := tx.Where("attribution_id IN ? AND entry_type = ? AND remaining_transfer_quota > 0", hintIDs, "release").Order("id").Find(&releaseHints).Error; err != nil {
					return err
				}
			}
			fundingIDs := make([]int64, 0, len(releaseHints))
			months := make([]string, 0, len(releaseHints))
			for _, entry := range releaseHints {
				if entry.FundingEventID != nil {
					fundingIDs = append(fundingIDs, *entry.FundingEventID)
				}
				if entry.BudgetMonth != "" {
					months = append(months, entry.BudgetMonth)
				}
			}
			for _, attributionHint := range attributionHints {
				set, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{
					AttributionID: attributionHint.ID, BudgetMonths: months, FundingEventIDs: fundingIDs,
				})
				if err != nil {
					return err
				}
				if set.Partner.Status == "paused" {
					return ErrAffiliateReleaseBlocked
				}
			}
			var receivables int64
			if err := tx.Model(&AffiliateReceivable{}).Where("partner_id = ? AND status = ? AND amount_quota > recovered_quota + waived_quota", partner.ID, "open").Count(&receivables).Error; err != nil {
				return err
			}
			if receivables > 0 {
				return ErrAffiliateReleaseBlocked
			}
			if err := lockForUpdate(tx).Where("attribution_id IN ? AND entry_type = ? AND remaining_transfer_quota > 0", hintIDs, "release").Order("id").Find(&releases).Error; err != nil {
				return err
			}
		}
		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "aff_quota", "aff_history", "affiliate_wallet_tracked", "affiliate_wallet_credit_version").First(&user, command.UserID).Error; err != nil {
			return err
		}
		var lockedPrior AffiliateWalletCreditReceipt
		lockedPriorErr := tx.Where("user_id = ? AND business_key = ?", command.UserID, businessKey).First(&lockedPrior).Error
		if lockedPriorErr == nil {
			if lockedPrior.Quota != command.Quota {
				return ErrAffiliateWalletConflict
			}
			receipt = lockedPrior
			return nil
		}
		if !errors.Is(lockedPriorErr, gorm.ErrRecordNotFound) {
			return lockedPriorErr
		}
		if command.Quota > user.AffQuota || user.AffQuota < 0 {
			return common.NewMessage("Invitation quota is insufficient!")
		}
		if user.AffHistoryQuota < 0 || user.AffiliateWalletCreditVersion == math.MaxInt64 {
			return ErrAffiliateWalletInsufficient
		}
		if int64(user.Quota) > int64(common.MaxWalletQuota)-int64(command.Quota) {
			return ErrWalletQuotaLimitExceeded
		}
		var opening AffiliateLedgerEntry
		err := tx.Where("business_key = ?", fmt.Sprintf("affiliate-opening:%d", user.Id)).First(&opening).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			var released int64
			for _, entry := range releases {
				released += entry.RemainingTransferQuota
			}
			openingQuota := int64(user.AffQuota) - released
			if openingQuota < 0 {
				return ErrAffiliateWalletInvariant
			}
			opening = AffiliateLedgerEntry{
				BusinessKey: fmt.Sprintf("affiliate-opening:%d", user.Id), PartnerID: partnerID,
				EntryType: "opening", QuotaDelta: openingQuota, TargetQuota: openingQuota,
				RemainingTransferQuota: openingQuota, CreatedAt: common.GetTimestamp(),
			}
			if err := tx.Create(&opening).Error; err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		sources := make([]AffiliateLedgerEntry, 0, len(releases)+1)
		sources = append(sources, releases...)
		if opening.RemainingTransferQuota > 0 {
			sources = append(sources, opening)
		}
		remaining := int64(command.Quota)
		allocations := make([]AffiliateWalletAllocation, 0, len(sources))
		for _, source := range sources {
			if remaining == 0 {
				break
			}
			moved := min(remaining, source.RemainingTransferQuota)
			if moved == 0 {
				continue
			}
			result := tx.Model(&AffiliateLedgerEntry{}).Where("id = ? AND remaining_transfer_quota >= ?", source.ID, moved).
				Update("remaining_transfer_quota", gorm.Expr("remaining_transfer_quota - ?", moved))
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateConflict
			}
			allocations = append(allocations, AffiliateWalletAllocation{LotID: source.ID, Quota: moved})
			remaining -= moved
		}
		if remaining != 0 {
			return ErrAffiliateWalletInvariant
		}
		version := user.AffiliateWalletCreditVersion + 1
		if user.AffiliateWalletTracked {
			fundingByID := make(map[int64]AffiliateFundingEvent, len(releases))
			fundingIDs := make([]int64, 0, len(releases))
			for _, release := range releases {
				if release.FundingEventID != nil {
					fundingIDs = append(fundingIDs, *release.FundingEventID)
				}
			}
			if len(fundingIDs) > 0 {
				var fundingEvents []AffiliateFundingEvent
				if err := tx.Where("id IN ?", fundingIDs).Find(&fundingEvents).Error; err != nil {
					return err
				}
				for _, event := range fundingEvents {
					fundingByID[event.ID] = event
				}
			}
			for _, allocation := range allocations {
				var source AffiliateLedgerEntry
				if err := tx.First(&source, allocation.LotID).Error; err != nil {
					return err
				}
				kind, sourceType := "opening", "affiliate_opening"
				sourceID := fmt.Sprintf("%s:source:%d", businessKey, source.ID)
				var fundingID *int64
				var basisFen int64
				var evidenceStatus, priceSnapshot, quotaPerUnitSnapshot string
				if source.EntryType == "release" {
					kind, sourceType = "commission", "affiliate_transfer"
					if source.FundingEventID != nil {
						if event, ok := fundingByID[*source.FundingEventID]; ok {
							fundingID = source.FundingEventID
							basisFen, evidenceStatus = event.CashBasisFen, event.EvidenceStatus
							priceSnapshot, quotaPerUnitSnapshot = event.PriceSnapshot, event.QuotaPerUnitSnapshot
							if event.SourceType == "redemption" {
								basisFen = event.FaceValueFen
							}
						}
					}
				}
				creditBusinessKey := fmt.Sprintf("%s:source:%d", businessKey, source.ID)
				sourceID = creditBusinessKey
				if err := ApplyAffiliateWalletCreditTx(tx, AffiliateWalletCreditCommand{
					UserID: user.Id, BusinessKey: creditBusinessKey, SourceType: sourceType, SourceID: sourceID,
					Kind: kind, Quota: allocation.Quota, FundingEventID: fundingID, BasisFen: basisFen,
					EvidenceStatus: evidenceStatus, PriceSnapshot: priceSnapshot, QuotaPerUnitSnapshot: quotaPerUnitSnapshot,
				}); err != nil {
					return err
				}
			}
			result := tx.Model(&User{}).Where("id = ? AND aff_quota = ? AND affiliate_wallet_credit_version = ?", user.Id, user.AffQuota, user.AffiliateWalletCreditVersion).
				Updates(map[string]any{
					"aff_quota":                       gorm.Expr("aff_quota - ?", command.Quota),
					"affiliate_wallet_credit_version": version,
				})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateWalletConflict
			}
		} else {
			result := tx.Model(&User{}).Where("id = ? AND aff_quota = ? AND quota = ? AND affiliate_wallet_credit_version = ? AND quota <= ? AND aff_quota >= ?", user.Id, user.AffQuota, user.Quota, user.AffiliateWalletCreditVersion, int64(common.MaxWalletQuota)-int64(command.Quota), command.Quota).
				Updates(map[string]any{
					"aff_quota":                       gorm.Expr("aff_quota - ?", command.Quota),
					"quota":                           gorm.Expr("quota + ?", command.Quota),
					"affiliate_wallet_credit_version": version,
				})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateConflict
			}
		}
		now := common.GetTimestamp()
		receipt = AffiliateWalletCreditReceipt{UserID: user.Id, BusinessKey: businessKey, Quota: command.Quota, Version: version, CreatedAt: now}
		if err := tx.Create(&receipt).Error; err != nil {
			return err
		}
		for _, allocation := range allocations {
			sourceID := allocation.LotID
			var source AffiliateLedgerEntry
			if err := tx.First(&source, sourceID).Error; err != nil {
				return err
			}
			transfer := AffiliateLedgerEntry{
				BusinessKey: fmt.Sprintf("%s:source:%d", businessKey, sourceID), PartnerID: source.PartnerID,
				SourceLedgerEntryID: &sourceID, AttributionID: source.AttributionID, FundingEventID: source.FundingEventID,
				EntryType: "transfer", EvidenceCompletedAt: source.EvidenceCompletedAt, BudgetMonth: source.BudgetMonth,
				AmountFen: source.AmountFen, QuotaDelta: -allocation.Quota, TargetQuota: allocation.Quota, CreatedAt: now,
			}
			if err := tx.Create(&transfer).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if err := syncAffiliateWalletCreditReceipt(receipt); err != nil {
		common.SysLog(common.LogText("failed to sync affiliate wallet credit receipt %d: %s", receipt.ID, err.Error()))
	}
	rearmWalletQuotaReminderIfRecovered(command.UserID)
	return nil
}

func syncAffiliateWalletCreditReceipt(receipt AffiliateWalletCreditReceipt) error {
	if receipt.ID <= 0 || receipt.UserID <= 0 || receipt.Version <= 0 || receipt.Quota <= 0 {
		return ErrAffiliateInvalid
	}
	if !common.RedisEnabled {
		return nil
	}
	persisted := AffiliateWalletCreditReceipt{}
	if err := DB.First(&persisted, receipt.ID).Error; err != nil {
		return err
	}
	if persisted.UserID != receipt.UserID || persisted.Version != receipt.Version || persisted.BusinessKey != receipt.BusinessKey || persisted.Quota != receipt.Quota {
		return ErrAffiliateWalletConflict
	}
	cached, exists, err := readAffiliateWalletCreditCache(receipt.UserID)
	if err != nil {
		return err
	}
	if !exists {
		user, err := GetUserById(receipt.UserID, false)
		if err != nil {
			return err
		}
		if user.AffiliateWalletCreditVersion < receipt.Version {
			return ErrUserAuthCachePending
		}
		if err := populateUserCache(*user); err != nil {
			return err
		}
		cached, exists, err = readAffiliateWalletCreditCache(receipt.UserID)
		if err != nil {
			return err
		}
		if !exists || cached.AffiliateWalletCreditVersion < receipt.Version || cached.AffiliateWalletCreditHydratedVersion < receipt.Version {
			return ErrUserAuthCachePending
		}
	}
	if cached.AffiliateWalletCreditVersion < receipt.Version && cached.AffiliateWalletCreditVersion+1 != receipt.Version {
		return ErrUserAuthCachePending
	}
	if err := applyAffiliateWalletCreditCache(receipt, cached); err != nil {
		return err
	}
	result := DB.Model(&AffiliateWalletCreditReceipt{}).
		Where("id = ? AND user_id = ? AND version = ? AND business_key = ? AND quota = ?", receipt.ID, receipt.UserID, receipt.Version, receipt.BusinessKey, receipt.Quota).
		Update("cache_synced", true)
	return result.Error
}

func ProcessPendingAffiliateWalletCredits(limit int) (int, error) {
	if !common.RedisEnabled {
		return 0, nil
	}
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	var receipts []AffiliateWalletCreditReceipt
	if err := DB.Where("cache_synced = ?", false).Order("user_id, version").Limit(limit).Find(&receipts).Error; err != nil {
		return 0, err
	}
	processed := 0
	for _, receipt := range receipts {
		if err := syncAffiliateWalletCreditReceipt(receipt); err != nil {
			return processed, err
		}
		processed++
	}
	return processed, nil
}
