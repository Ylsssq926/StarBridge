package model

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type AffiliatePlanConfig struct {
	ID            int64         `json:"id" gorm:"primaryKey"`
	Mode          AffiliateMode `json:"mode" gorm:"type:varchar(64);uniqueIndex"`
	Enabled       bool          `json:"enabled"`
	Revision      int64         `json:"revision"`
	PlanVersionID int64         `json:"plan_version_id"`
	UpdatedBy     int           `json:"updated_by"`
	UpdatedAt     int64         `json:"updated_at"`
}

type AffiliateApplication struct {
	ID                    int64         `json:"id" gorm:"primaryKey"`
	UserID                int           `json:"user_id" gorm:"index"`
	Mode                  AffiliateMode `json:"mode" gorm:"type:varchar(64)"`
	Status                string        `json:"status" gorm:"type:varchar(32);index"`
	Version               int64         `json:"version"`
	BudgetFen             int64         `json:"budget_fen"`
	ApprovedPlanVersionID *int64        `json:"approved_plan_version_id"`
	PendingKey            *string       `json:"-" gorm:"type:varchar(64);uniqueIndex"`
	Reason                string        `json:"reason" gorm:"type:text"`
	DecidedBy             *int          `json:"decided_by"`
	DecidedAt             *int64        `json:"decided_at"`
	CreatedAt             int64         `json:"created_at"`
}

type AffiliatePlanCard struct {
	Mode          AffiliateMode `json:"mode"`
	PlanKey       string        `json:"plan_key"`
	Version       int64         `json:"version"`
	Revision      int64         `json:"revision"`
	Enabled       bool          `json:"enabled"`
	RulesJSON     string        `json:"rules_json"`
	PlanVersionID int64         `json:"plan_version_id"`
}

type AffiliateApplicationRow struct {
	AffiliateApplication
	Username string `json:"username,omitempty"`
	Email    string `json:"email,omitempty"`
}

func affiliateModes() []AffiliateMode {
	return []AffiliateMode{AffiliateModeQualityFirstFunding, AffiliateModeVolumeFirstFunding, AffiliateModeConsumptionWindow}
}

func migrateAffiliateSimplifiedModels(db *gorm.DB) error {
	return db.AutoMigrate(&AffiliatePlanConfig{}, &AffiliateApplication{})
}

func defaultAffiliatePlanRulesJSON(mode AffiliateMode) (string, error) {
	data, err := common.Marshal(DefaultAffiliatePlanRules(mode))
	return string(data), err
}

func validAffiliateRulesJSON(raw string, mode AffiliateMode) bool {
	var rules AffiliatePlanRules
	return common.UnmarshalJsonStr(raw, &rules) == nil && rules.Validate() == nil && rules.Mode == mode
}

// EnsureAffiliatePlanConfigs seeds the three current cards without touching
// existing plan versions. Re-running it is safe.
func EnsureAffiliatePlanConfigs() error {
	return DB.Transaction(func(tx *gorm.DB) error {
		for _, mode := range affiliateModes() {
			var config AffiliatePlanConfig
			err := tx.Where("mode = ?", mode).First(&config).Error
			if err == nil {
				continue
			}
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			plan, err := ensureAffiliatePlanSnapshot(tx, mode)
			if err != nil {
				return err
			}
			config = AffiliatePlanConfig{Mode: mode, Enabled: true, Revision: 1, PlanVersionID: plan.ID}
			if err := tx.Create(&config).Error; err != nil {
				var existing AffiliatePlanConfig
				if reloadErr := tx.Where("mode = ?", mode).First(&existing).Error; reloadErr != nil {
					return err
				}
			}
		}
		return nil
	})
}

func ensureAffiliatePlanSnapshot(tx *gorm.DB, mode AffiliateMode) (AffiliatePlanVersion, error) {
	var latest AffiliatePlanVersion
	err := tx.Where("mode = ?", mode).Order("version desc, id desc").First(&latest).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		rules, err := defaultAffiliatePlanRulesJSON(mode)
		if err != nil {
			return AffiliatePlanVersion{}, err
		}
		plan := AffiliatePlanVersion{PlanKey: string(mode), Version: 1, Mode: mode, Status: "published", RulesJSON: rules, OpenForSelection: true}
		if err := tx.Create(&plan).Error; err != nil {
			return AffiliatePlanVersion{}, err
		}
		return plan, nil
	}
	if err != nil {
		return AffiliatePlanVersion{}, err
	}
	rules := latest.RulesJSON
	if !validAffiliateRulesJSON(rules, mode) {
		rules, err = defaultAffiliatePlanRulesJSON(mode)
		if err != nil {
			return AffiliatePlanVersion{}, err
		}
	}
	plan := AffiliatePlanVersion{PlanKey: string(mode), Version: latest.Version + 1, Mode: mode, Status: "published", RulesJSON: rules, OpenForSelection: true}
	if err := tx.Create(&plan).Error; err != nil {
		return AffiliatePlanVersion{}, err
	}
	return plan, nil
}

func ListAffiliatePlanCards(includeDisabled bool) ([]AffiliatePlanCard, error) {
	var configs []AffiliatePlanConfig
	query := DB.Order("mode")
	if !includeDisabled {
		query = query.Where("enabled = ?", true)
	}
	if err := query.Find(&configs).Error; err != nil {
		return nil, err
	}
	cards := make([]AffiliatePlanCard, 0, len(configs))
	for _, config := range configs {
		var plan AffiliatePlanVersion
		if err := DB.First(&plan, config.PlanVersionID).Error; err != nil {
			return nil, err
		}
		cards = append(cards, AffiliatePlanCard{
			Mode: plan.Mode, PlanKey: plan.PlanKey, Version: plan.Version,
			Revision: config.Revision, Enabled: config.Enabled, RulesJSON: plan.RulesJSON, PlanVersionID: plan.ID,
		})
	}
	order := map[AffiliateMode]int{
		AffiliateModeQualityFirstFunding: 0,
		AffiliateModeVolumeFirstFunding:  1,
		AffiliateModeConsumptionWindow:   2,
	}
	slices.SortFunc(cards, func(a, b AffiliatePlanCard) int { return order[a.Mode] - order[b.Mode] })
	return cards, nil
}

func currentAffiliatePlanTx(tx *gorm.DB, mode AffiliateMode) (AffiliatePlanConfig, AffiliatePlanVersion, error) {
	var config AffiliatePlanConfig
	if err := lockForUpdate(tx).Where("mode = ?", mode).First(&config).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return config, AffiliatePlanVersion{}, ErrAffiliatePlanUnavailable
		}
		return config, AffiliatePlanVersion{}, err
	}
	if !config.Enabled {
		return config, AffiliatePlanVersion{}, ErrAffiliatePlanUnavailable
	}
	var plan AffiliatePlanVersion
	if err := tx.First(&plan, config.PlanVersionID).Error; err != nil {
		return config, plan, err
	}
	if !validAffiliateRulesJSON(plan.RulesJSON, mode) {
		return config, plan, ErrAffiliatePlanUnavailable
	}
	return config, plan, nil
}

func SaveAffiliateCurrentPlan(mode AffiliateMode, rules AffiliatePlanRules, expectedRevision int64, actorID int) (AffiliatePlanCard, error) {
	if rules.Mode != mode || rules.Validate() != nil || actorID <= 0 {
		return AffiliatePlanCard{}, ErrAffiliateInvalid
	}
	var card AffiliatePlanCard
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		config, _, err := currentAffiliatePlanTx(tx, mode)
		if err != nil {
			return err
		}
		if config.Revision != expectedRevision {
			return ErrAffiliateConflict
		}
		var latest AffiliatePlanVersion
		if err := tx.Where("mode = ?", mode).Order("version desc, id desc").First(&latest).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		version := int64(1)
		if latest.ID > 0 {
			version = latest.Version + 1
		}
		data, err := common.Marshal(rules)
		if err != nil {
			return err
		}
		plan := AffiliatePlanVersion{PlanKey: string(mode), Version: version, Mode: mode, Status: "published", RulesJSON: string(data), OpenForSelection: true, CreatedBy: actorID, CreatedAt: common.GetTimestamp()}
		if err := tx.Create(&plan).Error; err != nil {
			return err
		}
		result := tx.Model(&AffiliatePlanConfig{}).Where("id = ? AND revision = ?", config.ID, expectedRevision).
			Updates(map[string]any{"plan_version_id": plan.ID, "revision": expectedRevision + 1, "updated_by": actorID, "updated_at": common.GetTimestamp()})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		card = AffiliatePlanCard{Mode: mode, PlanKey: plan.PlanKey, Version: plan.Version, Revision: expectedRevision + 1, Enabled: true, RulesJSON: plan.RulesJSON, PlanVersionID: plan.ID}
		return nil
	})
	return card, err
}

func SubmitAffiliateApplication(userID int, mode AffiliateMode) (*AffiliateApplication, error) {
	if userID <= 0 {
		return nil, ErrAffiliateInvalid
	}
	var application AffiliateApplication
	err := DB.Transaction(func(tx *gorm.DB) error {
		var partner AffiliatePartner
		if err := tx.Where("user_id = ?", userID).First(&partner).Error; err == nil {
			return ErrAffiliatePartnerInactive
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var existing AffiliateApplication
		err := tx.Where("user_id = ? AND status = ?", userID, "pending").First(&existing).Error
		if err == nil {
			if existing.Mode != mode {
				return ErrAffiliateConflict
			}
			application = existing
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if _, _, err := currentAffiliatePlanTx(tx, mode); err != nil {
			return err
		}
		key := fmt.Sprintf("user:%d", userID)
		application = AffiliateApplication{UserID: userID, Mode: mode, Status: "pending", Version: 1, PendingKey: &key, CreatedAt: common.GetTimestamp()}
		if err := tx.Create(&application).Error; err != nil {
			if reloadErr := tx.Where("user_id = ? AND status = ?", userID, "pending").First(&application).Error; reloadErr != nil {
				return err
			}
		}
		return nil
	})
	return &application, err
}

func ListAffiliateApplications(status string, offset, limit int) ([]AffiliateApplicationRow, int64, error) {
	query := DB.Model(&AffiliateApplication{})
	if status != "" {
		query = query.Where("status = ?", status)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []AffiliateApplication
	if err := query.Order("id desc").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	result := make([]AffiliateApplicationRow, 0, len(rows))
	for _, row := range rows {
		item := AffiliateApplicationRow{AffiliateApplication: row}
		var user User
		if err := DB.Select("username, email").First(&user, row.UserID).Error; err == nil {
			item.Username = user.Username
			item.Email = user.Email
		}
		result = append(result, item)
	}
	return result, total, nil
}

func ensureCurrentAffiliateBudgetTx(tx *gorm.DB, partnerID int64, budgetFen int64) error {
	month := AffiliateBudgetMonth(common.GetTimestamp())
	var budget AffiliateMonthlyBudget
	err := tx.Where("partner_id = ? AND budget_month = ?", partnerID, month).First(&budget).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return tx.Create(&AffiliateMonthlyBudget{PartnerID: partnerID, BudgetMonth: month, BudgetFen: budgetFen, Version: 1}).Error
	}
	return err
}

func ApproveAffiliateApplication(applicationID int64, actorID int, budgetFen int64, reason string, expectedVersion int64) error {
	if applicationID <= 0 || actorID <= 0 || budgetFen < 0 {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		var application AffiliateApplication
		if err := lockForUpdate(tx).First(&application, applicationID).Error; err != nil {
			return err
		}
		if application.Status != "pending" || application.Version != expectedVersion {
			return ErrAffiliateConflict
		}
		var existing AffiliatePartner
		if err := tx.Where("user_id = ?", application.UserID).First(&existing).Error; err == nil {
			return ErrAffiliateConflict
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		_, plan, err := currentAffiliatePlanTx(tx, application.Mode)
		if err != nil {
			return err
		}
		ids, err := common.Marshal([]int64{plan.ID})
		if err != nil {
			return err
		}
		partner := AffiliatePartner{
			UserID: application.UserID, AllowedPlanVersionIDs: string(ids), CurrentPlanVersionID: &plan.ID,
			Status: "active", SelectionVersion: 1, Version: 1, MonthlyBudgetFen: budgetFen,
			UpdatedBy: actorID, UpdatedAt: common.GetTimestamp(),
		}
		if err := tx.Create(&partner).Error; err != nil {
			return err
		}
		if err := ensureCurrentAffiliateBudgetTx(tx, partner.ID, budgetFen); err != nil {
			return err
		}
		now := common.GetTimestamp()
		result := tx.Model(&AffiliateApplication{}).Where("id = ? AND status = ? AND version = ?", application.ID, "pending", expectedVersion).
			Updates(map[string]any{"status": "approved", "version": expectedVersion + 1, "budget_fen": budgetFen, "approved_plan_version_id": plan.ID, "pending_key": nil, "decided_by": actorID, "decided_at": now, "reason": reason})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}

func RejectAffiliateApplication(applicationID int64, actorID int, reason string, expectedVersion int64) error {
	if applicationID <= 0 || actorID <= 0 || strings.TrimSpace(reason) == "" {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		var application AffiliateApplication
		if err := lockForUpdate(tx).First(&application, applicationID).Error; err != nil {
			return err
		}
		if application.Status != "pending" || application.Version != expectedVersion {
			return ErrAffiliateConflict
		}
		now := common.GetTimestamp()
		result := tx.Model(&AffiliateApplication{}).Where("id = ? AND status = ? AND version = ?", application.ID, "pending", expectedVersion).
			Updates(map[string]any{"status": "rejected", "version": expectedVersion + 1, "pending_key": nil, "decided_by": actorID, "decided_at": now, "reason": reason})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}

func CreateAffiliatePartnerDirect(userID int, mode AffiliateMode, budgetFen int64, actorID int) error {
	if userID <= 0 || actorID <= 0 || budgetFen < 0 {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		var user User
		if err := tx.Select("id").First(&user, userID).Error; err != nil {
			return err
		}
		var existing AffiliatePartner
		if err := tx.Where("user_id = ?", userID).First(&existing).Error; err == nil {
			return ErrAffiliateConflict
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var pending AffiliateApplication
		if err := tx.Where("user_id = ? AND status = ?", userID, "pending").First(&pending).Error; err == nil {
			return ErrAffiliateConflict
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		_, plan, err := currentAffiliatePlanTx(tx, mode)
		if err != nil {
			return err
		}
		ids, err := common.Marshal([]int64{plan.ID})
		if err != nil {
			return err
		}
		partner := AffiliatePartner{
			UserID: userID, AllowedPlanVersionIDs: string(ids), CurrentPlanVersionID: &plan.ID,
			Status: "active", SelectionVersion: 1, Version: 1, MonthlyBudgetFen: budgetFen,
			UpdatedBy: actorID, UpdatedAt: common.GetTimestamp(),
		}
		if err := tx.Create(&partner).Error; err != nil {
			return err
		}
		return ensureCurrentAffiliateBudgetTx(tx, partner.ID, budgetFen)
	})
}

func UpdateAffiliatePartnerBudget(partnerID int64, actorID int, budgetFen int64, expectedVersion int64) error {
	if partnerID <= 0 || actorID <= 0 || budgetFen < 0 {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		var partner AffiliatePartner
		if err := lockForUpdate(tx).First(&partner, partnerID).Error; err != nil {
			return err
		}
		if partner.Status == "terminated" || partner.Version != expectedVersion {
			return ErrAffiliateConflict
		}
		now := common.GetTimestamp()
		month := AffiliateBudgetMonth(now)
		var budget AffiliateMonthlyBudget
		err := lockForUpdate(tx).Where("partner_id = ? AND budget_month = ?", partner.ID, month).First(&budget).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			budget = AffiliateMonthlyBudget{PartnerID: partner.ID, BudgetMonth: month, BudgetFen: budgetFen, Version: 1}
			if err := tx.Create(&budget).Error; err != nil {
				return err
			}
		} else if err != nil {
			return err
		} else {
			result := tx.Model(&AffiliateMonthlyBudget{}).Where("id = ? AND version = ?", budget.ID, budget.Version).
				Updates(map[string]any{"budget_fen": budgetFen, "version": budget.Version + 1})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateConflict
			}
		}
		result := tx.Model(&AffiliatePartner{}).Where("id = ? AND version = ?", partner.ID, expectedVersion).
			Updates(map[string]any{"monthly_budget_fen": budgetFen, "next_monthly_budget_fen": nil, "budget_effective_month": "", "version": expectedVersion + 1, "updated_by": actorID, "updated_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}

func RebindAffiliatePartnerPlan(partnerID int64, mode AffiliateMode, actorID int, expectedVersion int64) error {
	if partnerID <= 0 || actorID <= 0 {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		var partner AffiliatePartner
		if err := lockForUpdate(tx).First(&partner, partnerID).Error; err != nil {
			return err
		}
		if partner.Status != "active" || partner.Version != expectedVersion {
			return ErrAffiliateConflict
		}
		_, plan, err := currentAffiliatePlanTx(tx, mode)
		if err != nil {
			return err
		}
		ids, err := common.Marshal([]int64{plan.ID})
		if err != nil {
			return err
		}
		result := tx.Model(&AffiliatePartner{}).Where("id = ? AND version = ? AND status = ?", partner.ID, expectedVersion, "active").
			Updates(map[string]any{"current_plan_version_id": plan.ID, "allowed_plan_version_ids": string(ids), "version": expectedVersion + 1, "selection_version": partner.SelectionVersion + 1, "updated_by": actorID, "updated_at": common.GetTimestamp()})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}

func ChangeAffiliatePartnerStatusByID(partnerID int64, actorID int, expectedVersion int64, status, reason string) error {
	if partnerID <= 0 || actorID <= 0 || expectedVersion <= 0 || !slices.Contains([]string{"active", "paused", "terminated"}, status) || len(reason) > 1000 || (status == "terminated" && strings.TrimSpace(reason) == "") {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		var partner AffiliatePartner
		if err := lockForUpdate(tx).First(&partner, partnerID).Error; err != nil {
			return err
		}
		if partner.Version != expectedVersion {
			return ErrAffiliateConflict
		}
		if partner.Status == "terminated" {
			return ErrAffiliateImmutable
		}
		now := common.GetTimestamp()
		terminatedAt := partner.TerminatedAt
		if status == "terminated" {
			terminatedAt = &now
		}
		result := tx.Model(&AffiliatePartner{}).Where("id = ? AND version = ?", partner.ID, expectedVersion).
			Updates(map[string]any{"status": status, "status_reason": reason, "terminated_at": terminatedAt, "version": expectedVersion + 1, "selection_version": partner.SelectionVersion + 1, "updated_by": actorID, "updated_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}
