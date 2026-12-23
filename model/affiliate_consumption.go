package model

import (
	"context"
	"errors"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type AffiliateConsumptionAllocation struct {
	ID                   int64  `json:"id" gorm:"primaryKey"`
	WalletOperationID    int64  `json:"wallet_operation_id" gorm:"uniqueIndex:idx_affiliate_consumption_operation_lot,priority:1;index"`
	FundingLotID         int64  `json:"funding_lot_id" gorm:"uniqueIndex:idx_affiliate_consumption_operation_lot,priority:2;index"`
	AttributionID        int64  `json:"attribution_id" gorm:"index"`
	FundingEventID       *int64 `json:"funding_event_id" gorm:"index"`
	UserID               int    `json:"user_id" gorm:"index"`
	ConsumedQuota        int64  `json:"consumed_quota"`
	CorrectedQuota       int64  `json:"corrected_quota"`
	ConsumedValueFen     int64  `json:"consumed_value_fen"`
	TheoreticalRewardFen int64  `json:"theoretical_reward_fen"`
	ProcessedRewardFen   int64  `json:"processed_reward_fen"`
	IssuedRewardFen      int64  `json:"issued_reward_fen"`
	BudgetTruncatedFen   int64  `json:"budget_truncated_fen"`
	TargetRewardFen      int64  `json:"target_reward_fen"`
	TargetRewardQuota    int64  `json:"target_reward_quota"`
	SourceBasisFen       int64  `json:"source_basis_fen"`
	SourceRefundedFen    int64  `json:"source_refunded_fen"`
	ReleasedRewardFen    int64  `json:"released_reward_fen"`
	ReleasedRewardQuota  int64  `json:"released_reward_quota"`
	ReclaimedRewardQuota int64  `json:"reclaimed_reward_quota"`
	EvidenceCompletedAt  int64  `json:"evidence_completed_at"`
	BudgetMonth          string `json:"budget_month" gorm:"type:varchar(7);index"`
	FinalizedAt          int64  `json:"finalized_at"`
	ProcessedAt          *int64 `json:"processed_at" gorm:"index"`
	BlockedReason        string `json:"blocked_reason" gorm:"type:varchar(128)"`
	Version              int64  `json:"version"`
}

type AffiliateConsumptionSource struct {
	FundingLotID       int64 `json:"funding_lot_id" gorm:"primaryKey;autoIncrement:false"`
	AttributionID      int64 `json:"attribution_id" gorm:"index"`
	ConsumedQuota      int64 `json:"consumed_quota"`
	ProcessedRewardFen int64 `json:"processed_reward_fen"`
	ApprovedRewardFen  int64 `json:"approved_reward_fen"`
	TargetRewardFen    int64 `json:"target_reward_fen"`
	TargetRewardQuota  int64 `json:"target_reward_quota"`
	Version            int64 `json:"version"`
}

func migrateAffiliateConsumptionModels(db *gorm.DB) error {
	return db.AutoMigrate(&AffiliateConsumptionAllocation{}, &AffiliateConsumptionSource{})
}

func recordAffiliateConsumptionAllocationsTx(tx *gorm.DB, operation AffiliateWalletOperation, allocations []AffiliateWalletAllocation) error {
	if operation.Status != "finalized" || operation.FinalizedAt == nil || operation.Purpose == "subscription" {
		return nil
	}
	var attribution AffiliateAttribution
	if err := tx.Where("invitee_id = ?", operation.UserID).First(&attribution).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return err
	}
	amounts := make(map[int64]int64, len(allocations))
	for _, allocation := range allocations {
		amounts[allocation.LotID] += allocation.Quota
	}
	for lotID, quota := range amounts {
		var lot AffiliateFundingLot
		if err := tx.First(&lot, lotID).Error; err != nil {
			return err
		}
		if lot.UserID != operation.UserID || lot.Kind != "paid" || lot.FundingEventID == nil || quota <= 0 {
			continue
		}
		row := AffiliateConsumptionAllocation{
			WalletOperationID: operation.ID, FundingLotID: lotID, AttributionID: attribution.ID,
			FundingEventID: lot.FundingEventID, UserID: operation.UserID, ConsumedQuota: quota,
			FinalizedAt: *operation.FinalizedAt, Version: 1,
		}
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
	}
	return nil
}

func ProcessAffiliateConsumptionContext(ctx context.Context, limit int) (int, error) {
	finalized := DB.Model(&AffiliateWalletOperation{}).Select("id").Where("status = ? AND finalized_at IS NOT NULL", "finalized")
	activeAttributions := DB.Model(&AffiliateCommission{}).Select("attribution_id").Where("mode = ?", AffiliateModeConsumptionWindow)
	confirmed := DB.Model(&AffiliateFundingEvent{}).Select("id").Where("evidence_status = ? AND evidence_completed_at IS NOT NULL", AffiliateFundingConfirmed)
	var allocations []AffiliateConsumptionAllocation
	if err := DB.WithContext(ctx).Where("processed_at IS NULL AND wallet_operation_id IN (?) AND attribution_id IN (?) AND funding_event_id IN (?)", finalized, activeAttributions, confirmed).
		Order("wallet_operation_id, id").Limit(affiliateProcessLimit(limit)).Find(&allocations).Error; err != nil {
		return 0, err
	}
	processed := 0
	for _, allocation := range allocations {
		if err := ctx.Err(); err != nil {
			return processed, err
		}
		changed, err := processAffiliateConsumptionAllocation(ctx, allocation.ID)
		if err != nil {
			return processed, err
		}
		if changed {
			processed++
		}
	}
	if _, err := releasePendingAffiliateConsumptionContext(ctx, limit); err != nil {
		return processed, err
	}
	return processed, nil
}

func releasePendingAffiliateConsumptionContext(ctx context.Context, limit int) (int, error) {
	var rows []AffiliateConsumptionAllocation
	if err := DB.WithContext(ctx).Where("processed_at IS NOT NULL AND target_reward_fen > released_reward_fen").Order("id").Limit(affiliateProcessLimit(limit)).Find(&rows).Error; err != nil {
		return 0, err
	}
	released := 0
	for _, hint := range rows {
		if err := ctx.Err(); err != nil {
			return released, err
		}
		err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			set, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{
				AttributionID: hint.AttributionID, BudgetMonths: []string{hint.BudgetMonth},
				FundingEventIDs: []int64{*hint.FundingEventID}, LockRewardUser: true,
			})
			if err != nil {
				return err
			}
			if set.Commission == nil {
				return ErrAffiliateWalletInvariant
			}
			if !operation_setting.IsPaymentComplianceConfirmed() || set.Partner.Status == "paused" || set.RewardUser.Status != common.UserStatusEnabled {
				return ErrAffiliateReleaseBlocked
			}
			var receivables int64
			if err := tx.Model(&AffiliateReceivable{}).Where("partner_id = ? AND status = ? AND amount_quota > recovered_quota + waived_quota", set.Partner.ID, "open").Count(&receivables).Error; err != nil {
				return err
			}
			if receivables > 0 {
				return ErrAffiliateReleaseBlocked
			}
			var row AffiliateConsumptionAllocation
			if err := lockForUpdate(tx).First(&row, hint.ID).Error; err != nil {
				return err
			}
			fen := row.TargetRewardFen - row.ReleasedRewardFen
			quota := row.TargetRewardQuota - row.ReleasedRewardQuota
			if fen <= 0 {
				return nil
			}
			user := set.RewardUser
			if quota < 0 || user.AffQuota < 0 || user.AffHistoryQuota < 0 || quota > common.MaxWalletQuota-int64(user.AffQuota) || quota > common.MaxWalletQuota-int64(user.AffHistoryQuota) {
				return ErrWalletQuotaLimitExceeded
			}
			result := tx.Model(&User{}).Where("id = ? AND aff_quota = ? AND aff_history = ?", user.Id, user.AffQuota, user.AffHistoryQuota).
				Updates(map[string]any{"aff_quota": int64(user.AffQuota) + quota, "aff_history": int64(user.AffHistoryQuota) + quota})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 && quota != 0 {
				return ErrAffiliateConflict
			}
			entry := AffiliateLedgerEntry{
				BusinessKey: "release:consumption:" + strconv.FormatInt(row.ID, 10), PartnerID: set.Partner.ID,
				AttributionID: row.AttributionID, FundingEventID: row.FundingEventID, ConsumptionAllocationID: &row.ID,
				EntryType: "release", EvidenceCompletedAt: &row.EvidenceCompletedAt, BudgetMonth: row.BudgetMonth,
				AmountFen: fen, QuotaDelta: quota, TargetQuota: quota, RemainingTransferQuota: quota, CreatedAt: common.GetTimestamp(),
			}
			if err := tx.Create(&entry).Error; err != nil {
				return err
			}
			if err := tx.Model(&AffiliateCommission{}).Where("id = ?", set.Commission.ID).Update("released_reward_fen", gorm.Expr("released_reward_fen + ?", fen)).Error; err != nil {
				return err
			}
			result = tx.Model(&AffiliateConsumptionAllocation{}).Where("id = ? AND version = ?", row.ID, row.Version).
				Updates(map[string]any{"released_reward_fen": row.TargetRewardFen, "released_reward_quota": row.TargetRewardQuota, "version": row.Version + 1})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateConflict
			}
			released++
			return nil
		})
		if err != nil && !errors.Is(err, ErrAffiliateReleaseBlocked) {
			return released, err
		}
	}
	return released, nil
}

func adjustAffiliateConsumptionFundingTx(tx *gorm.DB, set *AffiliateAccountingSet, funding AffiliateFundingEvent, businessKey string) error {
	rows := []AffiliateConsumptionAllocation{}
	if err := lockForUpdate(tx).Where("funding_event_id = ? AND released_reward_fen > 0", funding.ID).Order("id").Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		var lot AffiliateFundingLot
		if err := lockForUpdate(tx).First(&lot, row.FundingLotID).Error; err != nil {
			return err
		}
		var head AffiliateCommission
		if err := lockForUpdate(tx).First(&head, set.Commission.ID).Error; err != nil {
			return err
		}
		var rules AffiliatePlanRules
		if common.UnmarshalJsonStr(head.RuleSnapshot, &rules) != nil || rules.Consumption == nil {
			return ErrAffiliateInvalid
		}
		row.SourceBasisFen = funding.CashBasisFen
		row.SourceRefundedFen = funding.RefundedFen
		if funding.SourceType == "redemption" {
			row.SourceBasisFen = funding.FaceValueFen
			row.SourceRefundedFen = funding.RevokedFaceValueFen
		}
		_, targetFen, err := affiliateConsumptionRewardTarget(funding, lot, row.ConsumedQuota-row.CorrectedQuota, *rules.Consumption)
		if err != nil {
			return err
		}
		if targetFen >= row.ReleasedRewardFen {
			continue
		}
		deltaFen := row.ReleasedRewardFen - targetFen
		budget, ok := set.Budgets[row.BudgetMonth]
		if !ok || budget.UsedFen < deltaFen {
			return ErrAffiliateWalletInvariant
		}
		budgetResult := tx.Model(&AffiliateMonthlyBudget{}).Where("id = ? AND version = ? AND used_fen = ?", budget.ID, budget.Version, budget.UsedFen).
			Updates(map[string]any{"used_fen": budget.UsedFen - deltaFen, "version": budget.Version + 1})
		if budgetResult.Error != nil {
			return budgetResult.Error
		}
		if budgetResult.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		budget.UsedFen -= deltaFen
		budget.Version++
		set.Budgets[row.BudgetMonth] = budget
		snapshot := AffiliateQuotaSnapshot{Price: funding.PriceSnapshot, QuotaPerUnit: funding.QuotaPerUnitSnapshot}
		oldQuota, err := AffiliateRewardQuota(row.ReleasedRewardFen, snapshot)
		if err != nil {
			return err
		}
		newQuota, err := AffiliateRewardQuota(targetFen, snapshot)
		if err != nil {
			return err
		}
		delta := int64(oldQuota - newQuota)
		recovered, receivableQuota, err := reclaimAffiliateRewardTx(tx, set, nil, &row.ID, delta, affiliateRefundAllocationKey(businessKey, row.ID))
		if err != nil {
			return err
		}
		result := tx.Model(&AffiliateConsumptionAllocation{}).Where("id = ? AND version = ?", row.ID, row.Version).Updates(map[string]any{
			"corrected_quota": row.CorrectedQuota, "released_reward_fen": targetFen, "released_reward_quota": newQuota,
			"reclaimed_reward_quota": row.ReclaimedRewardQuota + recovered, "version": row.Version + 1,
		})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		head.TargetRewardFen = max(int64(0), head.TargetRewardFen-(row.ReleasedRewardFen-targetFen))
		head.ReclaimedRewardFen += row.ReleasedRewardFen - targetFen
		status := head.Status
		if receivableQuota > 0 {
			status = "receivable"
		} else if status == "receivable" {
			status = "active"
		}
		if err := tx.Model(&AffiliateCommission{}).Where("id = ?", head.ID).Updates(map[string]any{"target_reward_fen": head.TargetRewardFen, "reclaimed_reward_fen": head.ReclaimedRewardFen, "status": status}).Error; err != nil {
			return err
		}
		entry := AffiliateLedgerEntry{
			BusinessKey: affiliateRefundAllocationKey(businessKey, row.ID), PartnerID: set.Partner.ID,
			AttributionID: row.AttributionID, FundingEventID: &funding.ID, ConsumptionAllocationID: &row.ID,
			EntryType: "refund", EvidenceCompletedAt: &row.EvidenceCompletedAt, BudgetMonth: row.BudgetMonth,
			AmountFen: -(row.ReleasedRewardFen - targetFen), QuotaDelta: -recovered, TargetQuota: -delta, CreatedAt: common.GetTimestamp(),
		}
		if err := tx.Create(&entry).Error; err != nil {
			return err
		}
	}
	return nil
}

func affiliateConsumptionRewardTarget(event AffiliateFundingEvent, lot AffiliateFundingLot, consumed int64, rules AffiliateConsumptionRules) (int64, int64, error) {
	basis, revoked := event.CashBasisFen, event.RefundedFen
	if event.SourceType == "redemption" {
		basis, revoked = event.FaceValueFen, event.RevokedFaceValueFen
	}
	if basis < 0 || revoked < 0 || revoked > basis || lot.OriginalQuota <= 0 || consumed < 0 || consumed > lot.OriginalQuota {
		return 0, 0, ErrAffiliateWalletInvariant
	}
	value := decimal.NewFromInt(consumed).Mul(decimal.NewFromInt(basis))
	denominator := decimal.NewFromInt(lot.OriginalQuota)
	ceiling := decimal.NewFromInt(basis - revoked).Mul(denominator)
	if value.GreaterThan(ceiling) {
		value = ceiling
	}
	valueFen, _ := value.QuoRem(denominator, 0)
	reward, _ := value.Mul(decimal.NewFromInt(rules.RateBPS)).QuoRem(denominator.Mul(decimal.NewFromInt(10000)), 0)
	return valueFen.IntPart(), reward.IntPart(), nil
}

func processAffiliateConsumptionAllocation(ctx context.Context, allocationID int64) (bool, error) {
	changed := false
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var hint AffiliateConsumptionAllocation
		if err := tx.First(&hint, allocationID).Error; err != nil {
			return err
		}
		if hint.ProcessedAt != nil || hint.FundingEventID == nil {
			return nil
		}
		var operation AffiliateWalletOperation
		if err := tx.First(&operation, hint.WalletOperationID).Error; err != nil {
			return err
		}
		if operation.Status != "finalized" || operation.FinalizedAt == nil {
			return nil
		}
		var funding AffiliateFundingEvent
		if err := tx.First(&funding, *hint.FundingEventID).Error; err != nil {
			return err
		}
		if funding.EvidenceStatus != AffiliateFundingConfirmed || funding.EvidenceCompletedAt == nil {
			return nil
		}
		completed := max(*operation.FinalizedAt, *funding.EvidenceCompletedAt)
		month := AffiliateBudgetMonth(completed)
		set, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{
			AttributionID: hint.AttributionID, FundingEventIDs: []int64{funding.ID}, BudgetMonths: []string{month},
		})
		if err != nil {
			return err
		}
		if set.Commission == nil || set.Commission.Mode != AffiliateModeConsumptionWindow {
			return nil
		}
		head := set.Commission
		var row AffiliateConsumptionAllocation
		if err := lockForUpdate(tx).First(&row, allocationID).Error; err != nil {
			return err
		}
		if row.ProcessedAt != nil {
			return nil
		}
		now := common.GetTimestamp()
		row.FinalizedAt, row.EvidenceCompletedAt, row.BudgetMonth, row.ProcessedAt = *operation.FinalizedAt, completed, month, &now
		row.Version++
		attribution := set.Attribution
		if attribution.ClosedReason != "" || attribution.ConsumeStartsAt == nil || attribution.ConsumeEndsAt == nil ||
			row.FinalizedAt < *attribution.ConsumeStartsAt || row.FinalizedAt >= *attribution.ConsumeEndsAt ||
			funding.OccurredAt < *attribution.ConsumeStartsAt || funding.OccurredAt >= *attribution.ConsumeEndsAt ||
			set.Partner.TerminatedAt != nil && (row.FinalizedAt >= *set.Partner.TerminatedAt || funding.OccurredAt >= *set.Partner.TerminatedAt) {
			row.BlockedReason = "outside_window"
			changed = true
			return tx.Save(&row).Error
		}
		if funding.AttributionID == nil || *funding.AttributionID != attribution.ID || funding.Currency != "CNY" {
			return ErrAffiliateInvalid
		}
		var lot AffiliateFundingLot
		if err := lockForUpdate(tx).First(&lot, row.FundingLotID).Error; err != nil {
			return err
		}
		if lot.UserID != row.UserID || lot.Kind != "paid" || lot.FundingEventID == nil || *lot.FundingEventID != funding.ID {
			return ErrAffiliateWalletInvariant
		}
		var rules AffiliatePlanRules
		if common.UnmarshalJsonStr(head.RuleSnapshot, &rules) != nil || rules.Validate() != nil || rules.Consumption == nil {
			return ErrAffiliateInvalid
		}
		source := AffiliateConsumptionSource{FundingLotID: lot.ID, AttributionID: attribution.ID, Version: 1}
		if err := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "funding_lot_id"}}, DoNothing: true}).Create(&source).Error; err != nil {
			return err
		}
		if err := lockForUpdate(tx).First(&source, "funding_lot_id = ?", lot.ID).Error; err != nil {
			return err
		}
		consumed := source.ConsumedQuota + row.ConsumedQuota - row.CorrectedQuota
		valueFen, target, err := affiliateConsumptionRewardTarget(funding, lot, consumed, *rules.Consumption)
		if err != nil {
			return err
		}
		increment := max(int64(0), target-source.ProcessedRewardFen)
		budget := set.Budgets[month]
		issued := min(increment, max(int64(0), head.PositiveCapFen-head.ApprovedRewardFen), budget.BudgetFen-budget.UsedFen)
		snapshot := AffiliateQuotaSnapshot{Price: funding.PriceSnapshot, QuotaPerUnit: funding.QuotaPerUnitSnapshot}
		previousQuota, err := AffiliateRewardQuota(source.ApprovedRewardFen, snapshot)
		if err != nil {
			return err
		}
		nextQuota, err := AffiliateRewardQuota(source.ApprovedRewardFen+issued, snapshot)
		if err != nil {
			return err
		}
		quota := int64(nextQuota - previousQuota)
		row.ConsumedValueFen, row.TheoreticalRewardFen, row.ProcessedRewardFen = valueFen, target, increment
		row.IssuedRewardFen, row.TargetRewardFen, row.TargetRewardQuota, row.BudgetTruncatedFen = issued, issued, quota, increment-issued
		if err := tx.Save(&row).Error; err != nil {
			return err
		}
		result := tx.Model(&AffiliateConsumptionSource{}).Where("funding_lot_id = ? AND version = ?", lot.ID, source.Version).Updates(map[string]any{
			"consumed_quota": consumed, "processed_reward_fen": max(source.ProcessedRewardFen, target),
			"approved_reward_fen": source.ApprovedRewardFen + issued, "target_reward_fen": source.TargetRewardFen + issued,
			"target_reward_quota": source.TargetRewardQuota + quota, "version": source.Version + 1,
		})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		award := AffiliateLedgerEntry{
			BusinessKey: "award:consumption:" + strconv.FormatInt(row.ID, 10), PartnerID: set.Partner.ID,
			AttributionID: attribution.ID, FundingEventID: &funding.ID, ConsumptionAllocationID: &row.ID,
			EntryType: "award", EvidenceCompletedAt: &completed, BudgetMonth: month, AmountFen: issued, TargetQuota: quota, CreatedAt: now,
		}
		if err := tx.Create(&award).Error; err != nil {
			return err
		}
		if increment > issued {
			truncated := award
			truncated.ID, truncated.BusinessKey, truncated.EntryType = 0, "budget:consumption:"+strconv.FormatInt(row.ID, 10), "budget_truncated"
			truncated.AmountFen, truncated.TargetQuota = increment-issued, 0
			if err := tx.Create(&truncated).Error; err != nil {
				return err
			}
		}
		if issued > 0 {
			result := tx.Model(&AffiliateMonthlyBudget{}).Where("id = ? AND version = ? AND used_fen = ?", budget.ID, budget.Version, budget.UsedFen).
				Updates(map[string]any{"used_fen": budget.UsedFen + issued, "version": budget.Version + 1})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateConflict
			}
			result = tx.Model(&AffiliateCommission{}).Where("id = ? AND approved_reward_fen = ? AND target_reward_fen = ?", head.ID, head.ApprovedRewardFen, head.TargetRewardFen).
				Updates(map[string]any{"approved_reward_fen": head.ApprovedRewardFen + issued, "target_reward_fen": head.TargetRewardFen + issued})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateConflict
			}
		}
		changed = true
		return nil
	})
	return changed, err
}
