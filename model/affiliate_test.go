package model

import (
	"context"
	"fmt"
	"math"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm/schema"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestAffiliateQuoteBoundaries(t *testing.T) {
	rules := AffiliateQualityRules{
		MinimumFen:          2000,
		UpperTierMinimumFen: 20000,
		BaseRateBPS:         800,
		UpperRateBPS:        1000,
		PerInviteeCapFen:    5000,
		WindowSeconds:       30 * 24 * 60 * 60,
	}
	for _, tc := range []struct {
		name     string
		basis    int64
		eligible bool
		reward   int64
	}{
		{"one_yuan", 100, false, 0},
		{"below_minimum", 1999, false, 0},
		{"minimum", 2000, true, 160},
		{"fractional_fen_floor", 2001, true, 160},
		{"below_upper_tier", 19999, true, 1599},
		{"upper_tier", 20000, true, 2000},
		{"invitee_cap", 50000, true, 5000},
		{"large_payment_cap", 100000, true, 5000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			quote, err := QuoteAffiliateFirstFunding(tc.basis, rules)
			require.NoError(t, err)
			assert.Equal(t, tc.eligible, quote.Eligible)
			assert.Equal(t, tc.reward, quote.RewardFen)
		})
	}
}

func TestAffiliateRewardQuotaSnapshot(t *testing.T) {
	for _, tc := range []struct {
		name      string
		rewardFen int64
		snapshot  AffiliateQuotaSnapshot
		wantQuota int
		wantError bool
	}{
		{"price_one", 100, AffiliateQuotaSnapshot{Price: "1", QuotaPerUnit: "500000"}, 500000, false},
		{"price_two", 100, AffiliateQuotaSnapshot{Price: "2", QuotaPerUnit: "500000"}, 250000, false},
		{"price_fraction", 100, AffiliateQuotaSnapshot{Price: "0.8", QuotaPerUnit: "500000"}, 625000, false},
		{"changed_quota_unit", 100, AffiliateQuotaSnapshot{Price: "1", QuotaPerUnit: "1000000"}, 1000000, false},
		{"invalid_price", 100, AffiliateQuotaSnapshot{Price: "0", QuotaPerUnit: "500000"}, 0, true},
		{"negative_reward", -1, AffiliateQuotaSnapshot{Price: "1", QuotaPerUnit: "500000"}, 0, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			quota, err := AffiliateRewardQuota(tc.rewardFen, tc.snapshot)
			if tc.wantError {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.wantQuota, quota)
		})
	}
}

func TestAffiliateVolumeQuoteBoundaries(t *testing.T) {
	rules := AffiliateVolumeRules{
		MinimumFen:       2000,
		RateBPS:          1500,
		PerInviteeCapFen: 1000,
		WindowSeconds:    30 * 24 * 60 * 60,
	}
	for _, tc := range []struct {
		name     string
		basisFen int64
		eligible bool
		reward   int64
	}{
		{"below_minimum", 1999, false, 0},
		{"minimum", 2000, true, 300},
		{"fifty_yuan", 5000, true, 750},
		{"cap", 10000, true, 1000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			quote, err := QuoteAffiliateVolumeFunding(tc.basisFen, rules)
			require.NoError(t, err)
			assert.Equal(t, tc.eligible, quote.Eligible)
			assert.Equal(t, tc.reward, quote.RewardFen)
		})
	}
}

func TestAffiliateConsumptionTargetAccumulation(t *testing.T) {
	rules := AffiliateConsumptionRules{
		ActivationMinimumFen: 2000,
		RateBPS:              500,
		PerInviteeCapFen:     5000,
		WindowSeconds:        30 * 24 * 60 * 60,
	}
	quote, err := QuoteAffiliateConsumptionTarget(2000, 1000000, 400000, 200, rules)
	require.NoError(t, err)
	assert.Equal(t, int64(800), quote.ConsumedValueFen)
	assert.Equal(t, int64(40), quote.TheoreticalRewardFen)
	assert.Equal(t, int64(0), quote.IncrementRewardFen)

	quote, err = QuoteAffiliateConsumptionTarget(2000, 1000000, 1000000, 0, rules)
	require.NoError(t, err)
	assert.Equal(t, int64(100), quote.TheoreticalRewardFen)
	assert.Equal(t, int64(100), quote.IncrementRewardFen)
}

func TestAffiliateRewardArithmeticDoesNotOverflow(t *testing.T) {
	quality := AffiliateQualityRules{MinimumFen: 2000, UpperTierMinimumFen: 20000, BaseRateBPS: 800, UpperRateBPS: 1000, PerInviteeCapFen: 5000}
	quote, err := QuoteAffiliateFirstFunding(math.MaxInt64, quality)
	require.NoError(t, err)
	assert.Equal(t, int64(922337203685477580), quote.RawRewardFen)
	assert.Equal(t, int64(5000), quote.RewardFen)

	volume := AffiliateVolumeRules{MinimumFen: 2000, RateBPS: 1500, PerInviteeCapFen: 1000}
	quote, err = QuoteAffiliateVolumeFunding(math.MaxInt64, volume)
	require.NoError(t, err)
	assert.Equal(t, int64(1383505805528216371), quote.RawRewardFen)
	assert.Equal(t, int64(1000), quote.RewardFen)
}

func TestAffiliateConsumptionActivationThreshold(t *testing.T) {
	rules := AffiliateConsumptionRules{ActivationMinimumFen: 2000, RateBPS: 500, PerInviteeCapFen: 5000}
	for _, tc := range []struct {
		basisFen int64
		eligible bool
	}{
		{1999, false},
		{2000, true},
		{5000, true},
	} {
		eligible, err := AffiliateConsumptionActivationEligible(tc.basisFen, rules)
		require.NoError(t, err)
		assert.Equal(t, tc.eligible, eligible)
	}
}

func TestAffiliateConsumptionValueUsesExactFloor(t *testing.T) {
	rules := AffiliateConsumptionRules{ActivationMinimumFen: 1, RateBPS: 10000, PerInviteeCapFen: 100}
	quote, err := QuoteAffiliateConsumptionTarget(1, 1_000_000_000_000_000_000, 999_999_999_999_999_999, 0, rules)
	require.NoError(t, err)
	assert.Zero(t, quote.ConsumedValueFen)
	assert.Zero(t, quote.TheoreticalRewardFen)

	quote, err = QuoteAffiliateConsumptionTarget(2, 3, 2, 0, rules)
	require.NoError(t, err)
	assert.Equal(t, int64(1), quote.ConsumedValueFen)
	assert.Equal(t, int64(1), quote.TheoreticalRewardFen)
}

func TestAffiliateConsumptionRewardUsesExactFractionalFen(t *testing.T) {
	rules := AffiliateConsumptionRules{ActivationMinimumFen: 1, RateBPS: 7500, PerInviteeCapFen: 100}
	quote, err := QuoteAffiliateConsumptionTarget(19, 10, 1, 0, rules)
	require.NoError(t, err)
	assert.Equal(t, int64(1), quote.ConsumedValueFen)
	assert.Equal(t, int64(1), quote.TheoreticalRewardFen)
}

func TestAffiliateConsumptionRewardUsesFractionalValueBeforeFloor(t *testing.T) {
	rules := AffiliateConsumptionRules{ActivationMinimumFen: 1, RateBPS: 7500, PerInviteeCapFen: 100}
	quote, err := QuoteAffiliateConsumptionTarget(109, 10, 1, 0, rules)
	require.NoError(t, err)
	assert.Equal(t, int64(10), quote.ConsumedValueFen)
	assert.Equal(t, int64(8), quote.TheoreticalRewardFen)
	assert.Equal(t, int64(8), quote.IncrementRewardFen)
}

func TestAffiliateConsumptionSmallFundingAndExactCumulativeTarget(t *testing.T) {
	rules := AffiliateConsumptionRules{ActivationMinimumFen: 2000, RateBPS: 500, PerInviteeCapFen: 5000}
	quote, err := QuoteAffiliateConsumptionTarget(100, 500000, 500000, 0, rules)
	require.NoError(t, err)
	assert.Equal(t, int64(5), quote.TheoreticalRewardFen)

	rules.RateBPS = 7500
	quote, err = QuoteAffiliateConsumptionTarget(2000, 3000, 3, 0, rules)
	require.NoError(t, err)
	assert.Equal(t, int64(2), quote.ConsumedValueFen)
	assert.Equal(t, int64(1), quote.TheoreticalRewardFen)

	rules.RateBPS = 500
	processed := int64(0)
	for consumed := int64(10000); consumed <= 1000000; consumed += 10000 {
		quote, err = QuoteAffiliateConsumptionTarget(2000, 1000000, consumed, processed, rules)
		require.NoError(t, err)
		processed += quote.IncrementRewardFen
	}
	assert.Equal(t, int64(100), processed)
}

type affiliateMigrationRecorder struct {
	mu         sync.Mutex
	statements []string
}

func (recorder *affiliateMigrationRecorder) LogMode(logger.LogLevel) logger.Interface {
	return recorder
}
func (recorder *affiliateMigrationRecorder) Info(context.Context, string, ...any)  {}
func (recorder *affiliateMigrationRecorder) Warn(context.Context, string, ...any)  {}
func (recorder *affiliateMigrationRecorder) Error(context.Context, string, ...any) {}

func (recorder *affiliateMigrationRecorder) Trace(_ context.Context, _ time.Time, query func() (string, int64), _ error) {
	statement, _ := query()
	recorder.mu.Lock()
	recorder.statements = append(recorder.statements, statement)
	recorder.mu.Unlock()
}

func (recorder *affiliateMigrationRecorder) reset() {
	recorder.mu.Lock()
	recorder.statements = nil
	recorder.mu.Unlock()
}

func (recorder *affiliateMigrationRecorder) schemaMutations() []string {
	recorder.mu.Lock()
	defer recorder.mu.Unlock()
	mutations := make([]string, 0)
	for _, statement := range recorder.statements {
		normalized := strings.ToUpper(strings.TrimSpace(statement))
		if strings.HasPrefix(normalized, "ALTER TABLE") ||
			strings.HasPrefix(normalized, "CREATE TABLE") ||
			strings.HasPrefix(normalized, "DROP TABLE") ||
			strings.HasPrefix(normalized, "CREATE INDEX") ||
			strings.HasPrefix(normalized, "CREATE UNIQUE INDEX") {
			mutations = append(mutations, statement)
		}
	}
	return mutations
}

func TestAffiliateCoreModelMigrationIsIdempotent(t *testing.T) {
	recorder := &affiliateMigrationRecorder{}
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: recorder})
	require.NoError(t, err)
	require.NoError(t, migrateAffiliateCoreModels(db))
	recorder.reset()
	require.NoError(t, migrateAffiliateCoreModels(db))
	assert.Empty(t, recorder.schemaMutations())
	for _, model := range []any{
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
	} {
		assert.True(t, db.Migrator().HasTable(model))
	}
}

func TestAffiliateDatabaseConstraintsAndMigrations(t *testing.T) {
	databaseTests := []struct {
		name      string
		dsn       string
		dialector func(string) gorm.Dialector
	}{
		{name: "sqlite", dsn: "local", dialector: sqlite.Open},
		{name: "mysql", dsn: strings.TrimSpace(os.Getenv("TEST_MYSQL_DSN")), dialector: mysql.Open},
		{name: "postgres", dsn: strings.TrimSpace(os.Getenv("TEST_POSTGRES_DSN")), dialector: func(dsn string) gorm.Dialector {
			return postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
		}},
	}
	for _, database := range databaseTests {
		t.Run(database.name, func(t *testing.T) {
			if database.dsn == "" {
				t.Skip("test database DSN is not configured")
			}
			var dialector gorm.Dialector
			if database.name == "sqlite" {
				dialector = sqlite.Open("file:affiliate_test?mode=memory&cache=shared")
			} else {
				dialector = database.dialector(database.dsn)
			}
			config := &gorm.Config{}
			if database.name == "mysql" {
				config.NamingStrategy = schema.NamingStrategy{TablePrefix: fmt.Sprintf("affiliate_test_%d_", time.Now().UnixNano())}
			}
			db, err := gorm.Open(dialector, config)
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			if database.name == "postgres" {
				schemaName := fmt.Sprintf("affiliate_test_%d_%s", time.Now().UnixNano(), common.GetRandomString(8))
				sqlDB.SetMaxOpenConns(1)
				require.NoError(t, db.Exec("CREATE SCHEMA "+schemaName).Error)
				require.NoError(t, db.Exec("SET search_path TO "+schemaName).Error)
				t.Cleanup(func() {
					_ = db.Exec("DROP SCHEMA " + schemaName + " CASCADE").Error
					_ = sqlDB.Close()
				})
			} else {
				t.Cleanup(func() { _ = sqlDB.Close() })
			}

			recorder := &affiliateMigrationRecorder{}
			db = db.Session(&gorm.Session{Logger: recorder})
			require.NoError(t, migrateAffiliateCoreModels(db))
			recorder.reset()
			require.NoError(t, migrateAffiliateCoreModels(db))
			assert.Empty(t, recorder.schemaMutations())
			testAffiliateUniqueConstraints(t, db)
		})
	}
}

func testAffiliateUniqueConstraints(t *testing.T, db *gorm.DB) {
	t.Helper()
	attribution := AffiliateAttribution{InviteeID: 1, InviterID: 2, PlanVersionID: 3}
	require.NoError(t, db.Create(&attribution).Error)
	assert.Error(t, db.Create(&AffiliateAttribution{InviteeID: 1, InviterID: 4, PlanVersionID: 5}).Error)

	funding := AffiliateFundingEvent{SourceType: "epay", SourceID: "order-1", UserID: 1, CreditedQuota: 100}
	require.NoError(t, db.Create(&funding).Error)
	assert.Error(t, db.Create(&AffiliateFundingEvent{SourceType: "epay", SourceID: "order-1", UserID: 1, CreditedQuota: 200}).Error)

	firstOrdinal := int64(1)
	firstAttributionID := attribution.ID
	orderedFunding := AffiliateFundingEvent{SourceType: "epay", SourceID: "order-2", UserID: 1, AttributionID: &firstAttributionID, ReadyOrdinal: &firstOrdinal}
	require.NoError(t, db.Create(&orderedFunding).Error)
	assert.Error(t, db.Create(&AffiliateFundingEvent{SourceType: "epay", SourceID: "order-3", UserID: 1, AttributionID: &firstAttributionID, ReadyOrdinal: &firstOrdinal}).Error)

	commission := AffiliateCommission{AttributionID: attribution.ID, ActivationFundingID: &funding.ID}
	require.NoError(t, db.Create(&commission).Error)
	assert.Error(t, db.Create(&AffiliateCommission{AttributionID: attribution.ID}).Error)
	assert.Error(t, db.Create(&AffiliateCommission{AttributionID: 2, ActivationFundingID: &funding.ID}).Error)

	gate := AffiliateReleaseGate{ReleaseKey: "release:test"}
	require.NoError(t, db.Create(&gate).Error)
	assert.Error(t, db.Create(&AffiliateReleaseGate{ReleaseKey: "release:test"}).Error)
	plan := AffiliatePlanVersion{PlanKey: "quality", Version: 1, Mode: AffiliateModeQualityFirstFunding}
	require.NoError(t, db.Create(&plan).Error)
	assert.Error(t, db.Create(&AffiliatePlanVersion{PlanKey: "quality", Version: 1, Mode: AffiliateModeVolumeFirstFunding}).Error)

	budget := AffiliateMonthlyBudget{PartnerID: 1, BudgetMonth: "2026-12", BudgetFen: 1000}
	require.NoError(t, db.Create(&budget).Error)
	assert.Error(t, db.Create(&AffiliateMonthlyBudget{PartnerID: 1, BudgetMonth: "2026-12", BudgetFen: 2000}).Error)
	selection := AffiliatePlanSelection{PartnerID: 1, SelectionVersion: 1, PlanVersionID: plan.ID}
	require.NoError(t, db.Create(&selection).Error)
	assert.Error(t, db.Create(&AffiliatePlanSelection{PartnerID: 1, SelectionVersion: 1, PlanVersionID: plan.ID}).Error)
	ledger := AffiliateLedgerEntry{BusinessKey: "release:1", AttributionID: attribution.ID}
	require.NoError(t, db.Create(&ledger).Error)
	assert.Error(t, db.Create(&AffiliateLedgerEntry{BusinessKey: "release:1", AttributionID: attribution.ID}).Error)
}

func affiliatePlanFixture(t *testing.T) (*gorm.DB, int, int) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = sqlDB.Close() })
	require.NoError(t, migrateAffiliateCoreModels(db))
	require.NoError(t, db.AutoMigrate(&User{}))
	previous := DB
	DB = db
	t.Cleanup(func() { DB = previous })
	root := User{Username: "affiliate-root", AffCode: "root-plan", Role: common.RoleRootUser}
	partner := User{Username: "affiliate-partner", AffCode: "user-plan", Role: common.RoleCommonUser}
	require.NoError(t, db.Create(&root).Error)
	require.NoError(t, db.Create(&partner).Error)
	return db, root.Id, partner.Id
}

func affiliateReleaseCommand(root int) AffiliateReleaseConfirmationCommand {
	return AffiliateReleaseConfirmationCommand{
		ActorID: root, ReleaseKey: "test-release", MatrixVersion: "matrix-v1", EvidenceSummary: "Reviewed all five acceptance reports",
		Quality:     AffiliateReleaseEvidence{Reference: "test/quality", Digest: "quality-content-digest"},
		Volume:      AffiliateReleaseEvidence{Reference: "test/volume", Digest: "volume-content-digest"},
		Consumption: AffiliateReleaseEvidence{Reference: "test/consumption", Digest: "consumption-content-digest"},
		Database:    AffiliateReleaseEvidence{Reference: "test/databases", Digest: "database-content-digest"},
		Browser:     AffiliateReleaseEvidence{Reference: "test/browser", Digest: "browser-content-digest"},
	}
}

func TestAffiliatePlanDraftRevisionAndValidation(t *testing.T) {
	db, root, _ := affiliatePlanFixture(t)
	command := AffiliatePlanDraftCommand{ActorID: root, PlanKey: "quality", Version: 1, ReleaseKey: "test-release", Rules: DefaultAffiliatePlanRules(AffiliateModeQualityFirstFunding)}
	plan, err := SaveAffiliatePlanDraft(command)
	require.NoError(t, err)
	command.ID, command.ExpectedRevision = plan.ID, plan.Revision
	command.Rules.Quality.BaseRateBPS = 900
	updated, err := SaveAffiliatePlanDraft(command)
	require.NoError(t, err)
	assert.Equal(t, plan.Revision+1, updated.Revision)
	_, err = SaveAffiliatePlanDraft(command)
	require.ErrorIs(t, err, ErrAffiliateConflict)
	require.NoError(t, ConfirmAffiliateReleaseReadiness(affiliateReleaseCommand(root)))
	// Incomplete persisted evidence cannot be used merely because Complete was set.
	require.NoError(t, db.Model(&AffiliateReleaseGate{}).Where("release_key = ?", "test-release").Update("browser_evidence", "{}").Error)
	require.ErrorIs(t, PublishAffiliatePlan(updated.ID, updated.Revision, root), ErrAffiliateReleaseNotReady)
	assert.Equal(t, int64(2000), DefaultAffiliatePlanRules(AffiliateModeQualityFirstFunding).Quality.MinimumFen)
	assert.Equal(t, int64(800), DefaultAffiliatePlanRules(AffiliateModeQualityFirstFunding).Quality.BaseRateBPS)
	assert.Equal(t, int64(1500), DefaultAffiliatePlanRules(AffiliateModeVolumeFirstFunding).Volume.RateBPS)
	assert.Equal(t, int64(500), DefaultAffiliatePlanRules(AffiliateModeConsumptionWindow).Consumption.RateBPS)
}

func TestAffiliateReleaseGate(t *testing.T) {
	db, root, user := affiliatePlanFixture(t)
	command := affiliateReleaseCommand(root)
	for _, category := range []string{"quality", "volume", "consumption", "database", "browser"} {
		t.Run(category, func(t *testing.T) {
			incomplete := command
			switch category {
			case "quality":
				incomplete.Quality.Reference = ""
			case "volume":
				incomplete.Volume.Digest = ""
			case "consumption":
				incomplete.Consumption.Reference = " "
			case "database":
				incomplete.Database.Digest = ""
			case "browser":
				incomplete.Browser.Reference = ""
			}
			require.ErrorIs(t, ConfirmAffiliateReleaseReadiness(incomplete), ErrAffiliateInvalid)
		})
	}
	unauthorized := command
	unauthorized.ActorID = user
	require.ErrorIs(t, ConfirmAffiliateReleaseReadiness(unauthorized), ErrAffiliateForbidden)
	for _, mode := range []AffiliateMode{AffiliateModeQualityFirstFunding, AffiliateModeVolumeFirstFunding, AffiliateModeConsumptionWindow} {
		plan, err := SaveAffiliatePlanDraft(AffiliatePlanDraftCommand{ActorID: root, PlanKey: string(mode), Version: 1, Rules: DefaultAffiliatePlanRules(mode), ReleaseKey: command.ReleaseKey})
		require.NoError(t, err)
		assert.Equal(t, "draft", plan.Status)
		require.ErrorIs(t, PublishAffiliatePlan(plan.ID, plan.Revision, root), ErrAffiliateReleaseNotReady)
	}
	require.NoError(t, ConfirmAffiliateReleaseReadiness(command))
	command.EvidenceSummary = "replacement"
	require.ErrorIs(t, ConfirmAffiliateReleaseReadiness(command), ErrAffiliateImmutable)
	var gate AffiliateReleaseGate
	require.NoError(t, db.First(&gate).Error)
	assert.True(t, gate.Complete)
	assert.Equal(t, root, *gate.ConfirmedBy)
	assert.Positive(t, *gate.ConfirmedAt)
	assert.NotEqual(t, command.EvidenceSummary, gate.EvidenceSummary)
	var plans []AffiliatePlanVersion
	require.NoError(t, db.Find(&plans).Error)
	for _, plan := range plans {
		require.ErrorIs(t, PublishAffiliatePlan(plan.ID, plan.Revision, user), ErrAffiliateForbidden)
		require.ErrorIs(t, PublishAffiliatePlan(plan.ID, plan.Revision+1, root), ErrAffiliateConflict)
		require.NoError(t, PublishAffiliatePlan(plan.ID, plan.Revision, root))
		_, err := SaveAffiliatePlanDraft(AffiliatePlanDraftCommand{ID: plan.ID, ExpectedRevision: plan.Revision + 1, ActorID: root, PlanKey: plan.PlanKey, Version: 1, Rules: DefaultAffiliatePlanRules(plan.Mode), ReleaseKey: "another-release"})
		require.ErrorIs(t, err, ErrAffiliateImmutable)
	}
}

func TestAffiliatePlanAssignmentAndSnapshot(t *testing.T) {
	db, root, user := affiliatePlanFixture(t)
	rules := DefaultAffiliatePlanRules(AffiliateModeQualityFirstFunding)
	mixed := rules
	mixed.Volume = DefaultAffiliatePlanRules(AffiliateModeVolumeFirstFunding).Volume
	_, err := SaveAffiliatePlanDraft(AffiliatePlanDraftCommand{ActorID: root, PlanKey: "mixed", Version: 1, Rules: mixed})
	require.ErrorIs(t, err, ErrAffiliateInvalid)
	_, err = SaveAffiliatePlanDraft(AffiliatePlanDraftCommand{ActorID: user, PlanKey: "unauthorized", Version: 1, Rules: rules})
	require.ErrorIs(t, err, ErrAffiliateForbidden)
	require.NoError(t, ConfirmAffiliateReleaseReadiness(affiliateReleaseCommand(root)))
	var plans []*AffiliatePlanVersion
	for _, mode := range []AffiliateMode{AffiliateModeQualityFirstFunding, AffiliateModeVolumeFirstFunding, AffiliateModeConsumptionWindow} {
		plan, err := SaveAffiliatePlanDraft(AffiliatePlanDraftCommand{ActorID: root, PlanKey: string(mode), Version: 1, Rules: DefaultAffiliatePlanRules(mode), ReleaseKey: "test-release"})
		require.NoError(t, err)
		plans = append(plans, plan)
	}
	zero := int64(0)
	command := AffiliatePartnerCommand{ActorID: root, UserID: user, Status: "active", AllowedPlanVersionIDs: []int64{plans[0].ID, plans[1].ID}, MonthlyBudgetFen: &zero}
	missing := command
	missing.MonthlyBudgetFen = nil
	require.ErrorIs(t, AssignAffiliatePartner(missing), ErrAffiliateInvalid)
	noPlans := command
	noPlans.AllowedPlanVersionIDs = nil
	require.ErrorIs(t, AssignAffiliatePartner(noPlans), ErrAffiliateInvalid)
	unauthorized := command
	unauthorized.ActorID = user
	require.ErrorIs(t, AssignAffiliatePartner(unauthorized), ErrAffiliateForbidden)
	require.ErrorIs(t, AssignAffiliatePartner(command), ErrAffiliatePlanUnavailable)
	for _, plan := range plans[:2] {
		require.NoError(t, PublishAffiliatePlan(plan.ID, plan.Revision, root))
	}
	require.NoError(t, AssignAffiliatePartner(command))
	selection := AffiliatePlanSelectionCommand{ActorID: user, PlanVersionID: plans[0].ID}
	require.NoError(t, SelectAffiliatePlan(selection))
	require.ErrorIs(t, SelectAffiliatePlan(selection), ErrAffiliateConflict)
	selection.ExpectedVersion = 1
	selection.PlanVersionID = plans[2].ID
	require.ErrorIs(t, SelectAffiliatePlan(selection), ErrAffiliatePlanUnavailable)
	old := AffiliateAttribution{InviteeID: 999, InviterID: user, PlanVersionID: plans[0].ID}
	require.NoError(t, db.Create(&old).Error)
	selection.PlanVersionID = plans[1].ID
	require.NoError(t, SetAffiliatePlanSelectionOpen(plans[1].ID, plans[1].Revision+1, root, false))
	require.ErrorIs(t, SelectAffiliatePlan(selection), ErrAffiliatePlanUnavailable)
	require.NoError(t, SetAffiliatePlanSelectionOpen(plans[1].ID, plans[1].Revision+2, root, true))
	require.ErrorIs(t, SetAffiliatePlanSelectionOpen(plans[1].ID, plans[1].Revision+3, user, false), ErrAffiliateForbidden)
	for _, period := range []string{"future", "expired"} {
		now := time.Now().Unix()
		changes := map[string]any{"starts_at": now + 3600, "ends_at": nil}
		if period == "expired" {
			changes = map[string]any{"starts_at": 0, "ends_at": now - 1}
		}
		require.NoError(t, db.Model(&AffiliatePartner{}).Where("user_id = ?", user).Updates(changes).Error)
		require.ErrorIs(t, SelectAffiliatePlan(selection), ErrAffiliatePartnerInactive)
	}
	require.NoError(t, db.Model(&AffiliatePartner{}).Where("user_id = ?", user).Updates(map[string]any{"starts_at": 0, "ends_at": nil}).Error)
	require.ErrorIs(t, SelectAffiliatePlan(AffiliatePlanSelectionCommand{ActorID: root, PlanVersionID: plans[0].ID}), ErrAffiliatePartnerInactive)
	require.NoError(t, SelectAffiliatePlan(selection))
	var history []AffiliatePlanSelection
	require.NoError(t, db.Order("selection_version").Find(&history).Error)
	require.Len(t, history, 2)
	assert.Equal(t, []int64{plans[0].ID, plans[1].ID}, []int64{history[0].PlanVersionID, history[1].PlanVersionID})
	require.NoError(t, db.First(&old, old.ID).Error)
	assert.Equal(t, plans[0].ID, old.PlanVersionID)
	var partner AffiliatePartner
	require.NoError(t, db.Where("user_id = ?", user).First(&partner).Error)
	budget := int64(9000)
	command.ExpectedVersion = partner.Version
	command.MonthlyBudgetFen = &budget
	require.NoError(t, AssignAffiliatePartner(command))
	require.ErrorIs(t, AssignAffiliatePartner(command), ErrAffiliateConflict)
	require.NoError(t, db.First(&partner, partner.ID).Error)
	assert.Zero(t, partner.MonthlyBudgetFen)
	require.NotNil(t, partner.NextMonthlyBudgetFen)
	assert.Equal(t, budget, *partner.NextMonthlyBudgetFen)
	shanghai := time.FixedZone("Asia/Shanghai", 8*60*60)
	assert.Equal(t, time.Now().In(shanghai).AddDate(0, 1, 0).Format("2006-01"), partner.BudgetEffectiveMonth)
	// Closing an existing allowed template must not prevent pausing its partner.
	require.NoError(t, SetAffiliatePlanSelectionOpen(plans[1].ID, plans[1].Revision+3, root, false))
	for _, status := range []string{"paused", "stopped", "terminated"} {
		command.ExpectedVersion = partner.Version
		command.Status = status
		command.Reason = "operator decision"
		require.NoError(t, AssignAffiliatePartner(command))
		selection.ExpectedVersion = partner.SelectionVersion
		require.ErrorIs(t, SelectAffiliatePlan(selection), ErrAffiliatePartnerInactive)
		require.NoError(t, db.First(&partner, partner.ID).Error)
	}
	command.ExpectedVersion = partner.Version
	command.Status = "active"
	require.ErrorIs(t, AssignAffiliatePartner(command), ErrAffiliateImmutable)
}

func TestAffiliateRepeatedRefundDeltas(t *testing.T) {
	for _, tc := range []struct {
		name             string
		mode             AffiliateMode
		basis, budget    int64
		refunds, targets []int64
	}{
		{"quality_tier", AffiliateModeQualityFirstFunding, 20000, 100000, []int64{1000, 2000, 20000}, []int64{1520, 1440, 0}},
		{"budget_cap", AffiliateModeQualityFirstFunding, 20000, 500, []int64{1000, 2000, 20000}, []int64{500, 500, 0}},
		{"volume_cap", AffiliateModeVolumeFirstFunding, 10000, 100000, []int64{4000, 8001}, []int64{900, 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, owner, partner, now := affiliateFundingFixture(t)
			require.NoError(t, migrateAffiliateRefundModels(db))
			require.NoError(t, db.Model(&partner).Update("monthly_budget_fen", tc.budget).Error)
			user, _ := affiliateFundingInvitee(t, db, partner, tc.mode, now)
			event := affiliateConfirmedFunding(t, db, user.Id, "refund-source", now, now+1, tc.basis)
			require.NoError(t, db.Model(&event).Update("price_snapshot", "3").Error)
			id, err := ClaimAffiliateCommission(event.ID, now+2)
			require.NoError(t, err)
			require.NoError(t, ReleaseAffiliateCommission(id, now+3))
			for i, refunded := range tc.refunds {
				command := AffiliateRefundCommand{FundingEventID: event.ID, ActorID: owner.Id, BusinessKey: fmt.Sprintf("refund-%d", i), ExpectedVersion: int64(i), RefundedFen: refunded, Reason: "confirmed cash refund"}
				require.NoError(t, AdjustAffiliateFunding(command))
				require.NoError(t, AdjustAffiliateFunding(command))
				var head AffiliateCommission
				require.NoError(t, db.First(&head, id).Error)
				assert.Equal(t, tc.targets[i], head.TargetRewardFen)
				var saved User
				require.NoError(t, db.First(&saved, owner.Id).Error)
				quota, err := AffiliateRewardQuota(tc.targets[i], AffiliateQuotaSnapshot{Price: "3", QuotaPerUnit: "500000"})
				require.NoError(t, err)
				assert.Equal(t, quota, saved.AffQuota)
				assert.Zero(t, saved.Quota)
				var budget AffiliateMonthlyBudget
				require.NoError(t, db.Where("partner_id = ? AND budget_month = ?", partner.ID, "2026-12").First(&budget).Error)
				assert.Equal(t, tc.targets[i], budget.UsedFen)
				command.RefundedFen++
				require.ErrorIs(t, AdjustAffiliateFunding(command), ErrAffiliateImmutable)
			}
		})
	}
}

func TestAffiliateRefundReceivableDoesNotDebitWallet(t *testing.T) {
	db, owner, partner, now := affiliateFundingFixture(t)
	require.NoError(t, migrateAffiliateRefundModels(db))
	require.NoError(t, migrateAffiliateWalletCreditModels(db))
	user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, now)
	event := affiliateConfirmedFunding(t, db, user.Id, "transferred-refund", now, now+1, 20000)
	id, err := ClaimAffiliateCommission(event.ID, now+2)
	require.NoError(t, err)
	require.NoError(t, ReleaseAffiliateCommission(id, now+3))
	require.NoError(t, TransferAffiliateRewards(AffiliateTransferCommand{UserID: owner.Id, Quota: 10000000, RequestID: "move-before-refund"}))
	require.NoError(t, AdjustAffiliateFunding(AffiliateRefundCommand{FundingEventID: event.ID, ActorID: owner.Id, BusinessKey: "refund-all", RefundedFen: 20000, Reason: "full refund"}))
	var saved User
	require.NoError(t, db.First(&saved, owner.Id).Error)
	assert.Zero(t, saved.AffQuota)
	assert.Equal(t, 10000000, saved.Quota)
	var receivable AffiliateReceivable
	require.NoError(t, db.First(&receivable).Error)
	assert.EqualValues(t, 10000000, receivable.AmountQuota)
	summary, err := GetAffiliateSelfSummary(owner.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 10000000, summary.ReceivableQuota)
	other, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeVolumeFirstFunding, now+10)
	otherFunding := affiliateConfirmedFunding(t, db, other.Id, "blocked-new-reward", now+10, now+11, 2000)
	otherID, err := ClaimAffiliateCommission(otherFunding.ID, now+12)
	require.NoError(t, err)
	require.ErrorIs(t, ReleaseAffiliateCommission(otherID, now+13), ErrAffiliateReleaseBlocked)
	resolve := AffiliateReceivableCommand{ReceivableID: receivable.ID, ActorID: owner.Id, BusinessKey: "repayment-one", ExpectedVersion: receivable.Version, Resolution: "repaid", Quota: 4000000, Reason: "received outside the wallet"}
	require.NoError(t, ResolveAffiliateReceivable(resolve))
	require.NoError(t, ResolveAffiliateReceivable(resolve))
	require.ErrorIs(t, ReleaseAffiliateCommission(otherID, now+13), ErrAffiliateReleaseBlocked)
	summary, err = GetAffiliateSelfSummary(owner.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 6000000, summary.ReceivableQuota)
	resolve.BusinessKey, resolve.ExpectedVersion, resolve.Resolution, resolve.Quota = "waiver-rest", receivable.Version+1, "waived", 6000000
	require.NoError(t, db.Model(&partner).Update("status", "paused").Error)
	require.NoError(t, ResolveAffiliateReceivable(resolve))
	require.NoError(t, ReleaseAffiliateCommission(otherID, now+13))
	require.NoError(t, db.Model(&partner).Update("status", "active").Error)
	require.NoError(t, ReleaseAffiliateCommission(otherID, now+13))
	require.NoError(t, db.First(&saved, owner.Id).Error)
	assert.Equal(t, 10000000, saved.Quota)
	assert.Equal(t, 1500000, saved.AffQuota)
	summary, err = GetAffiliateSelfSummary(owner.Id)
	require.NoError(t, err)
	assert.Zero(t, summary.ReceivableQuota)
}

func TestAffiliateRefundPreservesOtherFundingAndLedgerSources(t *testing.T) {
	db, owner, partner, now := affiliateFundingFixture(t)
	user, attribution := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, now)
	require.NoError(t, db.Create(&AffiliateCommission{ID: 8000, AttributionID: 8000, Status: "closed"}).Error)
	event := affiliateConfirmedFunding(t, db, user.Id, "source-specific-refund", now, now+1, 20000)
	id, err := ClaimAffiliateCommission(event.ID, now+2)
	require.NoError(t, err)
	require.NoError(t, ReleaseAffiliateCommission(id, now+3))
	other := affiliateConfirmedFunding(t, db, user.Id, "unclaimed-other-funding", now+5, now+6, 5000)
	require.NoError(t, AdjustAffiliateFunding(AffiliateRefundCommand{FundingEventID: other.ID, ActorID: owner.Id, BusinessKey: "refund-other", RefundedFen: 5000, Reason: "unrelated funding refund"}))
	var head AffiliateCommission
	require.NoError(t, db.First(&head, id).Error)
	assert.EqualValues(t, 2000, head.TargetRewardFen)
	require.NoError(t, AdjustAffiliateFunding(AffiliateRefundCommand{FundingEventID: event.ID, ActorID: owner.Id, BusinessKey: "refund-half-original", RefundedFen: 10000, Reason: "partial refund"}))
	var release AffiliateLedgerEntry
	require.NoError(t, db.Where("attribution_id = ? AND entry_type = ?", attribution.ID, "release").First(&release).Error)
	assert.EqualValues(t, 4000000, release.RemainingTransferQuota)
	var saved User
	require.NoError(t, db.First(&saved, owner.Id).Error)
	assert.Equal(t, 4000000, saved.AffQuota)
	assert.Zero(t, saved.Quota)
	var outstanding int64
	require.NoError(t, db.Model(&AffiliateReceivable{}).Where("status = ?", "open").Count(&outstanding).Error)
	assert.Zero(t, outstanding)
	var adjustments []AffiliateLedgerEntry
	require.NoError(t, db.Where("attribution_id = ? AND entry_type = ?", attribution.ID, "refund").Find(&adjustments).Error)
	require.Len(t, adjustments, 1)
	assert.EqualValues(t, -1200, adjustments[0].AmountFen)
	assert.EqualValues(t, -6000000, adjustments[0].QuotaDelta)
}

func TestAffiliateLedgerReconciliationUsesPrimaryLedger(t *testing.T) {
	db, owner, partner, now := affiliateFundingFixture(t)
	user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, now)
	funding := affiliateConfirmedFunding(t, db, user.Id, "reconciliation-funding", now, now+1, 20000)
	id, err := ClaimAffiliateCommission(funding.ID, now+2)
	require.NoError(t, err)
	require.NoError(t, ReleaseAffiliateCommission(id, now+3))
	require.NoError(t, TransferAffiliateRewards(AffiliateTransferCommand{UserID: owner.Id, Quota: 5000000, RequestID: "reconciliation-transfer"}))
	require.NoError(t, AdjustAffiliateFunding(AffiliateRefundCommand{FundingEventID: funding.ID, ActorID: owner.Id, BusinessKey: "reconciliation-refund", RefundedFen: 5000, Reason: "confirmed partial refund"}))
	selfRows, selfTotal, err := ListAffiliateSelfCommissions(owner.Id, 0, 20)
	require.NoError(t, err)
	require.EqualValues(t, 1, selfTotal)
	require.Len(t, selfRows, 1)
	selfData, err := common.Marshal(selfRows)
	require.NoError(t, err)
	assert.NotContains(t, string(selfData), "invitee_id")
	assert.NotContains(t, string(selfData), "partner_id")
	require.NoError(t, db.Where("1 = 1").Delete(&Log{}).Error)
	result, err := ReconcileAffiliateLedger()
	require.NoError(t, err)
	require.Len(t, result.Rows, 1)
	assert.Equal(t, owner.Id, result.Rows[0].UserID)
	assert.EqualValues(t, 1000000, result.Rows[0].AvailableQuota)
	assert.EqualValues(t, 1000000, result.Rows[0].ExpectedAffQuota)
	assert.Zero(t, result.Rows[0].Difference)
	require.NoError(t, db.Model(&User{}).Where("id = ?", owner.Id).Update("aff_quota", 1000001).Error)
	result, err = ReconcileAffiliateLedger()
	require.NoError(t, err)
	assert.EqualValues(t, 1, result.Rows[0].Difference)
}

func TestAffiliatePartnerStatusPreservesScheduledBudget(t *testing.T) {
	db, root, user := affiliatePlanFixture(t)
	futureBudget := int64(25000)
	partner := AffiliatePartner{UserID: user, Status: "active", StartsAt: 0, MonthlyBudgetFen: 10000, NextMonthlyBudgetFen: &futureBudget, BudgetEffectiveMonth: "2027-01", Version: 3, SelectionVersion: 4}
	require.NoError(t, db.Create(&partner).Error)
	require.NoError(t, ChangeAffiliatePartnerStatus(root, user, 3, "paused", "review required"))
	var saved AffiliatePartner
	require.NoError(t, db.First(&saved, partner.ID).Error)
	assert.Equal(t, "paused", saved.Status)
	assert.Equal(t, int64(4), saved.Version)
	assert.Equal(t, int64(5), saved.SelectionVersion)
	assert.NotNil(t, saved.NextMonthlyBudgetFen)
	assert.Equal(t, futureBudget, *saved.NextMonthlyBudgetFen)
	assert.Equal(t, "2027-01", saved.BudgetEffectiveMonth)
	assert.ErrorIs(t, ChangeAffiliatePartnerStatus(root, user, 3, "active", "restore"), ErrAffiliateConflict)
}

func TestAffiliatePlanRulesRejectsMixedModes(t *testing.T) {
	quality := AffiliateQualityRules{
		MinimumFen:          2000,
		UpperTierMinimumFen: 20000,
		BaseRateBPS:         800,
		UpperRateBPS:        1000,
		PerInviteeCapFen:    5000,
		WindowSeconds:       30 * 24 * 60 * 60,
	}
	plan := AffiliatePlanRules{
		Mode:    AffiliateModeQualityFirstFunding,
		Quality: &quality,
		Volume:  &AffiliateVolumeRules{MinimumFen: 2000, RateBPS: 1500, PerInviteeCapFen: 1000},
	}
	require.Error(t, plan.Validate())
}

func TestAffiliateSimplifiedApplicationAndImmediateBudget(t *testing.T) {
	db, root, user := affiliatePlanFixture(t)
	require.NoError(t, EnsureAffiliatePlanConfigs())
	cards, err := ListAffiliatePlanCards(true)
	require.NoError(t, err)
	require.Len(t, cards, 3)
	for _, card := range cards {
		assert.True(t, card.Enabled)
	}
	card := cards[0]
	var rules AffiliatePlanRules
	require.NoError(t, common.UnmarshalJsonStr(card.RulesJSON, &rules))
	if rules.Mode == AffiliateModeQualityFirstFunding {
		rules.Quality.BaseRateBPS = 900
	}
	updated, err := SaveAffiliateCurrentPlan(rules.Mode, rules, card.Revision, root)
	require.NoError(t, err)
	assert.Equal(t, card.Revision+1, updated.Revision)
	application, err := SubmitAffiliateApplication(user, rules.Mode)
	require.NoError(t, err)
	again, err := SubmitAffiliateApplication(user, rules.Mode)
	require.NoError(t, err)
	assert.Equal(t, application.ID, again.ID)
	require.NoError(t, ApproveAffiliateApplication(application.ID, root, 1000, "approved", application.Version))
	var partner AffiliatePartner
	require.NoError(t, db.Where("user_id = ?", user).First(&partner).Error)
	assert.Equal(t, "active", partner.Status)
	assert.Equal(t, int64(1000), partner.MonthlyBudgetFen)
	require.NotNil(t, partner.CurrentPlanVersionID)
	month := AffiliateBudgetMonth(common.GetTimestamp())
	var budget AffiliateMonthlyBudget
	require.NoError(t, db.Where("partner_id = ? AND budget_month = ?", partner.ID, month).First(&budget).Error)
	assert.Equal(t, int64(1000), budget.BudgetFen)
	require.NoError(t, UpdateAffiliatePartnerBudget(partner.ID, root, 2000, partner.Version))
	require.NoError(t, db.First(&partner, partner.ID).Error)
	assert.Equal(t, int64(2000), partner.MonthlyBudgetFen)
	require.NoError(t, db.Where("partner_id = ? AND budget_month = ?", partner.ID, month).First(&budget).Error)
	assert.Equal(t, int64(2000), budget.BudgetFen)
	_, err = SubmitAffiliateApplication(user, rules.Mode)
	require.ErrorIs(t, err, ErrAffiliatePartnerInactive)
}
