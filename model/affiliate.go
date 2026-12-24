package model

import "gorm.io/gorm"

type AffiliatePartner struct {
	Version               int64  `json:"version"`
	UpdatedBy             int    `json:"updated_by"`
	UpdatedAt             int64  `json:"updated_at"`
	StatusReason          string `json:"status_reason" gorm:"type:text"`
	ID                    int64  `json:"id" gorm:"primaryKey"`
	UserID                int    `json:"user_id" gorm:"uniqueIndex"`
	AllowedPlanVersionIDs string `json:"allowed_plan_version_ids" gorm:"type:text"`
	CurrentPlanVersionID  *int64 `json:"current_plan_version_id"`
	SelectionVersion      int64  `json:"selection_version"`
	Status                string `json:"status" gorm:"type:varchar(32);index"`
	StartsAt              int64  `json:"starts_at"`
	EndsAt                *int64 `json:"ends_at"`
	TerminatedAt          *int64 `json:"terminated_at"`
	MonthlyBudgetFen      int64  `json:"monthly_budget_fen"`
	NextMonthlyBudgetFen  *int64 `json:"next_monthly_budget_fen"`
	BudgetEffectiveMonth  string `json:"budget_effective_month" gorm:"type:varchar(7)"`
}

type AffiliatePlanVersion struct {
	Revision         int64         `json:"revision"`
	OpenForSelection bool          `json:"open_for_selection"`
	PublishedBy      *int          `json:"published_by"`
	PublishedAt      *int64        `json:"published_at"`
	UpdatedBy        int           `json:"updated_by"`
	UpdatedAt        int64         `json:"updated_at"`
	ID               int64         `json:"id" gorm:"primaryKey"`
	PlanKey          string        `json:"plan_key" gorm:"type:varchar(64);uniqueIndex:idx_affiliate_plan_version,priority:1"`
	Version          int64         `json:"version" gorm:"uniqueIndex:idx_affiliate_plan_version,priority:2"`
	Mode             AffiliateMode `json:"mode" gorm:"type:varchar(64);index"`
	Status           string        `json:"status" gorm:"type:varchar(32);index"`
	RulesJSON        string        `json:"rules_json" gorm:"type:text"`
	ReleaseKey       *string       `json:"release_key" gorm:"index"`
	ReleaseReady     bool          `json:"release_ready" gorm:"-"`
	StartsAt         int64         `json:"starts_at"`
	EndsAt           *int64        `json:"ends_at"`
	CreatedBy        int           `json:"created_by"`
	CreatedAt        int64         `json:"created_at"`
}

type AffiliateReleaseGate struct {
	ID                  int64  `json:"id" gorm:"primaryKey"`
	ReleaseKey          string `json:"release_key" gorm:"type:varchar(128);uniqueIndex"`
	QualityEvidence     string `json:"quality_evidence" gorm:"type:text"`
	VolumeEvidence      string `json:"volume_evidence" gorm:"type:text"`
	ConsumptionEvidence string `json:"consumption_evidence" gorm:"type:text"`
	DatabaseEvidence    string `json:"database_evidence" gorm:"type:text"`
	BrowserEvidence     string `json:"browser_evidence" gorm:"type:text"`
	MatrixVersion       string `json:"matrix_version" gorm:"type:varchar(64)"`
	EvidenceSummary     string `json:"evidence_summary" gorm:"type:text"`
	Complete            bool   `json:"complete"`
	ConfirmedBy         *int   `json:"confirmed_by"`
	ConfirmedAt         *int64 `json:"confirmed_at"`
}

type AffiliateAttribution struct {
	ID               int64  `json:"id" gorm:"primaryKey"`
	InviteeID        int    `json:"invitee_id" gorm:"uniqueIndex"`
	InviterID        int    `json:"inviter_id" gorm:"index"`
	PartnerID        int64  `json:"partner_id" gorm:"index"`
	PlanVersionID    int64  `json:"plan_version_id" gorm:"index"`
	PartnerStartsAt  int64  `json:"partner_starts_at"`
	PartnerEndsAt    *int64 `json:"partner_ends_at"`
	BoundAt          int64  `json:"bound_at"`
	DeadlineAt       int64  `json:"deadline_at"`
	ConsumeStartsAt  *int64 `json:"consume_starts_at"`
	ConsumeEndsAt    *int64 `json:"consume_ends_at"`
	NextReadyOrdinal int64  `json:"next_ready_ordinal"`
	ClaimedEventID   *int64 `json:"claimed_event_id"`
	ClosedReason     string `json:"closed_reason" gorm:"type:text"`
}

type AffiliateFundingEvent struct {
	ID                   int64  `json:"id" gorm:"primaryKey"`
	Version              int64  `json:"version"`
	SourceType           string `json:"source_type" gorm:"type:varchar(64);uniqueIndex:idx_affiliate_funding_source,priority:1"`
	SourceID             string `json:"source_id" gorm:"type:varchar(191);uniqueIndex:idx_affiliate_funding_source,priority:2"`
	UserID               int    `json:"user_id" gorm:"index"`
	AttributionID        *int64 `json:"attribution_id" gorm:"index;uniqueIndex:idx_affiliate_funding_ready,priority:1"`
	OccurredAt           int64  `json:"occurred_at"`
	CreditedQuota        int64  `json:"credited_quota"`
	EvidenceStatus       string `json:"evidence_status" gorm:"type:varchar(32);index"`
	EvidenceCompletedAt  *int64 `json:"evidence_completed_at"`
	ReadyAt              *int64 `json:"ready_at"`
	ReadyOrdinal         *int64 `json:"ready_ordinal" gorm:"uniqueIndex:idx_affiliate_funding_ready,priority:2"`
	CashBasisFen         int64  `json:"cash_basis_fen"`
	FaceValueFen         int64  `json:"face_value_fen"`
	Currency             string `json:"currency" gorm:"type:varchar(16)"`
	PriceSnapshot        string `json:"price_snapshot" gorm:"type:varchar(64)"`
	QuotaPerUnitSnapshot string `json:"quota_per_unit_snapshot" gorm:"type:varchar(64)"`
	RefundedFen          int64  `json:"refunded_fen"`
	RevokedFaceValueFen  int64  `json:"revoked_face_value_fen"`
	CreatedAt            int64  `json:"created_at"`
}

type AffiliateSaleProof struct {
	ID             int64  `json:"id" gorm:"primaryKey"`
	RedemptionID   int64  `json:"redemption_id" gorm:"uniqueIndex"`
	Status         string `json:"status" gorm:"type:varchar(32);index"`
	FaceValueFen   int64  `json:"face_value_fen"`
	FaceValueQuota int64  `json:"face_value_quota"`
	SourceType     string `json:"source_type" gorm:"type:varchar(64)"`
	BatchReference string `json:"batch_reference" gorm:"type:varchar(191)"`
	ConfirmedBy    *int   `json:"confirmed_by"`
	ConfirmedAt    *int64 `json:"confirmed_at"`
	Version        int64  `json:"version"`
}

type AffiliateMonthlyBudget struct {
	ID          int64  `json:"id" gorm:"primaryKey"`
	PartnerID   int64  `json:"partner_id" gorm:"uniqueIndex:idx_affiliate_monthly_budget,priority:1"`
	BudgetMonth string `json:"budget_month" gorm:"type:varchar(7);uniqueIndex:idx_affiliate_monthly_budget,priority:2"`
	BudgetFen   int64  `json:"budget_fen"`
	UsedFen     int64  `json:"used_fen"`
	Version     int64  `json:"version"`
}

type AffiliateCommission struct {
	ID                  int64         `json:"id" gorm:"primaryKey"`
	AttributionID       int64         `json:"attribution_id" gorm:"uniqueIndex"`
	Mode                AffiliateMode `json:"mode" gorm:"type:varchar(64);index"`
	ActivationFundingID *int64        `json:"activation_funding_id" gorm:"uniqueIndex"`
	RuleSnapshot        string        `json:"rule_snapshot" gorm:"type:text"`
	ApprovedRewardFen   int64         `json:"approved_reward_fen"`
	TargetRewardFen     int64         `json:"target_reward_fen"`
	ReleasedRewardFen   int64         `json:"released_reward_fen"`
	ReclaimedRewardFen  int64         `json:"reclaimed_reward_fen"`
	PositiveCapFen      int64         `json:"positive_cap_fen"`
	Status              string        `json:"status" gorm:"type:varchar(32);index"`
	BudgetMonth         string        `json:"budget_month" gorm:"type:varchar(7);index"`
	CreatedAt           int64         `json:"created_at"`
}

type AffiliateLedgerEntry struct {
	ID                      int64  `json:"id" gorm:"primaryKey"`
	BusinessKey             string `json:"business_key" gorm:"type:varchar(191);uniqueIndex"`
	PartnerID               int64  `json:"partner_id" gorm:"index"`
	SourceLedgerEntryID     *int64 `json:"source_ledger_entry_id" gorm:"index"`
	AttributionID           int64  `json:"attribution_id" gorm:"index"`
	FundingEventID          *int64 `json:"funding_event_id" gorm:"index"`
	ConsumptionAllocationID *int64 `json:"consumption_allocation_id" gorm:"index"`
	EntryType               string `json:"entry_type" gorm:"type:varchar(32);index"`
	EvidenceCompletedAt     *int64 `json:"evidence_completed_at"`
	BudgetMonth             string `json:"budget_month" gorm:"type:varchar(7);index"`
	AmountFen               int64  `json:"amount_fen"`
	QuotaDelta              int64  `json:"quota_delta"`
	TargetQuota             int64  `json:"target_quota"`
	RemainingTransferQuota  int64  `json:"remaining_transfer_quota"`
	CreatedAt               int64  `json:"created_at"`
}

type AffiliatePlanSelection struct {
	ID               int64 `json:"id" gorm:"primaryKey"`
	PartnerID        int64 `json:"partner_id" gorm:"uniqueIndex:idx_affiliate_plan_selection,priority:1"`
	SelectionVersion int64 `json:"selection_version" gorm:"uniqueIndex:idx_affiliate_plan_selection,priority:2"`
	PlanVersionID    int64 `json:"plan_version_id"`
	OccurredAt       int64 `json:"occurred_at"`
	OperatorID       int   `json:"operator_id"`
}

func migrateAffiliateCoreModels(db *gorm.DB) error {
	return db.AutoMigrate(
		&AffiliatePartner{},
		&AffiliatePlanVersion{},
		&AffiliateReleaseGate{},
		&AffiliateAttribution{},
		&AffiliateFundingEvent{},
		&AffiliateSaleProof{},
		&AffiliateMonthlyBudget{},
		&AffiliateCommission{},
		&AffiliateLedgerEntry{},
		&AffiliatePlanSelection{},
		&AffiliatePlanConfig{},
		&AffiliateApplication{},
	)
}
