package model

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

type AffiliatePartnerListRow struct {
	AffiliatePartner
	Username     string `json:"username,omitempty"`
	Email        string `json:"email,omitempty"`
	UsedFen      int64  `json:"used_fen"`
	PendingFen   int64  `json:"pending_fen"`
	NetRewardFen int64  `json:"net_reward_fen"`
	Invites      int64  `json:"invites"`
}

type AffiliateCommissionListRow struct {
	ID                  int64         `json:"id"`
	PartnerID           int64         `json:"partner_id"`
	InviteeID           int           `json:"invitee_id"`
	Mode                AffiliateMode `json:"mode"`
	Status              string        `json:"status"`
	PlanVersionID       int64         `json:"plan_version_id"`
	TargetRewardFen     int64         `json:"target_reward_fen"`
	ApprovedRewardFen   int64         `json:"approved_reward_fen"`
	ReleasedRewardFen   int64         `json:"released_reward_fen"`
	ReclaimedRewardFen  int64         `json:"reclaimed_reward_fen"`
	BudgetMonth         string        `json:"budget_month"`
	BudgetTruncatedFen  int64         `json:"budget_truncated_fen"`
	BlockedReason       string        `json:"blocked_reason,omitempty"`
	ActivationFundingID *int64        `json:"activation_funding_id,omitempty"`
	CashBasisFen        *int64        `json:"cash_basis_fen,omitempty"`
	FaceValueFen        *int64        `json:"face_value_fen,omitempty"`
	CreatedAt           int64         `json:"created_at"`
}

type AffiliateSelfCommissionRow struct {
	ID                 int64         `json:"id"`
	Mode               AffiliateMode `json:"mode"`
	Status             string        `json:"status"`
	TargetRewardFen    int64         `json:"target_reward_fen"`
	ApprovedRewardFen  int64         `json:"approved_reward_fen"`
	ReleasedRewardFen  int64         `json:"released_reward_fen"`
	ReclaimedRewardFen int64         `json:"reclaimed_reward_fen"`
	BudgetMonth        string        `json:"budget_month"`
	BlockedReason      string        `json:"blocked_reason,omitempty"`
	CreatedAt          int64         `json:"created_at"`
}

type AffiliateSelfPartner struct {
	ID                    int64  `json:"id"`
	UserID                int    `json:"user_id"`
	Status                string `json:"status"`
	AllowedPlanVersionIDs string `json:"allowed_plan_version_ids"`
	CurrentPlanVersionID  *int64 `json:"current_plan_version_id"`
	StartsAt              int64  `json:"starts_at"`
	EndsAt                *int64 `json:"ends_at"`
}

type AffiliateSelfPlan struct {
	ID        int64         `json:"id"`
	PlanKey   string        `json:"plan_key"`
	Version   int64         `json:"version"`
	Mode      AffiliateMode `json:"mode"`
	RulesJSON string        `json:"rules_json"`
}

type AffiliateSelfApplication struct {
	ID        int64         `json:"id"`
	Mode      AffiliateMode `json:"mode"`
	Status    string        `json:"status"`
	Reason    string        `json:"reason"`
	CreatedAt int64         `json:"created_at"`
}

type AffiliateSelfSummary struct {
	Partner          *AffiliateSelfPartner     `json:"partner"`
	Plan             *AffiliateSelfPlan        `json:"plan"`
	Application      *AffiliateSelfApplication `json:"application"`
	SelectionVersion int64                     `json:"selection_version"`
	Invites          int64                     `json:"invites"`
	PendingFen       int64                     `json:"pending_fen"`
	AvailableQuota   int                       `json:"available_quota"`
	NetRewardFen     int64                     `json:"net_reward_fen"`
	ReceivableQuota  int64                     `json:"receivable_quota"`
	BlockedReason    string                    `json:"blocked_reason"`
}

func ListAffiliatePlans() ([]AffiliatePlanVersion, error) {
	var plans []AffiliatePlanVersion
	if err := DB.Order("mode, plan_key, version desc").Find(&plans).Error; err != nil {
		return nil, err
	}
	for i := range plans {
		plans[i].ReleaseReady = affiliateReleaseReady(DB, plans[i].ReleaseKey) == nil
	}
	return plans, nil
}

func ListAffiliatePartners(offset, limit int) ([]AffiliatePartnerListRow, int64, error) {
	var total int64
	if err := DB.Model(&AffiliatePartner{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var partners []AffiliatePartner
	if err := DB.Order("id desc").Offset(offset).Limit(limit).Find(&partners).Error; err != nil {
		return nil, 0, err
	}
	rows := make([]AffiliatePartnerListRow, 0, len(partners))
	month := AffiliateBudgetMonth(common.GetTimestamp())
	for _, partner := range partners {
		row := AffiliatePartnerListRow{AffiliatePartner: partner}
		var partnerUser User
		if err := DB.Select("username, email").First(&partnerUser, partner.UserID).Error; err == nil {
			row.Username = partnerUser.Username
			row.Email = partnerUser.Email
		}
		if err := DB.Model(&AffiliateAttribution{}).Where("partner_id = ?", partner.ID).Count(&row.Invites).Error; err != nil {
			return nil, 0, err
		}
		var budget AffiliateMonthlyBudget
		if err := DB.Where("partner_id = ? AND budget_month = ?", partner.ID, month).First(&budget).Error; err == nil {
			row.UsedFen = budget.UsedFen
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, 0, err
		}
		var amounts struct {
			Pending int64
			Net     int64
		}
		err := DB.Model(&AffiliateCommission{}).
			Select("COALESCE(SUM(CASE WHEN status IN ('pending','active') THEN target_reward_fen ELSE 0 END), 0) AS pending, COALESCE(SUM(released_reward_fen - reclaimed_reward_fen), 0) AS net").
			Where("attribution_id IN (?)", DB.Model(&AffiliateAttribution{}).Select("id").Where("partner_id = ?", partner.ID)).
			Scan(&amounts).Error
		if err != nil {
			return nil, 0, err
		}
		row.PendingFen, row.NetRewardFen = amounts.Pending, amounts.Net
		rows = append(rows, row)
	}
	return rows, total, nil
}

func ListAffiliateCommissions(offset, limit int, partnerID int64, status string) ([]AffiliateCommissionListRow, int64, error) {
	query := DB.Model(&AffiliateCommission{}).Joins("JOIN affiliate_attributions ON affiliate_attributions.id = affiliate_commissions.attribution_id")
	if partnerID > 0 {
		query = query.Where("affiliate_attributions.partner_id = ?", partnerID)
	}
	if status != "" {
		query = query.Where("affiliate_commissions.status = ?", status)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var heads []AffiliateCommission
	if err := query.Select("affiliate_commissions.*").Order("affiliate_commissions.id desc").Offset(offset).Limit(limit).Find(&heads).Error; err != nil {
		return nil, 0, err
	}
	rows, err := affiliateCommissionRows(heads)
	return rows, total, err
}

func ListAffiliateSelfCommissions(userID int, offset, limit int) ([]AffiliateSelfCommissionRow, int64, error) {
	attributions := DB.Model(&AffiliateAttribution{}).Select("id").Where("inviter_id = ?", userID)
	query := DB.Model(&AffiliateCommission{}).Where("attribution_id IN (?)", attributions)
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var heads []AffiliateCommission
	if err := query.Order("id desc").Offset(offset).Limit(limit).Find(&heads).Error; err != nil {
		return nil, 0, err
	}
	rows := make([]AffiliateSelfCommissionRow, 0, len(heads))
	for _, head := range heads {
		rows = append(rows, AffiliateSelfCommissionRow{
			ID: head.ID, Mode: head.Mode, Status: head.Status,
			TargetRewardFen: head.TargetRewardFen, ApprovedRewardFen: head.ApprovedRewardFen,
			ReleasedRewardFen: head.ReleasedRewardFen, ReclaimedRewardFen: head.ReclaimedRewardFen,
			BudgetMonth: head.BudgetMonth, CreatedAt: head.CreatedAt,
		})
	}
	return rows, total, nil
}

func affiliateCommissionRows(heads []AffiliateCommission) ([]AffiliateCommissionListRow, error) {
	rows := make([]AffiliateCommissionListRow, 0, len(heads))
	for _, head := range heads {
		var attribution AffiliateAttribution
		if err := DB.First(&attribution, head.AttributionID).Error; err != nil {
			return nil, err
		}
		row := AffiliateCommissionListRow{
			ID: head.ID, PartnerID: attribution.PartnerID, InviteeID: attribution.InviteeID,
			Mode: head.Mode, Status: head.Status, PlanVersionID: attribution.PlanVersionID,
			TargetRewardFen: head.TargetRewardFen, ApprovedRewardFen: head.ApprovedRewardFen,
			ReleasedRewardFen: head.ReleasedRewardFen, ReclaimedRewardFen: head.ReclaimedRewardFen,
			BudgetMonth: head.BudgetMonth, ActivationFundingID: head.ActivationFundingID, CreatedAt: head.CreatedAt,
		}
		var truncated int64
		if err := DB.Model(&AffiliateLedgerEntry{}).Where("attribution_id = ? AND entry_type = ?", head.AttributionID, "budget_truncated").Select("COALESCE(SUM(amount_fen), 0)").Scan(&truncated).Error; err != nil {
			return nil, err
		}
		row.BudgetTruncatedFen = truncated
		if head.ActivationFundingID != nil {
			var funding AffiliateFundingEvent
			if err := DB.First(&funding, *head.ActivationFundingID).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, err
			} else if err == nil {
				if funding.SourceType == "redemption" {
					value := funding.FaceValueFen
					row.FaceValueFen = &value
				} else {
					value := funding.CashBasisFen
					row.CashBasisFen = &value
				}
			}
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func GetAffiliateSelfSummary(userID int) (AffiliateSelfSummary, error) {
	var result AffiliateSelfSummary
	var user User
	if err := DB.Select("id", "aff_quota").First(&user, userID).Error; err != nil {
		return result, err
	}
	result.AvailableQuota = user.AffQuota
	var partner AffiliatePartner
	if err := DB.Where("user_id = ?", userID).First(&partner).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			var application AffiliateApplication
			if err := DB.Where("user_id = ?", userID).Order("id desc").First(&application).Error; err == nil {
				result.Application = &AffiliateSelfApplication{ID: application.ID, Mode: application.Mode, Status: application.Status, Reason: application.Reason, CreatedAt: application.CreatedAt}
			} else if !errors.Is(err, gorm.ErrRecordNotFound) {
				return result, err
			}
			return result, nil
		}
		return result, err
	}
	result.Partner = &AffiliateSelfPartner{ID: partner.ID, UserID: partner.UserID, Status: partner.Status, AllowedPlanVersionIDs: partner.AllowedPlanVersionIDs, CurrentPlanVersionID: partner.CurrentPlanVersionID, StartsAt: partner.StartsAt, EndsAt: partner.EndsAt}
	result.SelectionVersion = partner.SelectionVersion
	_ = DB.Model(&AffiliateAttribution{}).Where("partner_id = ?", partner.ID).Count(&result.Invites).Error
	var amounts struct {
		Pending int64
		Net     int64
	}
	if err := DB.Model(&AffiliateCommission{}).
		Select("COALESCE(SUM(CASE WHEN status IN ('pending','active') THEN target_reward_fen ELSE 0 END), 0) AS pending, COALESCE(SUM(released_reward_fen - reclaimed_reward_fen), 0) AS net").
		Where("attribution_id IN (?)", DB.Model(&AffiliateAttribution{}).Select("id").Where("partner_id = ?", partner.ID)).Scan(&amounts).Error; err != nil {
		return result, err
	}
	result.PendingFen, result.NetRewardFen = amounts.Pending, amounts.Net
	if partner.CurrentPlanVersionID != nil {
		var plan AffiliatePlanVersion
		if err := DB.First(&plan, *partner.CurrentPlanVersionID).Error; err != nil {
			return result, err
		}
		result.Plan = &AffiliateSelfPlan{ID: plan.ID, PlanKey: plan.PlanKey, Version: plan.Version, Mode: plan.Mode, RulesJSON: plan.RulesJSON}
	}
	var receivables int64
	if err := DB.Model(&AffiliateReceivable{}).
		Where("partner_id = ? AND status = ? AND amount_quota > recovered_quota + waived_quota", partner.ID, "open").
		Select("COALESCE(SUM(amount_quota - recovered_quota - waived_quota), 0)").Scan(&receivables).Error; err != nil {
		return result, err
	}
	result.ReceivableQuota = receivables
	if result.ReceivableQuota > 0 {
		result.BlockedReason = "Reward transfers are paused while a receivable is unresolved."
	} else if !operationComplianceConfirmed() {
		result.BlockedReason = "Referral reward transfer is disabled until the administrator confirms compliance terms."
	}
	return result, nil
}

func ListAffiliateSelfPlans(userID int, now int64) ([]AffiliatePlanCard, error) {
	if userID <= 0 {
		return nil, ErrAffiliateInvalid
	}
	return ListAffiliatePlanCards(false)
}

func operationComplianceConfirmed() bool {
	return operation_setting.IsPaymentComplianceConfirmed()
}

type AffiliateReadOnlyReconciliation struct {
	UserID                     int   `json:"user_id"`
	AvailableQuota             int64 `json:"available_quota"`
	OpeningQuota               int64 `json:"opening_quota"`
	ReleasedQuota              int64 `json:"released_quota"`
	TransferredQuota           int64 `json:"transferred_quota"`
	RecoveredQuota             int64 `json:"recovered_quota"`
	RemainingSourceQuota       int64 `json:"remaining_source_quota"`
	OutstandingReceivableQuota int64 `json:"outstanding_receivable_quota"`
	ExpectedAffQuota           int64 `json:"expected_aff_quota"`
	Difference                 int64 `json:"difference"`
	SourceDifference           int64 `json:"source_difference"`
}

type AffiliateWalletReconciliation struct {
	UserID                 int   `json:"user_id"`
	Quota                  int64 `json:"quota"`
	AvailableQuota         int64 `json:"available_quota"`
	DebtQuota              int64 `json:"debt_quota"`
	Difference             int64 `json:"difference"`
	ConservationDifference int64 `json:"conservation_difference"`
}

type AffiliateBudgetReconciliation struct {
	PartnerID     int64  `json:"partner_id"`
	BudgetMonth   string `json:"budget_month"`
	UsedFen       int64  `json:"used_fen"`
	LedgerUsedFen int64  `json:"ledger_used_fen"`
	Difference    int64  `json:"difference"`
}

type AffiliateReconciliationResult struct {
	Rows    []AffiliateReadOnlyReconciliation `json:"rows"`
	Wallets []AffiliateWalletReconciliation   `json:"wallets"`
	Budgets []AffiliateBudgetReconciliation   `json:"budgets"`
}
