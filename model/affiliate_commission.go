package model

import (
	"context"
	"errors"
	"math"
	"slices"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrAffiliateReleaseBlocked = errors.New("affiliate reward release is blocked")

// AffiliateAccountingLockCommand is the shared lock boundary for claim,
// release, transfer, refunds and consumption. Callers must supply every budget
// month they will change. Empty months are allowed for activation-only work.
type AffiliateAccountingLockCommand struct {
	AttributionID   int64
	PartnerID       int64
	BudgetMonths    []string
	FundingEventIDs []int64
	RedemptionIDs   []int64
	LockRewardUser  bool
}

type AffiliateAccountingSet struct {
	Partner     AffiliatePartner
	Attribution AffiliateAttribution
	Budgets     map[string]AffiliateMonthlyBudget
	Funding     []AffiliateFundingEvent
	Commission  *AffiliateCommission
	RewardUser  *User
}

func AffiliateBudgetMonth(timestamp int64) string {
	return time.Unix(timestamp, 0).In(time.FixedZone("Asia/Shanghai", 8*60*60)).Format("2006-01")
}

// lockAffiliateAccountingSet always locks partner, ordered budgets,
// attribution, ordered funding, commission, then the reward user. SQLite uses
// the same reads plus conditional updates and database uniqueness at writes.
func lockAffiliateAccountingSet(tx *gorm.DB, command AffiliateAccountingLockCommand) (*AffiliateAccountingSet, error) {
	partnerID := command.PartnerID
	if partnerID == 0 {
		var hint AffiliateAttribution
		if err := tx.Select("id", "partner_id").First(&hint, command.AttributionID).Error; err != nil {
			return nil, err
		}
		partnerID = hint.PartnerID
	}
	set := &AffiliateAccountingSet{Budgets: make(map[string]AffiliateMonthlyBudget)}
	if err := lockForUpdate(tx).First(&set.Partner, partnerID).Error; err != nil {
		return nil, err
	}
	months := slices.Clone(command.BudgetMonths)
	slices.Sort(months)
	for _, month := range slices.Compact(months) {
		parsed, err := time.Parse("2006-01", month)
		if err != nil || parsed.Format("2006-01") != month {
			return nil, ErrAffiliateInvalid
		}
		budgetFen := set.Partner.MonthlyBudgetFen
		if set.Partner.NextMonthlyBudgetFen != nil && set.Partner.BudgetEffectiveMonth != "" && set.Partner.BudgetEffectiveMonth <= month {
			budgetFen = *set.Partner.NextMonthlyBudgetFen
		}
		if budgetFen < 0 {
			return nil, ErrAffiliateInvalid
		}
		var budget AffiliateMonthlyBudget
		err = tx.Where("partner_id = ? AND budget_month = ?", set.Partner.ID, month).First(&budget).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			budget = AffiliateMonthlyBudget{PartnerID: set.Partner.ID, BudgetMonth: month, BudgetFen: budgetFen, Version: 1}
			if err := tx.Create(&budget).Error; err != nil {
				return nil, err
			}
		} else if err != nil {
			return nil, err
		}
		if err := lockForUpdate(tx).Where("partner_id = ? AND budget_month = ?", set.Partner.ID, month).First(&budget).Error; err != nil {
			return nil, err
		}
		if budget.BudgetFen < 0 || budget.UsedFen < 0 || budget.UsedFen > budget.BudgetFen {
			return nil, ErrAffiliateInvalid
		}
		set.Budgets[month] = budget
	}
	var attribution AffiliateAttribution
	if err := lockForUpdate(tx).First(&attribution, command.AttributionID).Error; err != nil {
		return nil, err
	}
	if attribution.PartnerID != set.Partner.ID || set.Partner.UserID != attribution.InviterID {
		return nil, ErrAffiliateInvalid
	}
	set.Attribution = attribution
	if len(command.FundingEventIDs) > 0 {
		if err := lockForUpdate(tx).Where("id IN ? AND attribution_id = ?", command.FundingEventIDs, attribution.ID).Order("source_type, source_id").Find(&set.Funding).Error; err != nil {
			return nil, err
		}
	}
	if len(command.RedemptionIDs) > 0 {
		var proofs []AffiliateSaleProof
		if err := lockForUpdate(tx).Where("redemption_id IN ?", command.RedemptionIDs).Order("redemption_id").Find(&proofs).Error; err != nil {
			return nil, err
		}
	}
	var commission AffiliateCommission
	err := lockForUpdate(tx).Where("attribution_id = ?", attribution.ID).First(&commission).Error
	if err == nil {
		set.Commission = &commission
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if command.LockRewardUser {
		var user User
		if err := lockForUpdate(tx).First(&user, set.Partner.UserID).Error; err != nil {
			return nil, err
		}
		set.RewardUser = &user
	}
	return set, nil
}

// ClaimAffiliateCommission uses eventID only to locate its attribution. The
// earliest eligible ReadyOrdinal owns qualification, including zero awards.
func ClaimAffiliateCommission(eventID int64, now int64) (int64, error) {
	return claimAffiliateCommissionContext(context.Background(), eventID, now)
}

func claimAffiliateCommissionContext(ctx context.Context, eventID int64, now int64) (int64, error) {
	if eventID <= 0 || now <= 0 {
		return 0, ErrAffiliateInvalid
	}
	var commissionID int64
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var trigger AffiliateFundingEvent
		if err := tx.First(&trigger, eventID).Error; err != nil {
			return err
		}
		if trigger.AttributionID == nil {
			return nil
		}
		// Candidate hints establish all budget locks before any attribution or
		// source lock is taken. Funding confirmation takes the same partner lock.
		var candidates []AffiliateFundingEvent
		if err := tx.Where("attribution_id = ? AND ready_ordinal IS NOT NULL", *trigger.AttributionID).Order("ready_ordinal").Find(&candidates).Error; err != nil {
			return err
		}
		months := make([]string, 0, len(candidates))
		ids := make([]int64, 0, len(candidates))
		for _, candidate := range candidates {
			if candidate.EvidenceCompletedAt != nil {
				months = append(months, AffiliateBudgetMonth(*candidate.EvidenceCompletedAt))
			}
			ids = append(ids, candidate.ID)
		}
		set, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{AttributionID: *trigger.AttributionID, BudgetMonths: months, FundingEventIDs: ids})
		if err != nil {
			return err
		}
		if set.Commission != nil {
			commissionID = set.Commission.ID
			return nil
		}
		if set.Attribution.ClaimedEventID != nil || set.Attribution.ClosedReason != "" {
			return nil
		}
		var plan AffiliatePlanVersion
		if err := tx.First(&plan, set.Attribution.PlanVersionID).Error; err != nil {
			return err
		}
		if plan.Status != "published" {
			return ErrAffiliatePlanUnavailable
		}
		if err := affiliateReleaseReady(tx, plan.ReleaseKey); err != nil {
			return err
		}
		var rules AffiliatePlanRules
		if common.UnmarshalJsonStr(plan.RulesJSON, &rules) != nil || rules.Validate() != nil || rules.Mode != plan.Mode {
			return ErrAffiliateInvalid
		}
		slices.SortFunc(set.Funding, func(a, b AffiliateFundingEvent) int {
			if a.ReadyOrdinal == nil {
				return 1
			}
			if b.ReadyOrdinal == nil {
				return -1
			}
			if *a.ReadyOrdinal < *b.ReadyOrdinal {
				return -1
			}
			if *a.ReadyOrdinal > *b.ReadyOrdinal {
				return 1
			}
			return 0
		})
		for _, event := range set.Funding {
			if event.ReadyOrdinal == nil || event.EvidenceCompletedAt == nil || event.EvidenceStatus != AffiliateFundingConfirmed || event.Currency != "CNY" {
				continue
			}
			if event.OccurredAt < set.Attribution.BoundAt || event.OccurredAt < set.Attribution.PartnerStartsAt || event.OccurredAt < plan.StartsAt || event.OccurredAt >= set.Attribution.DeadlineAt || (set.Attribution.PartnerEndsAt != nil && event.OccurredAt >= *set.Attribution.PartnerEndsAt) || (plan.EndsAt != nil && event.OccurredAt >= *plan.EndsAt) || (set.Partner.TerminatedAt != nil && event.OccurredAt >= *set.Partner.TerminatedAt) {
				if err := recordAffiliateFundingDecisionTx(tx, event, "outside_window", now); err != nil {
					return err
				}
				continue
			}
			basis := event.CashBasisFen
			refund := event.RefundedFen
			if event.SourceType == "redemption" {
				basis, refund = event.FaceValueFen, event.RevokedFaceValueFen
			}
			if basis < 0 || refund < 0 || refund > basis {
				return ErrAffiliateInvalid
			}
			net := basis - refund
			var quote AffiliateRewardQuote
			var capFen int64
			switch rules.Mode {
			case AffiliateModeQualityFirstFunding:
				quote, err = QuoteAffiliateFirstFunding(net, *rules.Quality)
				capFen = rules.Quality.PerInviteeCapFen
			case AffiliateModeVolumeFirstFunding:
				quote, err = QuoteAffiliateVolumeFunding(net, *rules.Volume)
				capFen = rules.Volume.PerInviteeCapFen
			case AffiliateModeConsumptionWindow:
				quote.Eligible, err = AffiliateConsumptionActivationEligible(net, *rules.Consumption)
				capFen = rules.Consumption.PerInviteeCapFen
			}
			if err != nil {
				return err
			}
			if !quote.Eligible {
				if err := recordAffiliateFundingDecisionTx(tx, event, "below_minimum", now); err != nil {
					return err
				}
				continue
			}
			month := AffiliateBudgetMonth(*event.EvidenceCompletedAt)
			budget, ok := set.Budgets[month]
			if !ok {
				return ErrAffiliateConflict
			}
			reward := min(quote.RewardFen, budget.BudgetFen-budget.UsedFen)
			quota, err := AffiliateRewardQuota(reward, AffiliateQuotaSnapshot{Price: event.PriceSnapshot, QuotaPerUnit: event.QuotaPerUnitSnapshot})
			if err != nil {
				return err
			}
			updates := map[string]any{"claimed_event_id": event.ID}
			status := "pending"
			if rules.Mode == AffiliateModeConsumptionWindow {
				if rules.Consumption.WindowSeconds > math.MaxInt64-event.OccurredAt {
					return ErrAffiliateInvalid
				}
				ends := event.OccurredAt + rules.Consumption.WindowSeconds
				for _, bound := range []*int64{set.Attribution.PartnerEndsAt, plan.EndsAt, set.Partner.TerminatedAt} {
					if bound != nil {
						ends = min(ends, *bound)
					}
				}
				updates["consume_starts_at"], updates["consume_ends_at"] = event.OccurredAt, ends
				status = "active"
			}
			result := tx.Model(&AffiliateAttribution{}).Where("id = ? AND claimed_event_id IS NULL AND next_ready_ordinal = ?", set.Attribution.ID, set.Attribution.NextReadyOrdinal).Updates(updates)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateConflict
			}
			head := AffiliateCommission{AttributionID: set.Attribution.ID, Mode: rules.Mode, ActivationFundingID: &event.ID, RuleSnapshot: plan.RulesJSON, ApprovedRewardFen: reward, TargetRewardFen: reward, PositiveCapFen: capFen, Status: status, BudgetMonth: month, CreatedAt: now}
			if err := tx.Create(&head).Error; err != nil {
				return err
			}
			commissionID = head.ID
			if rules.Mode == AffiliateModeConsumptionWindow {
				return nil
			}
			result = tx.Model(&AffiliateMonthlyBudget{}).Where("id = ? AND version = ? AND used_fen = ? AND used_fen <= ?", budget.ID, budget.Version, budget.UsedFen, budget.BudgetFen-reward).Updates(map[string]any{"used_fen": budget.UsedFen + reward, "version": budget.Version + 1})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateConflict
			}
			award := AffiliateLedgerEntry{BusinessKey: "award:funding:" + strconv.FormatInt(event.ID, 10), AttributionID: head.AttributionID, FundingEventID: &event.ID, EntryType: "award", EvidenceCompletedAt: event.EvidenceCompletedAt, BudgetMonth: month, AmountFen: reward, TargetQuota: int64(quota), CreatedAt: now}
			if err := tx.Create(&award).Error; err != nil {
				return err
			}
			if reward < quote.RewardFen {
				return tx.Create(&AffiliateLedgerEntry{BusinessKey: "budget:funding:" + strconv.FormatInt(event.ID, 10), AttributionID: head.AttributionID, FundingEventID: &event.ID, EntryType: "budget_truncated", EvidenceCompletedAt: event.EvidenceCompletedAt, BudgetMonth: month, AmountFen: quote.RewardFen - reward, CreatedAt: now}).Error
			}
			return nil
		}
		return nil
	})
	return commissionID, err
}

func ReleaseAffiliateCommission(commissionID int64, now int64) error {
	return releaseAffiliateCommissionContext(context.Background(), commissionID, now)
}

func releaseAffiliateCommissionContext(ctx context.Context, commissionID int64, now int64) error {
	if commissionID <= 0 || now <= 0 {
		return ErrAffiliateInvalid
	}
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var hint AffiliateCommission
		if err := tx.First(&hint, commissionID).Error; err != nil {
			return err
		}
		var fundingIDs []int64
		if hint.ActivationFundingID != nil {
			fundingIDs = append(fundingIDs, *hint.ActivationFundingID)
		}
		set, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{AttributionID: hint.AttributionID, BudgetMonths: []string{hint.BudgetMonth}, FundingEventIDs: fundingIDs, LockRewardUser: true})
		if err != nil {
			return err
		}
		if set.Commission == nil {
			return ErrAffiliateConflict
		}
		head := set.Commission
		if head.Mode == AffiliateModeConsumptionWindow {
			return nil
		}
		if head.Status == "released" {
			return nil
		}
		if !operation_setting.IsPaymentComplianceConfirmed() || set.Partner.Status == "paused" || (set.Partner.Status != "active" && set.Partner.Status != "stopped" && set.Partner.Status != "terminated") || set.RewardUser.Status != common.UserStatusEnabled || head.Status != "pending" {
			return ErrAffiliateReleaseBlocked
		}
		// A receivable status on any commission blocks unrelated new releases.
		var blocked int64
		err = tx.Model(&AffiliateCommission{}).Where("attribution_id IN (?) AND status IN ?", tx.Model(&AffiliateAttribution{}).Select("id").Where("partner_id = ?", set.Partner.ID), []string{"receivable", "blocked", "compliance_hold"}).Count(&blocked).Error
		if err != nil {
			return err
		}
		if blocked > 0 {
			return ErrAffiliateReleaseBlocked
		}
		var awards []AffiliateLedgerEntry
		if err := lockForUpdate(tx).Where("attribution_id = ? AND entry_type = ?", head.AttributionID, "award").Order("id").Find(&awards).Error; err != nil {
			return err
		}
		if len(awards) != 1 {
			return ErrAffiliateInvalid
		}
		award := awards[0]
		if award.TargetQuota < 0 || award.TargetQuota > common.MaxWalletQuota || award.AmountFen != head.TargetRewardFen || head.TargetRewardFen < 0 || head.TargetRewardFen > head.ApprovedRewardFen {
			return ErrAffiliateInvalid
		}
		user := set.RewardUser
		if user.AffQuota < 0 || user.AffHistoryQuota < 0 || int64(user.AffQuota) > common.MaxWalletQuota-award.TargetQuota || int64(user.AffHistoryQuota) > common.MaxWalletQuota-award.TargetQuota {
			return ErrWalletQuotaLimitExceeded
		}
		result := tx.Model(&User{}).Where("id = ? AND aff_quota = ? AND aff_history = ?", user.Id, user.AffQuota, user.AffHistoryQuota).Updates(map[string]any{"aff_quota": int64(user.AffQuota) + award.TargetQuota, "aff_history": int64(user.AffHistoryQuota) + award.TargetQuota})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 && award.TargetQuota != 0 {
			return ErrAffiliateConflict
		}
		release := AffiliateLedgerEntry{BusinessKey: "release:ledger:" + strconv.FormatInt(award.ID, 10), AttributionID: award.AttributionID, FundingEventID: award.FundingEventID, EntryType: "release", EvidenceCompletedAt: award.EvidenceCompletedAt, BudgetMonth: award.BudgetMonth, AmountFen: head.TargetRewardFen, QuotaDelta: award.TargetQuota, TargetQuota: award.TargetQuota, RemainingTransferQuota: award.TargetQuota, CreatedAt: now}
		if err := tx.Create(&release).Error; err != nil {
			return err
		}
		// RemainingTransferQuota belongs only to release rows. Award rows record
		// immutable approved targets and never expose spendable quota themselves.
		result = tx.Model(&AffiliateCommission{}).Where("id = ? AND status = ? AND target_reward_fen = ?", head.ID, "pending", head.TargetRewardFen).Updates(map[string]any{"status": "released", "released_reward_fen": head.TargetRewardFen})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}

func recordAffiliateFundingDecisionTx(tx *gorm.DB, event AffiliateFundingEvent, reason string, now int64) error {
	entry := AffiliateLedgerEntry{BusinessKey: "decision:funding:" + strconv.FormatInt(event.ID, 10), AttributionID: *event.AttributionID, FundingEventID: &event.ID, EntryType: reason, EvidenceCompletedAt: event.EvidenceCompletedAt, BudgetMonth: AffiliateBudgetMonth(*event.EvidenceCompletedAt), CreatedAt: now}
	return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "business_key"}}, DoNothing: true}).Create(&entry).Error
}

func affiliateProcessLimit(limit int) int {
	if limit <= 0 {
		return 100
	}
	return min(limit, 500)
}

func ProcessReadyAffiliateFunding(limit int) (int, error) {
	return ProcessReadyAffiliateFundingContext(context.Background(), limit)
}

func ProcessReadyAffiliateFundingContext(ctx context.Context, limit int) (int, error) {
	var events []AffiliateFundingEvent
	claimed := DB.Model(&AffiliateCommission{}).Select("attribution_id")
	decided := DB.Model(&AffiliateLedgerEntry{}).Select("funding_event_id").Where("entry_type IN ? AND funding_event_id IS NOT NULL", []string{"below_minimum", "outside_window"})
	if err := DB.WithContext(ctx).Where("ready_ordinal IS NOT NULL AND attribution_id NOT IN (?) AND id NOT IN (?)", claimed, decided).Order("id").Limit(affiliateProcessLimit(limit)).Find(&events).Error; err != nil {
		return 0, err
	}
	processed := 0
	for _, event := range events {
		if err := ctx.Err(); err != nil {
			return processed, err
		}
		if _, err := claimAffiliateCommissionContext(ctx, event.ID, common.GetTimestamp()); err != nil {
			return processed, err
		}
		processed++
	}
	return processed, nil
}

func ReleasePendingAffiliateCommissionsContext(ctx context.Context, limit int) (int, error) {
	var heads []AffiliateCommission
	if err := DB.WithContext(ctx).Where("status = ? AND mode <> ?", "pending", AffiliateModeConsumptionWindow).Order("id").Limit(affiliateProcessLimit(limit)).Find(&heads).Error; err != nil {
		return 0, err
	}
	processed := 0
	for _, head := range heads {
		if err := ctx.Err(); err != nil {
			return processed, err
		}
		if err := releaseAffiliateCommissionContext(ctx, head.ID, common.GetTimestamp()); err != nil {
			if errors.Is(err, ErrAffiliateReleaseBlocked) {
				continue
			}
			return processed, err
		}
		processed++
	}
	return processed, nil
}
