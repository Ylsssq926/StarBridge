package model

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"gorm.io/gorm/schema"
)

// The fixture is shared by the three modes because they share funding facts,
// qualification, monthly budgets, and reward release.
func affiliateFundingFixture(t *testing.T) (*gorm.DB, User, AffiliatePartner, int64) {
	t.Helper()
	var driver gorm.Dialector
	dialect := os.Getenv("TEST_AFFILIATE_DB")
	prefix := fmt.Sprintf("af_%d_", time.Now().UnixNano()%1_000_000_000)
	config := &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)}
	switch dialect {
	case "mysql":
		require.NotEmpty(t, os.Getenv("TEST_MYSQL_DSN"))
		driver = mysql.Open(os.Getenv("TEST_MYSQL_DSN"))
		config.NamingStrategy = schema.NamingStrategy{TablePrefix: prefix}
	case "postgres":
		require.NotEmpty(t, os.Getenv("TEST_POSTGRES_DSN"))
		driver = postgres.New(postgres.Config{DSN: os.Getenv("TEST_POSTGRES_DSN"), PreferSimpleProtocol: true})
		config.NamingStrategy = schema.NamingStrategy{TablePrefix: prefix}
	default:
		dialect = "sqlite"
		driver = sqlite.Open(filepath.Join(t.TempDir(), "funding.db"))
	}
	db, err := gorm.Open(driver, config)
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	oldDB, oldLogDB := DB, LOG_DB
	oldMain, oldLog := common.MainDatabaseType(), common.LogDatabaseType()
	oldRedis, oldBatch := common.RedisEnabled, common.BatchUpdateEnabled
	oldPrice, oldUnit := operation_setting.Price, common.QuotaPerUnit
	oldPayment := *operation_setting.GetPaymentSetting()
	DB, LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
	common.RedisEnabled, common.BatchUpdateEnabled = false, false
	operation_setting.Price, common.QuotaPerUnit = 1, 500000
	operation_setting.GetPaymentSetting().ComplianceConfirmed = true
	operation_setting.GetPaymentSetting().ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
	initCol()
	models := []any{&AffiliateSaleProofSnapshot{}, &AffiliateLedgerEntry{}, &AffiliateCommission{}, &AffiliateMonthlyBudget{}, &AffiliateFundingEvent{}, &AffiliateSaleProof{}, &AffiliateAttribution{}, &AffiliatePartner{}, &AffiliatePlanVersion{}, &AffiliateReleaseGate{}, &AffiliatePlanSelection{}, &AffiliateFundingLot{}, &AffiliateWalletOperation{}, &AffiliateTrackedWallet{}, &User{}, &TopUp{}, &Redemption{}, &Log{}}
	t.Cleanup(func() {
		if dialect != "sqlite" {
			for _, value := range models {
				require.NoError(t, db.Migrator().DropTable(value))
			}
		}
		DB, LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMain, oldLog)
		common.RedisEnabled, common.BatchUpdateEnabled = oldRedis, oldBatch
		operation_setting.Price, common.QuotaPerUnit = oldPrice, oldUnit
		*operation_setting.GetPaymentSetting() = oldPayment
		initCol()
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&User{}, &TopUp{}, &Redemption{}, &Log{}))
	require.NoError(t, migrateAffiliateCoreModels(db))
	require.NoError(t, migrateAffiliateFundingModels(db))
	require.NoError(t, migrateAffiliateWalletModels(db))
	require.NoError(t, migrateAffiliateWalletCreditModels(db))
	require.NoError(t, migrateAffiliateRefundModels(db))
	require.NoError(t, migrateAffiliateConsumptionModels(db))
	user := User{Username: "reward-owner", AffCode: "reward-owner", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&user).Error)
	partner := AffiliatePartner{UserID: user.Id, Status: "active", MonthlyBudgetFen: 100000, Version: 1}
	require.NoError(t, db.Create(&partner).Error)
	now := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC).Unix()
	return db, user, partner, now
}

func affiliateFundingInvitee(t *testing.T, db *gorm.DB, partner AffiliatePartner, mode AffiliateMode, now int64) (User, AffiliateAttribution) {
	t.Helper()
	user := User{Username: fmt.Sprintf("invitee-%s-%d", mode, now), AffCode: fmt.Sprintf("i-%s-%d", mode[:3], now), Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&user).Error)
	rules, err := common.Marshal(DefaultAffiliatePlanRules(mode))
	require.NoError(t, err)
	key := "test-only-funding"
	gate := AffiliateReleaseGate{}
	err = db.Where("release_key = ?", key).First(&gate).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		require.NoError(t, ConfirmAffiliateReleaseReadiness(AffiliateReleaseConfirmationCommand{
			ActorID: partner.UserID, ReleaseKey: key, MatrixVersion: "test-only", EvidenceSummary: "isolated test fixture",
			Quality: AffiliateReleaseEvidence{Reference: "test/quality", Digest: "test"}, Volume: AffiliateReleaseEvidence{Reference: "test/volume", Digest: "test"}, Consumption: AffiliateReleaseEvidence{Reference: "test/consumption", Digest: "test"}, Database: AffiliateReleaseEvidence{Reference: "test/database", Digest: "test"}, Browser: AffiliateReleaseEvidence{Reference: "test/browser", Digest: "test"},
		}))
	} else {
		require.NoError(t, err)
	}
	plan := AffiliatePlanVersion{PlanKey: fmt.Sprintf("%s-%d", mode, user.Id), Version: 1, Mode: mode, RulesJSON: string(rules), Status: "published", ReleaseKey: &key}
	require.NoError(t, db.Create(&plan).Error)
	attribution := AffiliateAttribution{InviteeID: user.Id, InviterID: partner.UserID, PartnerID: partner.ID, PlanVersionID: plan.ID, BoundAt: now - 60, DeadlineAt: now + 30*86400}
	require.NoError(t, db.Create(&attribution).Error)
	return user, attribution
}

func affiliateConfirmedFunding(t *testing.T, db *gorm.DB, userID int, source string, occurred, completed, fen int64) AffiliateFundingEvent {
	t.Helper()
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		if err := RecordAffiliateFundingTx(tx, AffiliateFundingFact{SourceType: "epay", SourceID: source, UserID: userID, OccurredAt: occurred, CreditedQuota: 10000000, Currency: "CNY"}); err != nil {
			return err
		}
		return ConfirmAffiliateFundingTx(tx, AffiliateFundingConfirmation{SourceType: "epay", SourceID: source, BasisFen: fen, ConfirmedAt: completed, Snapshot: AffiliateQuotaSnapshot{Price: "1", QuotaPerUnit: "500000"}})
	}))
	var event AffiliateFundingEvent
	require.NoError(t, db.Where("source_type = ? AND source_id = ?", "epay", source).First(&event).Error)
	return event
}

func TestAffiliateFundingFactsAndConfirmation(t *testing.T) {
	db, _, partner, now := affiliateFundingFixture(t)
	user, attribution := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, now)
	fact := AffiliateFundingFact{SourceType: "epay", SourceID: "immutable", UserID: user.Id, OccurredAt: now, CreditedQuota: 10000000, Currency: "CNY"}
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return RecordAffiliateFundingTx(tx, fact) }))
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return RecordAffiliateFundingTx(tx, fact) }))
	changed := fact
	changed.CreditedQuota++
	require.Error(t, db.Transaction(func(tx *gorm.DB) error { return RecordAffiliateFundingTx(tx, changed) }))
	confirmation := AffiliateFundingConfirmation{SourceType: fact.SourceType, SourceID: fact.SourceID, BasisFen: 2000, ConfirmedAt: now + 1, Snapshot: AffiliateQuotaSnapshot{Price: "2", QuotaPerUnit: "500000"}}
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return ConfirmAffiliateFundingTx(tx, confirmation) }))
	confirmation.ConfirmedAt += 86400
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return ConfirmAffiliateFundingTx(tx, confirmation) }))
	var event AffiliateFundingEvent
	require.NoError(t, db.First(&event).Error)
	assert.Equal(t, fact.OccurredAt, event.OccurredAt)
	assert.Equal(t, fact.CreditedQuota, event.CreditedQuota)
	require.NotNil(t, event.ReadyOrdinal)
	assert.EqualValues(t, 1, *event.ReadyOrdinal)
	assert.Equal(t, attribution.ID, *event.AttributionID)
	assert.Equal(t, now+1, *event.EvidenceCompletedAt)
	confirmation.BasisFen++
	require.Error(t, db.Transaction(func(tx *gorm.DB) error { return ConfirmAffiliateFundingTx(tx, confirmation) }))
	noAttribution := User{Username: "unattributed", AffCode: "unattributed"}
	require.NoError(t, db.Create(&noAttribution).Error)
	orphan := affiliateConfirmedFunding(t, db, noAttribution.Id, "unattributed", now, now+1, 2000)
	require.NoError(t, db.Create(&AffiliateAttribution{InviteeID: noAttribution.Id, InviterID: partner.UserID, PartnerID: partner.ID, PlanVersionID: attribution.PlanVersionID, BoundAt: now - 1, DeadlineAt: now + 86400}).Error)
	_, err := ReconcileAffiliateFunding(100)
	require.NoError(t, err)
	require.NoError(t, db.First(&orphan, orphan.ID).Error)
	assert.Nil(t, orphan.AttributionID)
	assert.Nil(t, orphan.ReadyOrdinal)
}

func TestAffiliateEpayFundingAtomicity(t *testing.T) {
	db, _, partner, now := affiliateFundingFixture(t)
	user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, time.Now().Unix())
	order := TopUp{UserId: user.Id, Amount: 20, Money: 20.006, TradeNo: "epay-order", PaymentProvider: PaymentProviderEpay, PaymentMethod: "alipay", Status: common.TopUpStatusPending}
	require.NoError(t, db.Create(&order).Error)
	_, err := RechargeEpay(order.TradeNo, "alipay", "")
	require.NoError(t, err)
	already, err := RechargeEpay(order.TradeNo, "alipay", "")
	require.NoError(t, err)
	assert.True(t, already)
	var event AffiliateFundingEvent
	require.NoError(t, db.Where("source_id = ?", order.TradeNo).First(&event).Error)
	assert.EqualValues(t, 2001, event.CashBasisFen)
	assert.EqualValues(t, 10000000, event.CreditedQuota)
	assert.NotNil(t, event.ReadyOrdinal)
	var saved User
	require.NoError(t, db.First(&saved, user.Id).Error)
	assert.Equal(t, 10000000, saved.Quota)
	bad := order
	bad.Id, bad.TradeNo, bad.Status = 0, "failed-fact", common.TopUpStatusPending
	require.NoError(t, db.Create(&bad).Error)
	require.NoError(t, db.Callback().Create().Before("gorm:create").Register("affiliate-test:fail-funding", func(tx *gorm.DB) {
		if tx.Statement.Schema != nil && tx.Statement.Schema.Name == "AffiliateFundingEvent" {
			tx.AddError(errors.New("funding storage unavailable"))
		}
	}))
	_, err = RechargeEpay(bad.TradeNo, "alipay", "")
	require.Error(t, err)
	require.NoError(t, db.Callback().Create().Remove("affiliate-test:fail-funding"))
	require.NoError(t, db.First(&saved, user.Id).Error)
	assert.Equal(t, 10000000, saved.Quota)
	require.NoError(t, db.First(&bad, bad.Id).Error)
	assert.Equal(t, common.TopUpStatusPending, bad.Status)
	_ = now
}

func TestAffiliateManualAndUnsupportedFunding(t *testing.T) {
	db, _, partner, _ := affiliateFundingFixture(t)
	user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, time.Now().Unix())
	for _, tc := range []struct {
		source, provider string
		confirmed        bool
		status           string
	}{
		{"manual-unconfirmed", PaymentProviderEpay, false, "waiting_proof"},
		{"manual-confirmed", PaymentProviderEpay, true, "confirmed"},
		{"manual-stripe", PaymentProviderStripe, true, "unsupported"},
	} {
		order := TopUp{UserId: user.Id, Amount: 20, Money: 20, TradeNo: tc.source, PaymentProvider: tc.provider, Status: common.TopUpStatusPending}
		require.NoError(t, db.Create(&order).Error)
		require.NoError(t, ManualCompleteTopUp(order.TradeNo, "", tc.confirmed))
		var event AffiliateFundingEvent
		require.NoError(t, db.Where("source_id = ?", tc.source).First(&event).Error)
		assert.Equal(t, tc.status, event.EvidenceStatus)
		if tc.status == "unsupported" {
			assert.Empty(t, event.Currency)
			assert.Nil(t, event.ReadyOrdinal)
		}
	}
}

func TestAffiliateRedemptionFactAndSaleProof(t *testing.T) {
	for _, proofFirst := range []bool{true, false} {
		t.Run(strconv.FormatBool(proofFirst), func(t *testing.T) {
			db, owner, partner, now := affiliateFundingFixture(t)
			user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, now)
			code := Redemption{Key: "paid-code", Quota: 10000000, Status: common.RedemptionCodeStatusEnabled}
			require.NoError(t, db.Create(&code).Error)
			command := AffiliateSaleProofCommand{RedemptionID: int64(code.Id), ActorID: owner.Id, FaceValueFen: 2000, FaceValueQuota: 10000000, SourceType: "paid", BatchReference: "batch", ConfirmedAt: now + 10, Snapshot: AffiliateQuotaSnapshot{Price: "1", QuotaPerUnit: "500000"}}
			if proofFirst {
				require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return MergeAffiliateSaleProofTx(tx, command) }))
			}
			require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return RecordAffiliateRedemptionTx(tx, &code, user.Id, now) }))
			if !proofFirst {
				require.NoError(t, db.Model(&code).Updates(map[string]any{"quota": 1, "redeemed_time": now + 1000, "used_user_id": owner.Id}).Error)
				require.NoError(t, db.Delete(&code).Error)
			}
			require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return MergeAffiliateSaleProofTx(tx, command) }))
			require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return MergeAffiliateSaleProofTx(tx, command) }))
			var event AffiliateFundingEvent
			require.NoError(t, db.Where("source_type = ? AND source_id = ?", "redemption", strconv.Itoa(code.Id)).First(&event).Error)
			assert.Equal(t, user.Id, event.UserID)
			assert.Equal(t, now, event.OccurredAt)
			assert.EqualValues(t, 10000000, event.CreditedQuota)
			assert.EqualValues(t, 2000, event.FaceValueFen)
			require.NotNil(t, event.EvidenceCompletedAt)
			assert.Equal(t, max(now+10, event.CreatedAt), *event.EvidenceCompletedAt)
			require.NotNil(t, event.ReadyOrdinal)
			command.FaceValueFen++
			require.Error(t, db.Transaction(func(tx *gorm.DB) error { return MergeAffiliateSaleProofTx(tx, command) }))
		})
	}
}

func TestAffiliateClaimReadyOrderAndModes(t *testing.T) {
	for _, mode := range []AffiliateMode{AffiliateModeQualityFirstFunding, AffiliateModeVolumeFirstFunding, AffiliateModeConsumptionWindow} {
		t.Run(string(mode), func(t *testing.T) {
			db, _, partner, now := affiliateFundingFixture(t)
			user, attribution := affiliateFundingInvitee(t, db, partner, mode, now)
			small := affiliateConfirmedFunding(t, db, user.Id, "small", now, now+1, 100)
			first := affiliateConfirmedFunding(t, db, user.Id, "first-ready", now+1, now+2, 2000)
			later := affiliateConfirmedFunding(t, db, user.Id, "later-ready", now, now+3, 20000)
			id, err := ClaimAffiliateCommission(later.ID, now+4)
			require.NoError(t, err)
			require.Positive(t, id)
			var head AffiliateCommission
			require.NoError(t, db.First(&head, id).Error)
			assert.Equal(t, first.ID, *head.ActivationFundingID)
			require.NoError(t, db.First(&attribution, attribution.ID).Error)
			assert.Equal(t, first.ID, *attribution.ClaimedEventID)
			assert.NotEqual(t, small.ID, *attribution.ClaimedEventID)
			wantFen := int64(160)
			if mode == AffiliateModeVolumeFirstFunding {
				wantFen = 300
			}
			if mode == AffiliateModeConsumptionWindow {
				wantFen = 0
				require.NotNil(t, attribution.ConsumeStartsAt)
				require.NotNil(t, attribution.ConsumeEndsAt)
				assert.Equal(t, first.OccurredAt, *attribution.ConsumeStartsAt)
				assert.Equal(t, first.OccurredAt+30*86400, *attribution.ConsumeEndsAt)
			}
			assert.Equal(t, wantFen, head.ApprovedRewardFen)
			require.NoError(t, ReleaseAffiliateCommission(id, now+4))
			require.NoError(t, ReleaseAffiliateCommission(id, now+5))
			replayed, err := ClaimAffiliateCommission(later.ID, now+6)
			require.NoError(t, err)
			assert.Equal(t, id, replayed)
			var owner User
			require.NoError(t, db.First(&owner, partner.UserID).Error)
			assert.EqualValues(t, wantFen*5000, owner.AffQuota)
			assert.Equal(t, owner.AffQuota, owner.AffHistoryQuota)
		})
	}
}

func TestAffiliateMonthlyBudgetAndReleaseRecovery(t *testing.T) {
	db, _, partner, now := affiliateFundingFixture(t)
	require.NoError(t, db.Model(&partner).Update("monthly_budget_fen", 200).Error)
	partner.MonthlyBudgetFen = 200
	var ids []int64
	for i, mode := range []AffiliateMode{AffiliateModeQualityFirstFunding, AffiliateModeVolumeFirstFunding, AffiliateModeQualityFirstFunding} {
		user, _ := affiliateFundingInvitee(t, db, partner, mode, now+int64(i))
		event := affiliateConfirmedFunding(t, db, user.Id, fmt.Sprintf("budget-%d", i), now+int64(i), now+int64(i)+1, 2000)
		id, err := ClaimAffiliateCommission(event.ID, now+40*86400)
		require.NoError(t, err)
		ids = append(ids, id)
	}
	var heads []AffiliateCommission
	require.NoError(t, db.Order("id").Find(&heads).Error)
	require.Len(t, heads, 3)
	assert.Equal(t, []int64{160, 40, 0}, []int64{heads[0].ApprovedRewardFen, heads[1].ApprovedRewardFen, heads[2].ApprovedRewardFen})
	assert.Equal(t, "2026-12", heads[0].BudgetMonth)
	var budget AffiliateMonthlyBudget
	require.NoError(t, db.First(&budget).Error)
	assert.EqualValues(t, 200, budget.UsedFen)
	require.NoError(t, db.Model(&partner).Update("status", "paused").Error)
	require.ErrorIs(t, ReleaseAffiliateCommission(ids[0], now), ErrAffiliateReleaseBlocked)
	require.NoError(t, db.Model(&partner).Update("status", "active").Error)
	operation_setting.GetPaymentSetting().ComplianceConfirmed = false
	require.ErrorIs(t, ReleaseAffiliateCommission(ids[0], now), ErrAffiliateReleaseBlocked)
	operation_setting.GetPaymentSetting().ComplianceConfirmed = true
	require.NoError(t, db.Model(&User{}).Where("id = ?", partner.UserID).Update("aff_history", common.MaxWalletQuota).Error)
	require.Error(t, ReleaseAffiliateCommission(ids[0], now))
	require.NoError(t, db.Model(&User{}).Where("id = ?", partner.UserID).Update("aff_history", 0).Error)
	processed, err := ProcessReadyAffiliateFundingContext(context.Background(), 100)
	require.NoError(t, err)
	assert.GreaterOrEqual(t, processed, 0)
	released, err := ReleasePendingAffiliateCommissionsContext(context.Background(), 100)
	require.NoError(t, err)
	assert.Equal(t, 3, released)
	_, err = ReleasePendingAffiliateCommissionsContext(context.Background(), 100)
	require.NoError(t, err)
	var owner User
	require.NoError(t, db.First(&owner, partner.UserID).Error)
	assert.Equal(t, 1000000, owner.AffQuota)
	assert.Equal(t, owner.AffQuota, owner.AffHistoryQuota)
	var entries []AffiliateLedgerEntry
	require.NoError(t, db.Where("entry_type = ?", "release").Find(&entries).Error)
	assert.Len(t, entries, 3)
}

func TestAffiliateFundingReconciliationSkipsMissingProof(t *testing.T) {
	db, owner, partner, now := affiliateFundingFixture(t)
	user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, now)
	for i := range 3 {
		code := Redemption{Key: fmt.Sprintf("pending-%d", i), Quota: 10000000, Status: common.RedemptionCodeStatusEnabled}
		require.NoError(t, db.Create(&code).Error)
		require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return RecordAffiliateRedemptionTx(tx, &code, user.Id, now) }))
		if i == 2 {
			at := now + 10
			require.NoError(t, db.Create(&AffiliateSaleProof{RedemptionID: int64(code.Id), Status: "sold", SourceType: "paid", FaceValueFen: 2000, FaceValueQuota: 10000000, ConfirmedBy: &owner.Id, ConfirmedAt: &at}).Error)
		}
	}
	processed, err := ReconcileAffiliateFunding(1)
	require.NoError(t, err)
	assert.Equal(t, 1, processed)
	var ready int64
	require.NoError(t, db.Model(&AffiliateFundingEvent{}).Where("ready_ordinal IS NOT NULL").Count(&ready).Error)
	assert.EqualValues(t, 1, ready)
}

func TestAffiliateClaimScanAdvancesPastSmallPayments(t *testing.T) {
	db, _, partner, now := affiliateFundingFixture(t)
	user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, now)
	affiliateConfirmedFunding(t, db, user.Id, "small-1", now, now+1, 100)
	_, err := ProcessReadyAffiliateFunding(1)
	require.NoError(t, err)
	processed, err := ProcessReadyAffiliateFunding(1)
	require.NoError(t, err)
	assert.Zero(t, processed)
}

func TestAffiliateManualEvidenceUsesOriginalPayment(t *testing.T) {
	db, _, partner, _ := affiliateFundingFixture(t)
	user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, time.Now().Unix())
	order := TopUp{UserId: user.Id, Amount: 20, Money: 20, TradeNo: "original-manual", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
	require.NoError(t, db.Create(&order).Error)
	require.NoError(t, ManualCompleteTopUp(order.TradeNo, ""))
	require.NoError(t, db.Model(&order).Update("money", 999).Error)
	require.NoError(t, ManualCompleteTopUp(order.TradeNo, "", true))
	var event AffiliateFundingEvent
	require.NoError(t, db.Where("source_id = ?", order.TradeNo).First(&event).Error)
	assert.EqualValues(t, 2000, event.CashBasisFen)
	assert.EqualValues(t, 10000000, event.CreditedQuota)
}

func TestAffiliateClaimUsesNetBasisAndOccurrence(t *testing.T) {
	db, _, partner, now := affiliateFundingFixture(t)
	user, attribution := affiliateFundingInvitee(t, db, partner, AffiliateModeQualityFirstFunding, now)
	tooEarly := affiliateConfirmedFunding(t, db, user.Id, "before-registration", attribution.BoundAt-1, now, 20000)
	netSmall := affiliateConfirmedFunding(t, db, user.Id, "refunded-before-claim", now, now+1, 2000)
	require.NoError(t, db.Model(&netSmall).Update("refunded_fen", 1).Error)
	eligible := affiliateConfirmedFunding(t, db, user.Id, "net-eligible", now, now+2, 3000)
	require.NoError(t, db.Model(&eligible).Update("refunded_fen", 1000).Error)
	id, err := ClaimAffiliateCommission(tooEarly.ID, math.MaxInt32)
	require.NoError(t, err)
	var head AffiliateCommission
	require.NoError(t, db.First(&head, id).Error)
	assert.Equal(t, eligible.ID, *head.ActivationFundingID)
	assert.EqualValues(t, 160, head.TargetRewardFen)
}
