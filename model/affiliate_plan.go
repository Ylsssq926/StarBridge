package model

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrAffiliateInvalid         = errors.New("invalid affiliate configuration")
	ErrAffiliateForbidden       = errors.New("affiliate root role required")
	ErrAffiliateConflict        = errors.New("affiliate version conflict")
	ErrAffiliateImmutable       = errors.New("affiliate record is immutable")
	ErrAffiliateReleaseNotReady = errors.New("affiliate release is not ready")
	ErrAffiliatePlanUnavailable = errors.New("affiliate plan is unavailable")
	ErrAffiliatePartnerInactive = errors.New("affiliate partner is inactive")
)

const AffiliateActivationWindowSeconds int64 = 30 * 24 * 60 * 60

type AffiliateReleaseEvidence struct {
	Reference string `json:"reference"`
	Digest    string `json:"digest"`
}

type AffiliateReleaseConfirmationCommand struct {
	ActorID                                         int
	ReleaseKey                                      string
	Quality, Volume, Consumption, Database, Browser AffiliateReleaseEvidence
	MatrixVersion                                   string
	EvidenceSummary                                 string
}

type AffiliatePlanDraftCommand struct {
	ID               int64
	ActorID          int
	ExpectedRevision int64
	PlanKey          string
	Version          int64
	Rules            AffiliatePlanRules
	ReleaseKey       string
	StartsAt         int64
	EndsAt           *int64
}

type AffiliatePartnerCommand struct {
	ActorID               int
	UserID                int
	ExpectedVersion       int64
	AllowedPlanVersionIDs []int64
	MonthlyBudgetFen      *int64
	Status                string
	StartsAt              int64
	EndsAt                *int64
	Reason                string
}

type AffiliatePlanSelectionCommand struct {
	ActorID         int
	PlanVersionID   int64
	ExpectedVersion int64
}

func DefaultAffiliatePlanRules(mode AffiliateMode) AffiliatePlanRules {
	rules := AffiliatePlanRules{Mode: mode}
	switch mode {
	case AffiliateModeQualityFirstFunding:
		rules.Quality = &AffiliateQualityRules{MinimumFen: 2000, UpperTierMinimumFen: 20000, BaseRateBPS: 800, UpperRateBPS: 1000, PerInviteeCapFen: 5000, WindowSeconds: AffiliateActivationWindowSeconds}
	case AffiliateModeVolumeFirstFunding:
		rules.Volume = &AffiliateVolumeRules{MinimumFen: 2000, RateBPS: 1500, PerInviteeCapFen: 1000, WindowSeconds: AffiliateActivationWindowSeconds}
	case AffiliateModeConsumptionWindow:
		rules.Consumption = &AffiliateConsumptionRules{ActivationMinimumFen: 2000, RateBPS: 500, PerInviteeCapFen: 5000, WindowSeconds: AffiliateActivationWindowSeconds}
	}
	return rules
}

func requireAffiliateRoot(tx *gorm.DB, actorID int) error {
	var actor User
	if actorID <= 0 {
		return ErrAffiliateForbidden
	}
	if err := tx.Select("id", "role").First(&actor, actorID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAffiliateForbidden
		}
		return err
	}
	if actor.Role < common.RoleRootUser {
		return ErrAffiliateForbidden
	}
	return nil
}

func ConfirmAffiliateReleaseReadiness(command AffiliateReleaseConfirmationCommand) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, command.ActorID); err != nil {
			return err
		}
		if strings.TrimSpace(command.ReleaseKey) == "" || len(command.ReleaseKey) > 128 || strings.TrimSpace(command.MatrixVersion) == "" || len(command.MatrixVersion) > 64 || strings.TrimSpace(command.EvidenceSummary) == "" {
			return ErrAffiliateInvalid
		}
		encoded := make([]string, 0, 5)
		for _, evidence := range []AffiliateReleaseEvidence{command.Quality, command.Volume, command.Consumption, command.Database, command.Browser} {
			if strings.TrimSpace(evidence.Reference) == "" || strings.TrimSpace(evidence.Digest) == "" {
				return ErrAffiliateInvalid
			}
			value, err := common.Marshal(evidence)
			if err != nil {
				return err
			}
			encoded = append(encoded, string(value))
		}
		now := time.Now().Unix()
		gate := AffiliateReleaseGate{ReleaseKey: command.ReleaseKey, QualityEvidence: encoded[0], VolumeEvidence: encoded[1], ConsumptionEvidence: encoded[2], DatabaseEvidence: encoded[3], BrowserEvidence: encoded[4], MatrixVersion: command.MatrixVersion, EvidenceSummary: command.EvidenceSummary, Complete: true, ConfirmedBy: &command.ActorID, ConfirmedAt: &now}
		result := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "release_key"}}, DoNothing: true}).Create(&gate)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateImmutable
		}
		return nil
	})
}

func affiliateReleaseReady(tx *gorm.DB, releaseKey *string) error {
	if releaseKey == nil {
		return ErrAffiliateReleaseNotReady
	}
	var gate AffiliateReleaseGate
	if err := tx.Where("release_key = ?", *releaseKey).First(&gate).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAffiliateReleaseNotReady
		}
		return err
	}
	if !gate.Complete || gate.ConfirmedBy == nil || *gate.ConfirmedBy <= 0 || gate.ConfirmedAt == nil || *gate.ConfirmedAt <= 0 || strings.TrimSpace(gate.MatrixVersion) == "" || strings.TrimSpace(gate.EvidenceSummary) == "" {
		return ErrAffiliateReleaseNotReady
	}
	for _, value := range []string{gate.QualityEvidence, gate.VolumeEvidence, gate.ConsumptionEvidence, gate.DatabaseEvidence, gate.BrowserEvidence} {
		var evidence AffiliateReleaseEvidence
		if common.UnmarshalJsonStr(value, &evidence) != nil || strings.TrimSpace(evidence.Reference) == "" || strings.TrimSpace(evidence.Digest) == "" {
			return ErrAffiliateReleaseNotReady
		}
	}
	return nil
}

func SaveAffiliatePlanDraft(command AffiliatePlanDraftCommand) (*AffiliatePlanVersion, error) {
	var plan AffiliatePlanVersion
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, command.ActorID); err != nil {
			return err
		}
		if command.Rules.Validate() != nil || strings.TrimSpace(command.PlanKey) == "" || len(command.PlanKey) > 64 || command.Version <= 0 || command.StartsAt < 0 || (command.EndsAt != nil && *command.EndsAt <= command.StartsAt) || strings.TrimSpace(command.ReleaseKey) == "" || len(command.ReleaseKey) > 128 {
			return ErrAffiliateInvalid
		}
		data, err := common.Marshal(command.Rules)
		if err != nil {
			return err
		}
		now := time.Now().Unix()
		plan = AffiliatePlanVersion{PlanKey: command.PlanKey, Version: command.Version, Mode: command.Rules.Mode, Status: "draft", RulesJSON: string(data), ReleaseKey: &command.ReleaseKey, StartsAt: command.StartsAt, EndsAt: command.EndsAt, UpdatedBy: command.ActorID, UpdatedAt: now}
		if command.ID == 0 {
			if command.ExpectedRevision != 0 {
				return ErrAffiliateConflict
			}
			plan.Revision, plan.CreatedBy, plan.CreatedAt = 1, command.ActorID, now
			return tx.Create(&plan).Error
		}
		var existing AffiliatePlanVersion
		if err := lockForUpdate(tx).First(&existing, command.ID).Error; err != nil {
			return err
		}
		if existing.Status != "draft" {
			return ErrAffiliateImmutable
		}
		if existing.Revision != command.ExpectedRevision {
			return ErrAffiliateConflict
		}
		plan.ID, plan.Revision, plan.CreatedBy, plan.CreatedAt = existing.ID, existing.Revision+1, existing.CreatedBy, existing.CreatedAt
		result := tx.Model(&AffiliatePlanVersion{}).Where("id = ? AND revision = ? AND status = ?", existing.ID, existing.Revision, "draft").Select("PlanKey", "Version", "Mode", "RulesJSON", "ReleaseKey", "StartsAt", "EndsAt", "Revision", "UpdatedBy", "UpdatedAt").Updates(&plan)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &plan, nil
}

func PublishAffiliatePlan(planID int64, expectedVersion int64, actorID int) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		var plan AffiliatePlanVersion
		if err := lockForUpdate(tx).First(&plan, planID).Error; err != nil {
			return err
		}
		if plan.Status != "draft" {
			return ErrAffiliateImmutable
		}
		if plan.Revision != expectedVersion {
			return ErrAffiliateConflict
		}
		if err := affiliateReleaseReady(tx, plan.ReleaseKey); err != nil {
			return err
		}
		var rules AffiliatePlanRules
		if common.UnmarshalJsonStr(plan.RulesJSON, &rules) != nil || rules.Validate() != nil || rules.Mode != plan.Mode || plan.StartsAt < 0 || (plan.EndsAt != nil && *plan.EndsAt <= plan.StartsAt) {
			return ErrAffiliateInvalid
		}
		now := time.Now().Unix()
		result := tx.Model(&AffiliatePlanVersion{}).Where("id = ? AND revision = ? AND status = ?", planID, expectedVersion, "draft").Updates(map[string]any{"status": "published", "revision": expectedVersion + 1, "open_for_selection": true, "published_by": actorID, "published_at": now, "updated_by": actorID, "updated_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}

// SetAffiliatePlanSelectionOpen changes availability without modifying published terms.
func SetAffiliatePlanSelectionOpen(planID, expectedRevision int64, actorID int, open bool) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		result := tx.Model(&AffiliatePlanVersion{}).Where("id = ? AND revision = ? AND status = ?", planID, expectedRevision, "published").Updates(map[string]any{"open_for_selection": open, "revision": expectedRevision + 1, "updated_by": actorID, "updated_at": time.Now().Unix()})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}

func affiliateSelectablePlan(tx *gorm.DB, planID, now int64) error {
	var plan AffiliatePlanVersion
	if err := lockForUpdate(tx).First(&plan, planID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAffiliatePlanUnavailable
		}
		return err
	}
	if plan.Status != "published" || !plan.OpenForSelection || plan.StartsAt > now || (plan.EndsAt != nil && *plan.EndsAt <= now) {
		return ErrAffiliatePlanUnavailable
	}
	return affiliateReleaseReady(tx, plan.ReleaseKey)
}

func AssignAffiliatePartner(command AffiliatePartnerCommand) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, command.ActorID); err != nil {
			return err
		}
		if command.UserID <= 0 || command.MonthlyBudgetFen == nil || *command.MonthlyBudgetFen < 0 || command.StartsAt < 0 || (command.EndsAt != nil && *command.EndsAt <= command.StartsAt) || !slices.Contains([]string{"active", "paused", "stopped", "terminated"}, command.Status) {
			return ErrAffiliateInvalid
		}
		if command.Status == "terminated" && strings.TrimSpace(command.Reason) == "" {
			return ErrAffiliateInvalid
		}
		var user User
		if err := tx.Select("id").First(&user, command.UserID).Error; err != nil {
			return err
		}
		var partner AffiliatePartner
		err := lockForUpdate(tx).Where("user_id = ?", command.UserID).First(&partner).Error
		creating := errors.Is(err, gorm.ErrRecordNotFound)
		if err != nil && !creating {
			return err
		}
		if partner.Version != command.ExpectedVersion {
			return ErrAffiliateConflict
		}
		if !creating && partner.Status == "terminated" {
			return ErrAffiliateImmutable
		}
		now := time.Now().Unix()
		ids := slices.Clone(command.AllowedPlanVersionIDs)
		slices.Sort(ids)
		ids = slices.Compact(ids)
		if len(ids) == 0 {
			return ErrAffiliateInvalid
		}
		var previousIDs []int64
		if !creating && common.UnmarshalJsonStr(partner.AllowedPlanVersionIDs, &previousIDs) != nil {
			return ErrAffiliateInvalid
		}
		for _, id := range ids {
			// Existing permissions may be retained while a template is closed.
			// Every selection still checks current availability.
			if slices.Contains(previousIDs, id) {
				continue
			}
			if err := affiliateSelectablePlan(tx, id, now); err != nil {
				return err
			}
		}
		data, err := common.Marshal(ids)
		if err != nil {
			return err
		}
		partner.UserID, partner.AllowedPlanVersionIDs = command.UserID, string(data)
		partner.Status, partner.StartsAt, partner.EndsAt = command.Status, command.StartsAt, command.EndsAt
		partner.UpdatedBy, partner.UpdatedAt, partner.StatusReason = command.ActorID, now, command.Reason
		if command.Status == "terminated" {
			partner.TerminatedAt = &now
		}
		if creating {
			partner.MonthlyBudgetFen, partner.Version = *command.MonthlyBudgetFen, 1
			return tx.Create(&partner).Error
		}
		// Roll forward an already scheduled budget before scheduling another change.
		local := time.Unix(now, 0).In(time.FixedZone("Asia/Shanghai", 8*60*60))
		month := local.Format("2006-01")
		if partner.NextMonthlyBudgetFen != nil && partner.BudgetEffectiveMonth <= month {
			partner.MonthlyBudgetFen = *partner.NextMonthlyBudgetFen
			partner.NextMonthlyBudgetFen, partner.BudgetEffectiveMonth = nil, ""
		}
		if *command.MonthlyBudgetFen != partner.MonthlyBudgetFen {
			budget := *command.MonthlyBudgetFen
			partner.NextMonthlyBudgetFen = &budget
			partner.BudgetEffectiveMonth = time.Date(local.Year(), local.Month()+1, 1, 0, 0, 0, 0, local.Location()).Format("2006-01")
		} else {
			partner.NextMonthlyBudgetFen, partner.BudgetEffectiveMonth = nil, ""
		}
		partner.Version++
		// Administration also invalidates pending selections made against old permissions.
		partner.SelectionVersion++
		result := tx.Model(&AffiliatePartner{}).Where("id = ? AND version = ? AND selection_version = ?", partner.ID, command.ExpectedVersion, partner.SelectionVersion-1).Select("AllowedPlanVersionIDs", "Status", "StartsAt", "EndsAt", "TerminatedAt", "MonthlyBudgetFen", "NextMonthlyBudgetFen", "BudgetEffectiveMonth", "Version", "SelectionVersion", "UpdatedBy", "UpdatedAt", "StatusReason").Updates(&partner)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}

func BindAffiliateAttributionTx(tx *gorm.DB, user *User, inviterID int) error {
	if user == nil || user.Id <= 0 {
		return ErrAffiliateInvalid
	}
	if inviterID <= 0 || inviterID == user.Id || !operation_setting.IsPaymentComplianceConfirmed() {
		return nil
	}
	var partner AffiliatePartner
	err := lockForUpdate(tx).Where("user_id = ?", inviterID).First(&partner).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	now := user.CreatedAt
	if now <= 0 {
		return ErrAffiliateInvalid
	}
	if partner.Status != "active" || partner.TerminatedAt != nil || partner.StartsAt > now ||
		partner.EndsAt != nil && *partner.EndsAt <= now || partner.CurrentPlanVersionID == nil {
		return nil
	}
	if common.QuotaForNewUser != 0 || common.QuotaForInviter != 0 || common.QuotaForInvitee != 0 {
		return ErrAffiliateInvalid
	}
	var allowed []int64
	if err := common.UnmarshalJsonStr(partner.AllowedPlanVersionIDs, &allowed); err != nil {
		return err
	}
	if !slices.Contains(allowed, *partner.CurrentPlanVersionID) {
		return nil
	}
	if err := affiliateSelectablePlan(tx, *partner.CurrentPlanVersionID, now); err != nil {
		if errors.Is(err, ErrAffiliatePlanUnavailable) || errors.Is(err, ErrAffiliateReleaseNotReady) {
			return nil
		}
		return err
	}
	var plan AffiliatePlanVersion
	if err := tx.First(&plan, *partner.CurrentPlanVersionID).Error; err != nil {
		return err
	}
	var rules AffiliatePlanRules
	if err := common.UnmarshalJsonStr(plan.RulesJSON, &rules); err != nil {
		return err
	}
	if err := rules.Validate(); err != nil {
		return err
	}
	window := AffiliateActivationWindowSeconds
	if rules.Quality != nil {
		window = rules.Quality.WindowSeconds
	}
	if rules.Volume != nil {
		window = rules.Volume.WindowSeconds
	}
	deadline := int64(0)
	if window > 0 {
		deadline = now + window
	}
	for _, end := range []*int64{plan.EndsAt, partner.EndsAt} {
		if end != nil && (deadline == 0 || *end < deadline) {
			deadline = *end
		}
	}
	attribution := AffiliateAttribution{
		InviteeID: user.Id, InviterID: inviterID, PartnerID: partner.ID, PlanVersionID: plan.ID,
		PartnerStartsAt: partner.StartsAt, PartnerEndsAt: partner.EndsAt, BoundAt: now, DeadlineAt: deadline,
	}
	if err := tx.Create(&attribution).Error; err != nil {
		return err
	}
	if plan.Mode == AffiliateModeConsumptionWindow {
		return createAffiliateTrackedWalletTx(tx, user)
	}
	return nil
}

func SelectAffiliatePlan(command AffiliatePlanSelectionCommand) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var partner AffiliatePartner
		if command.ActorID <= 0 {
			return ErrAffiliatePartnerInactive
		}
		if err := lockForUpdate(tx).Where("user_id = ?", command.ActorID).First(&partner).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrAffiliatePartnerInactive
			}
			return err
		}
		now := time.Now().Unix()
		if partner.Status != "active" || partner.TerminatedAt != nil || partner.StartsAt > now || (partner.EndsAt != nil && *partner.EndsAt <= now) {
			return ErrAffiliatePartnerInactive
		}
		if partner.SelectionVersion != command.ExpectedVersion {
			return ErrAffiliateConflict
		}
		var allowed []int64
		if err := common.UnmarshalJsonStr(partner.AllowedPlanVersionIDs, &allowed); err != nil {
			return fmt.Errorf("%w: allowed plan versions", ErrAffiliateInvalid)
		}
		if !slices.Contains(allowed, command.PlanVersionID) {
			return ErrAffiliatePlanUnavailable
		}
		if err := affiliateSelectablePlan(tx, command.PlanVersionID, now); err != nil {
			return err
		}
		result := tx.Model(&AffiliatePartner{}).Where("id = ? AND selection_version = ? AND version = ?", partner.ID, command.ExpectedVersion, partner.Version).Updates(map[string]any{"current_plan_version_id": command.PlanVersionID, "selection_version": partner.SelectionVersion + 1})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return tx.Create(&AffiliatePlanSelection{PartnerID: partner.ID, SelectionVersion: partner.SelectionVersion + 1, PlanVersionID: command.PlanVersionID, OccurredAt: now, OperatorID: command.ActorID}).Error
	})
}
