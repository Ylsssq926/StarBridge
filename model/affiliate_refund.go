package model

import (
	"errors"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type AffiliateFundingRefund struct {
	ID              int64  `json:"id" gorm:"primaryKey"`
	FundingEventID  int64  `json:"funding_event_id" gorm:"index"`
	BusinessKey     string `json:"business_key" gorm:"uniqueIndex;type:varchar(191)"`
	ActorID         int    `json:"actor_id"`
	ExpectedVersion int64  `json:"expected_version"`
	RefundedFen     int64  `json:"refunded_fen"`
	RevokedFaceFen  int64  `json:"revoked_face_value_fen"`
	PreviousTarget  int64  `json:"previous_target_fen"`
	NewTarget       int64  `json:"new_target_fen"`
	RecoveredQuota  int64  `json:"recovered_quota"`
	ReceivableQuota int64  `json:"receivable_quota"`
	Reason          string `json:"reason" gorm:"type:text"`
	CreatedAt       int64  `json:"created_at"`
}

type AffiliateReceivable struct {
	ID                      int64  `json:"id" gorm:"primaryKey"`
	BusinessKey             string `json:"business_key" gorm:"type:varchar(191);uniqueIndex"`
	PartnerID               int64  `json:"partner_id" gorm:"index"`
	CommissionID            int64  `json:"commission_id" gorm:"index"`
	FundingEventID          *int64 `json:"funding_event_id" gorm:"index"`
	ConsumptionAllocationID *int64 `json:"consumption_allocation_id" gorm:"index"`
	AmountQuota             int64  `json:"amount_quota"`
	RecoveredQuota          int64  `json:"recovered_quota"`
	WaivedQuota             int64  `json:"waived_quota"`
	Version                 int64  `json:"version"`
	Status                  string `json:"status" gorm:"type:varchar(32);index"`
	CreatedAt               int64  `json:"created_at"`
}

type AffiliateReceivableResolution struct {
	ID           int64  `json:"id" gorm:"primaryKey"`
	ReceivableID int64  `json:"receivable_id" gorm:"index"`
	BusinessKey  string `json:"business_key" gorm:"uniqueIndex;type:varchar(191)"`
	ActorID      int    `json:"actor_id"`
	Resolution   string `json:"resolution" gorm:"type:varchar(32)"`
	Quota        int64  `json:"quota"`
	Reason       string `json:"reason" gorm:"type:text"`
	CreatedAt    int64  `json:"created_at"`
}

type AffiliateRefundCommand struct {
	FundingEventID  int64
	ActorID         int
	BusinessKey     string
	ExpectedVersion int64
	RefundedFen     int64
	RevokedFaceFen  int64
	Reason          string
}

type AffiliateReceivableCommand struct {
	ReceivableID    int64
	ActorID         int
	BusinessKey     string
	ExpectedVersion int64
	Resolution      string
	Quota           int64
	Reason          string
}

func migrateAffiliateRefundModels(db *gorm.DB) error {
	return db.AutoMigrate(&AffiliateFundingRefund{}, &AffiliateReceivable{}, &AffiliateReceivableResolution{})
}

func AdjustAffiliateFunding(command AffiliateRefundCommand) error {
	if command.FundingEventID <= 0 || command.ActorID <= 0 || strings.TrimSpace(command.BusinessKey) == "" || len(command.BusinessKey) > 100 || command.ExpectedVersion < 0 || command.RefundedFen < 0 || command.RefundedFen > common.MaxWalletQuota || command.RevokedFaceFen < 0 || command.RevokedFaceFen > common.MaxWalletQuota || strings.TrimSpace(command.Reason) == "" || len(command.Reason) > 1000 {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, command.ActorID); err != nil {
			return err
		}
		var hint AffiliateFundingEvent
		if err := tx.First(&hint, command.FundingEventID).Error; err != nil {
			return err
		}
		var set *AffiliateAccountingSet
		if hint.AttributionID != nil {
			var head AffiliateCommission
			err := tx.Where("attribution_id = ?", *hint.AttributionID).First(&head).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			months := make([]string, 0)
			if head.ID != 0 && head.BudgetMonth != "" {
				months = append(months, head.BudgetMonth)
			}
			if head.Mode == AffiliateModeConsumptionWindow {
				if err := tx.Model(&AffiliateConsumptionAllocation{}).Where("attribution_id = ? AND processed_at IS NOT NULL", *hint.AttributionID).Distinct().Pluck("budget_month", &months).Error; err != nil {
					return err
				}
			}
			set, err = lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{
				AttributionID: *hint.AttributionID, BudgetMonths: months, FundingEventIDs: []int64{hint.ID}, LockRewardUser: true,
			})
			if err != nil {
				return err
			}
		}
		var event AffiliateFundingEvent
		if err := lockForUpdate(tx).First(&event, hint.ID).Error; err != nil {
			return err
		}
		var prior AffiliateFundingRefund
		err := tx.Where("business_key = ?", command.BusinessKey).First(&prior).Error
		if err == nil {
			if prior.FundingEventID != event.ID || prior.RefundedFen != command.RefundedFen || prior.RevokedFaceFen != command.RevokedFaceFen || prior.ActorID != command.ActorID || prior.Reason != command.Reason {
				return ErrAffiliateImmutable
			}
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if command.ExpectedVersion != event.Version {
			return ErrAffiliateConflict
		}
		if command.RefundedFen < event.RefundedFen || command.RevokedFaceFen < event.RevokedFaceValueFen {
			return ErrAffiliateInvalid
		}
		if event.SourceType == "redemption" {
			if event.FaceValueFen > 0 && command.RevokedFaceFen > event.FaceValueFen {
				return ErrAffiliateInvalid
			}
		} else if command.RevokedFaceFen != 0 || command.RefundedFen > event.CashBasisFen {
			return ErrAffiliateInvalid
		}
		event.RefundedFen, event.RevokedFaceValueFen = command.RefundedFen, command.RevokedFaceFen
		receipt := AffiliateFundingRefund{
			FundingEventID: event.ID, BusinessKey: command.BusinessKey, ActorID: command.ActorID, ExpectedVersion: command.ExpectedVersion,
			RefundedFen: command.RefundedFen, RevokedFaceFen: command.RevokedFaceFen, Reason: command.Reason, CreatedAt: common.GetTimestamp(),
		}
		if set != nil && set.Commission != nil {
			head := set.Commission
			receipt.PreviousTarget, receipt.NewTarget = head.TargetRewardFen, head.TargetRewardFen
			if head.Mode == AffiliateModeConsumptionWindow {
				if err := adjustAffiliateConsumptionFundingTx(tx, set, event, command.BusinessKey); err != nil {
					return err
				}
				var saved AffiliateCommission
				if err := tx.First(&saved, head.ID).Error; err != nil {
					return err
				}
				receipt.NewTarget = saved.TargetRewardFen
			} else if head.ActivationFundingID != nil && *head.ActivationFundingID == event.ID {
				target, err := affiliateRefundTarget(event, *head)
				if err != nil {
					return err
				}
				receipt.NewTarget = min(head.TargetRewardFen, target)
				if receipt.NewTarget != head.TargetRewardFen {
					oldQuota, err := AffiliateRewardQuota(head.TargetRewardFen, AffiliateQuotaSnapshot{Price: event.PriceSnapshot, QuotaPerUnit: event.QuotaPerUnitSnapshot})
					if err != nil {
						return err
					}
					newQuota, err := AffiliateRewardQuota(receipt.NewTarget, AffiliateQuotaSnapshot{Price: event.PriceSnapshot, QuotaPerUnit: event.QuotaPerUnitSnapshot})
					if err != nil {
						return err
					}
					recovered, outstanding := int64(0), int64(0)
					releasedReduction := int64(0)
					if head.ReleasedRewardFen > 0 {
						recovered, outstanding, err = reclaimAffiliateRewardTx(tx, set, &event.ID, nil, int64(oldQuota-newQuota), command.BusinessKey)
						if err != nil {
							return err
						}
						releasedReduction = head.TargetRewardFen - receipt.NewTarget
					}
					receipt.RecoveredQuota, receipt.ReceivableQuota = recovered, outstanding
					deltaFen := head.TargetRewardFen - receipt.NewTarget
					budget := set.Budgets[head.BudgetMonth]
					if budget.ID == 0 {
						return ErrAffiliateWalletInvariant
					}
					newUsed := max(int64(0), budget.UsedFen-deltaFen)
					result := tx.Model(&AffiliateMonthlyBudget{}).Where("id = ? AND version = ? AND used_fen = ?", budget.ID, budget.Version, budget.UsedFen).
						Updates(map[string]any{"used_fen": newUsed, "version": budget.Version + 1})
					if result.Error != nil {
						return result.Error
					}
					if result.RowsAffected != 1 {
						return ErrAffiliateConflict
					}
					status := head.Status
					if outstanding > 0 {
						status = "receivable"
					}
					result = tx.Model(&AffiliateCommission{}).Where("id = ? AND target_reward_fen = ?", head.ID, head.TargetRewardFen).
						Updates(map[string]any{"target_reward_fen": receipt.NewTarget, "reclaimed_reward_fen": head.ReclaimedRewardFen + releasedReduction, "status": status})
					if result.Error != nil {
						return result.Error
					}
					if result.RowsAffected != 1 {
						return ErrAffiliateConflict
					}
					entry := AffiliateLedgerEntry{
						BusinessKey: "refund:" + command.BusinessKey, PartnerID: set.Partner.ID, AttributionID: set.Attribution.ID, FundingEventID: &event.ID,
						EntryType: "refund", BudgetMonth: head.BudgetMonth, AmountFen: -deltaFen, QuotaDelta: -recovered, TargetQuota: int64(newQuota), CreatedAt: receipt.CreatedAt,
					}
					if err := tx.Create(&entry).Error; err != nil {
						return err
					}
				}
			}
		}
		result := tx.Model(&AffiliateFundingEvent{}).Where("id = ? AND version = ?", event.ID, event.Version).
			Updates(map[string]any{"refunded_fen": event.RefundedFen, "revoked_face_value_fen": event.RevokedFaceValueFen, "version": event.Version + 1})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return tx.Create(&receipt).Error
	})
}

func affiliateRefundTarget(event AffiliateFundingEvent, commission AffiliateCommission) (int64, error) {
	basis := event.CashBasisFen - event.RefundedFen
	if event.SourceType == "redemption" {
		basis = event.FaceValueFen - event.RevokedFaceValueFen
	}
	var rules AffiliatePlanRules
	if basis < 0 || common.UnmarshalJsonStr(commission.RuleSnapshot, &rules) != nil || rules.Validate() != nil {
		return 0, ErrAffiliateInvalid
	}
	var quote AffiliateRewardQuote
	var err error
	switch rules.Mode {
	case AffiliateModeQualityFirstFunding:
		quote, err = QuoteAffiliateFirstFunding(basis, *rules.Quality)
	case AffiliateModeVolumeFirstFunding:
		quote, err = QuoteAffiliateVolumeFunding(basis, *rules.Volume)
	default:
		return 0, ErrAffiliateInvalid
	}
	return min(commission.ApprovedRewardFen, quote.RewardFen), err
}

func reclaimAffiliateRewardTx(tx *gorm.DB, set *AffiliateAccountingSet, eventID, allocationID *int64, amount int64, businessKey string) (int64, int64, error) {
	if amount <= 0 {
		return 0, 0, nil
	}
	query := lockForUpdate(tx).Where("attribution_id = ? AND entry_type = ?", set.Attribution.ID, "release")
	if eventID != nil {
		query = query.Where("funding_event_id = ?", *eventID)
	}
	if allocationID != nil {
		query = query.Where("consumption_allocation_id = ?", *allocationID)
	}
	var releases []AffiliateLedgerEntry
	if err := query.Order("id").Find(&releases).Error; err != nil {
		return 0, 0, err
	}
	remaining := amount
	for _, release := range releases {
		reclaimed := min(remaining, release.RemainingTransferQuota)
		if reclaimed <= 0 {
			continue
		}
		result := tx.Model(&AffiliateLedgerEntry{}).Where("id = ? AND remaining_transfer_quota >= ?", release.ID, reclaimed).
			Update("remaining_transfer_quota", gorm.Expr("remaining_transfer_quota - ?", reclaimed))
		if result.Error != nil {
			return 0, 0, result.Error
		}
		if result.RowsAffected != 1 {
			return 0, 0, ErrAffiliateConflict
		}
		remaining -= reclaimed
		if remaining == 0 {
			break
		}
	}
	recovered := amount - remaining
	if recovered > 0 {
		result := tx.Model(&User{}).Where("id = ? AND aff_quota >= ?", set.Partner.UserID, recovered).
			Update("aff_quota", gorm.Expr("aff_quota - ?", recovered))
		if result.Error != nil {
			return 0, 0, result.Error
		}
		if result.RowsAffected != 1 {
			return 0, 0, ErrAffiliateWalletInvariant
		}
	}
	if remaining > 0 {
		receivable := AffiliateReceivable{
			BusinessKey: "receivable:" + businessKey, PartnerID: set.Partner.ID, CommissionID: set.Commission.ID,
			FundingEventID: eventID, ConsumptionAllocationID: allocationID, AmountQuota: remaining,
			Version: 1, Status: "open", CreatedAt: common.GetTimestamp(),
		}
		if err := tx.Create(&receivable).Error; err != nil {
			return 0, 0, err
		}
	}
	return recovered, remaining, nil
}

func ResolveAffiliateReceivable(command AffiliateReceivableCommand) error {
	if command.ReceivableID <= 0 || command.ActorID <= 0 || strings.TrimSpace(command.BusinessKey) == "" || len(command.BusinessKey) > 100 || command.ExpectedVersion <= 0 || (command.Resolution != "repaid" && command.Resolution != "waived") || command.Quota <= 0 || command.Quota > common.MaxWalletQuota || strings.TrimSpace(command.Reason) == "" || len(command.Reason) > 1000 {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, command.ActorID); err != nil {
			return err
		}
		var hint AffiliateReceivable
		if err := tx.First(&hint, command.ReceivableID).Error; err != nil {
			return err
		}
		var head AffiliateCommission
		if err := tx.First(&head, hint.CommissionID).Error; err != nil {
			return err
		}
		set, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{AttributionID: head.AttributionID, LockRewardUser: true})
		if err != nil {
			return err
		}
		var receipt AffiliateReceivable
		if err := lockForUpdate(tx).First(&receipt, hint.ID).Error; err != nil {
			return err
		}
		var prior AffiliateReceivableResolution
		err = tx.Where("business_key = ?", command.BusinessKey).First(&prior).Error
		if err == nil {
			if prior.ReceivableID != receipt.ID || prior.Quota != command.Quota || prior.Resolution != command.Resolution || prior.ActorID != command.ActorID || prior.Reason != command.Reason {
				return ErrAffiliateImmutable
			}
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if receipt.Version != command.ExpectedVersion || command.Quota > receipt.AmountQuota-receipt.RecoveredQuota-receipt.WaivedQuota {
			return ErrAffiliateConflict
		}
		if command.Resolution == "repaid" {
			receipt.RecoveredQuota += command.Quota
		} else {
			receipt.WaivedQuota += command.Quota
		}
		receipt.Status = "open"
		if receipt.RecoveredQuota+receipt.WaivedQuota == receipt.AmountQuota {
			receipt.Status = "resolved"
		}
		result := tx.Model(&AffiliateReceivable{}).Where("id = ? AND version = ?", receipt.ID, receipt.Version).
			Updates(map[string]any{"recovered_quota": receipt.RecoveredQuota, "waived_quota": receipt.WaivedQuota, "status": receipt.Status, "version": receipt.Version + 1})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		var outstanding int64
		if err := tx.Model(&AffiliateReceivable{}).Where("commission_id = ? AND status = ?", head.ID, "open").Count(&outstanding).Error; err != nil {
			return err
		}
		if outstanding == 0 && set.Commission.Status == "receivable" {
			status := "released"
			if head.Mode == AffiliateModeConsumptionWindow {
				status = "active"
			}
			if err := tx.Model(&AffiliateCommission{}).Where("id = ?", head.ID).Update("status", status).Error; err != nil {
				return err
			}
		}
		entry := AffiliateLedgerEntry{
			BusinessKey: "resolution:" + command.BusinessKey, PartnerID: set.Partner.ID, AttributionID: head.AttributionID,
			EntryType: "receivable_" + command.Resolution, TargetQuota: command.Quota, CreatedAt: common.GetTimestamp(),
		}
		if err := tx.Create(&entry).Error; err != nil {
			return err
		}
		resolution := AffiliateReceivableResolution{ReceivableID: receipt.ID, BusinessKey: command.BusinessKey, ActorID: command.ActorID, Resolution: command.Resolution, Quota: command.Quota, Reason: command.Reason, CreatedAt: common.GetTimestamp()}
		return tx.Create(&resolution).Error
	})
}

func affiliateRefundAllocationKey(businessKey string, allocationID int64) string {
	return fmt.Sprintf("%s:allocation:%d", businessKey, allocationID)
}
