package model

import (
	"context"
	"fmt"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func setupAffiliateWalletTest(t *testing.T) *User {
	t.Helper()
	previousDB := DB
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "affiliate-wallet.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	DB = db
	t.Cleanup(func() {
		DB = previousDB
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&User{}))
	require.NoError(t, migrateAffiliateCoreModels(db))
	require.NoError(t, migrateAffiliateWalletModels(db))
	require.NoError(t, migrateAffiliateWalletCreditModels(db))
	require.NoError(t, migrateAffiliateRefundModels(db))
	require.NoError(t, migrateAffiliateConsumptionModels(db))
	user := &User{Username: "tracked-wallet", Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(user).Error)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return createAffiliateTrackedWalletTx(tx, user)
	}))
	return user
}

func creditAffiliateWalletTest(t *testing.T, userID int, key, kind string, quota int64) {
	t.Helper()
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return ApplyAffiliateWalletCreditTx(tx, AffiliateWalletCreditCommand{
			UserID: userID, BusinessKey: key, SourceType: kind, SourceID: key,
			Kind: kind, Quota: quota,
		})
	}))
}

func TestAffiliateAttributionRegistrationIsAtomicAndFrozen(t *testing.T) {
	_, root, inviter := affiliatePlanFixture(t)
	require.NoError(t, migrateAffiliateWalletModels(DB))
	oldNew, oldInviter, oldInvitee := common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee
	common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = 0, 0, 0
	payment := operation_setting.GetPaymentSetting()
	oldPayment := *payment
	payment.ComplianceConfirmed = true
	payment.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
	t.Cleanup(func() {
		common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = oldNew, oldInviter, oldInvitee
		*payment = oldPayment
	})
	require.NoError(t, ConfirmAffiliateReleaseReadiness(affiliateReleaseCommand(root)))
	consumption, err := SaveAffiliatePlanDraft(AffiliatePlanDraftCommand{ActorID: root, PlanKey: "consumption", Version: 1, ReleaseKey: "test-release", Rules: DefaultAffiliatePlanRules(AffiliateModeConsumptionWindow)})
	require.NoError(t, err)
	require.NoError(t, PublishAffiliatePlan(consumption.ID, consumption.Revision, root))
	quality, err := SaveAffiliatePlanDraft(AffiliatePlanDraftCommand{ActorID: root, PlanKey: "quality", Version: 1, ReleaseKey: "test-release", Rules: DefaultAffiliatePlanRules(AffiliateModeQualityFirstFunding)})
	require.NoError(t, err)
	require.NoError(t, PublishAffiliatePlan(quality.ID, quality.Revision, root))
	budget := int64(100000)
	require.NoError(t, AssignAffiliatePartner(AffiliatePartnerCommand{ActorID: root, UserID: inviter, MonthlyBudgetFen: &budget, Status: "active", AllowedPlanVersionIDs: []int64{consumption.ID, quality.ID}}))
	require.NoError(t, SelectAffiliatePlan(AffiliatePlanSelectionCommand{ActorID: inviter, PlanVersionID: consumption.ID}))
	user := &User{Username: "new-referred", Password: "strong-test-password", Status: common.UserStatusEnabled, InviterId: inviter}
	require.NoError(t, user.Insert(inviter))
	var attribution AffiliateAttribution
	require.NoError(t, DB.Where("invitee_id = ?", user.Id).First(&attribution).Error)
	assert.Equal(t, consumption.ID, attribution.PlanVersionID)
	assert.Equal(t, user.CreatedAt+AffiliateActivationWindowSeconds, attribution.DeadlineAt)
	assert.True(t, user.AffiliateWalletTracked)
	assert.Zero(t, user.Quota)
	require.NoError(t, SelectAffiliatePlan(AffiliatePlanSelectionCommand{ActorID: inviter, PlanVersionID: quality.ID, ExpectedVersion: 1}))
	second := &User{Username: "oauth-referred", Status: common.UserStatusEnabled, InviterId: inviter}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error { return second.InsertWithTx(tx, inviter) }))
	var secondAttribution AffiliateAttribution
	require.NoError(t, DB.Where("invitee_id = ?", second.Id).First(&secondAttribution).Error)
	assert.Equal(t, quality.ID, secondAttribution.PlanVersionID)
	assert.False(t, second.AffiliateWalletTracked)
	require.NoError(t, DB.First(&attribution, attribution.ID).Error)
	assert.Equal(t, consumption.ID, attribution.PlanVersionID)
}

func TestAffiliateConsumptionActivationAndCumulativeProcessing(t *testing.T) {
	db, owner, partner, now := affiliateFundingFixture(t)
	require.NoError(t, migrateAffiliateConsumptionModels(db))
	user, attribution := affiliateFundingInvitee(t, db, partner, AffiliateModeConsumptionWindow, now)
	wallet := AffiliateTrackedWallet{UserID: user.Id, TrackedSince: now, Version: 1}
	require.NoError(t, db.Create(&wallet).Error)
	require.NoError(t, db.Model(&User{}).Where("id = ?", user.Id).Updates(map[string]any{"affiliate_wallet_tracked": true, "quota": 10000000}).Error)
	funding := AffiliateFundingEvent{SourceType: "epay", SourceID: "consumption-paid", UserID: user.Id, AttributionID: &attribution.ID, OccurredAt: now, CreditedQuota: 10000000, EvidenceStatus: AffiliateFundingConfirmed, EvidenceCompletedAt: &now, ReadyOrdinal: &now, Currency: "CNY", CashBasisFen: 2000, PriceSnapshot: "1", QuotaPerUnitSnapshot: "500000"}
	require.NoError(t, db.Create(&funding).Error)
	lot := AffiliateFundingLot{UserID: user.Id, SourceType: "epay", SourceID: funding.SourceID, Kind: "paid", FundingEventID: &funding.ID, OriginalQuota: 10000000, AvailableQuota: 10000000, BasisFen: 2000, EvidenceStatus: AffiliateFundingConfirmed, PriceSnapshot: "1", QuotaPerUnitSnapshot: "500000"}
	require.NoError(t, db.Create(&lot).Error)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return tx.Model(&AffiliateAttribution{}).Where("id = ?", attribution.ID).Updates(map[string]any{"claimed_event_id": funding.ID, "consume_starts_at": now, "consume_ends_at": now + AffiliateActivationWindowSeconds}).Error
	}))
	head := AffiliateCommission{AttributionID: attribution.ID, Mode: AffiliateModeConsumptionWindow, ActivationFundingID: &funding.ID, RuleSnapshot: string(mustAffiliateRulesJSON(t, AffiliateModeConsumptionWindow)), PositiveCapFen: 5000, Status: "active", CreatedAt: now}
	require.NoError(t, db.Create(&head).Error)
	reserved, err := ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "consumption-20", TargetQuota: 10000000})
	require.NoError(t, err)
	assert.EqualValues(t, -10000000, reserved.QuotaDelta)
	_, err = FinalizeAffiliateWallet(AffiliateWalletFinalizeCommand{UserID: user.Id, RequestID: "consumption-20", ActualQuota: 10000000})
	require.NoError(t, err)
	require.NoError(t, db.Model(&AffiliateWalletOperation{}).Where("request_id = ?", "consumption-20").Update("finalized_at", now+10).Error)
	processed, err := ProcessAffiliateConsumptionContext(context.Background(), 100)
	require.NoError(t, err)
	assert.Equal(t, 1, processed)
	var saved AffiliateCommission
	require.NoError(t, db.First(&saved, head.ID).Error)
	assert.EqualValues(t, 100, saved.ReleasedRewardFen)
	assert.EqualValues(t, 100, saved.TargetRewardFen)
	var budget AffiliateMonthlyBudget
	require.NoError(t, db.Where("partner_id = ? AND budget_month = ?", partner.ID, AffiliateBudgetMonth(max(now+10, now))).First(&budget).Error)
	assert.EqualValues(t, 100, budget.UsedFen)
	var release AffiliateLedgerEntry
	require.NoError(t, db.Where("entry_type = ? AND consumption_allocation_id IS NOT NULL", "release").First(&release).Error)
	assert.EqualValues(t, 500000, release.TargetQuota)
	var ownerAfter User
	require.NoError(t, db.First(&ownerAfter, owner.Id).Error)
	assert.Equal(t, 500000, ownerAfter.AffQuota)
	assert.Zero(t, ownerAfter.Quota)
	processed, err = ProcessAffiliateConsumptionContext(context.Background(), 100)
	require.NoError(t, err)
	assert.Zero(t, processed)
}

func TestAffiliateConsumptionMultipleOperationsUseOnlyNewValue(t *testing.T) {
	db, owner, partner, now := affiliateFundingFixture(t)
	require.NoError(t, migrateAffiliateConsumptionModels(db))
	user, attribution := affiliateFundingInvitee(t, db, partner, AffiliateModeConsumptionWindow, now)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return createAffiliateTrackedWalletTx(tx, &user)
	}))
	funding := affiliateConfirmedFunding(t, db, user.Id, "multiple-consumption", now, now+1, 2000)
	require.NoError(t, db.Model(&User{}).Where("id = ?", user.Id).Update("quota", 10000000).Error)
	id, err := ClaimAffiliateCommission(funding.ID, now+2)
	require.NoError(t, err)
	for i := range 2 {
		requestID := "consumption-part-" + strconv.Itoa(i)
		_, err := ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: requestID, TargetQuota: 5000000})
		require.NoError(t, err)
		_, err = FinalizeAffiliateWallet(AffiliateWalletFinalizeCommand{UserID: user.Id, RequestID: requestID, ActualQuota: 5000000})
		require.NoError(t, err)
		require.NoError(t, db.Model(&AffiliateWalletOperation{}).Where("request_id = ?", requestID).Update("finalized_at", now+10+int64(i)).Error)
		_, err = ProcessAffiliateConsumptionContext(t.Context(), 100)
		require.NoError(t, err)
		var saved User
		require.NoError(t, db.First(&saved, owner.Id).Error)
		assert.Equal(t, (i+1)*250000, saved.AffQuota)
		assert.Zero(t, saved.Quota)
	}
	var head AffiliateCommission
	require.NoError(t, db.First(&head, id).Error)
	assert.EqualValues(t, 100, head.TargetRewardFen)
	assert.EqualValues(t, 100, head.ReleasedRewardFen)
	_, err = ProcessAffiliateConsumptionContext(t.Context(), 100)
	require.NoError(t, err)
	var saved User
	require.NoError(t, db.First(&saved, owner.Id).Error)
	assert.Equal(t, 500000, saved.AffQuota)
	assert.Equal(t, attribution.ID, head.AttributionID)
}

func TestAffiliateConsumptionFundingRefundUsesCumulativeTarget(t *testing.T) {
	db, owner, partner, now := affiliateFundingFixture(t)
	user, _ := affiliateFundingInvitee(t, db, partner, AffiliateModeConsumptionWindow, now)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return createAffiliateTrackedWalletTx(tx, &user) }))
	funding := affiliateConfirmedFunding(t, db, user.Id, "consumption-refund", now, now+1, 20000)
	require.NoError(t, db.Model(&User{}).Where("id = ?", user.Id).Update("quota", 10000000).Error)
	id, err := ClaimAffiliateCommission(funding.ID, now+2)
	require.NoError(t, err)
	for i := range 2 {
		key := "consumption-refund-part-" + strconv.Itoa(i)
		_, err := ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: key, TargetQuota: 1000000})
		require.NoError(t, err)
		_, err = FinalizeAffiliateWallet(AffiliateWalletFinalizeCommand{UserID: user.Id, RequestID: key, ActualQuota: 1000000})
		require.NoError(t, err)
		require.NoError(t, db.Model(&AffiliateWalletOperation{}).Where("request_id = ?", key).Update("finalized_at", now+10+int64(i)).Error)
		_, err = ProcessAffiliateConsumptionContext(t.Context(), 100)
		require.NoError(t, err)
	}
	for i, cumulativeRefund := range []int64{18000, 19000, 20000} {
		command := AffiliateRefundCommand{FundingEventID: funding.ID, ActorID: owner.Id, BusinessKey: "consumption-refund-" + strconv.Itoa(i), ExpectedVersion: int64(i), RefundedFen: cumulativeRefund, Reason: "confirmed funding refund"}
		require.NoError(t, AdjustAffiliateFunding(command))
		require.NoError(t, AdjustAffiliateFunding(command))
		var head AffiliateCommission
		require.NoError(t, db.First(&head, id).Error)
		want := []int64{200, 100, 0}[i]
		assert.Equal(t, want, head.TargetRewardFen)
		var saved User
		require.NoError(t, db.First(&saved, owner.Id).Error)
		assert.EqualValues(t, want*5000, saved.AffQuota)
		assert.Zero(t, saved.Quota)
		var budget AffiliateMonthlyBudget
		require.NoError(t, db.Where("partner_id = ? AND budget_month = ?", partner.ID, AffiliateBudgetMonth(now+10)).First(&budget).Error)
		assert.Equal(t, want, budget.UsedFen)
	}
}

func mustAffiliateRulesJSON(t *testing.T, mode AffiliateMode) []byte {
	t.Helper()
	encoded, err := common.Marshal(DefaultAffiliatePlanRules(mode))
	require.NoError(t, err)
	return encoded
}

func TestAffiliateWalletReserveInsufficientAndCreditConflict(t *testing.T) {
	user := setupAffiliateWalletTest(t)
	creditAffiliateWalletTest(t, user.Id, "same-credit", "gift", 10)

	_, err := ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "too-large", TargetQuota: 11})
	require.ErrorIs(t, err, ErrAffiliateWalletInsufficient)

	err = DB.Transaction(func(tx *gorm.DB) error {
		return ApplyAffiliateWalletCreditTx(tx, AffiliateWalletCreditCommand{
			UserID: user.Id, BusinessKey: "same-credit", SourceType: "gift", SourceID: "same-credit",
			Kind: "gift", Quota: 11,
		})
	})
	require.ErrorIs(t, err, ErrAffiliateWalletConflict)

	var saved User
	require.NoError(t, DB.First(&saved, user.Id).Error)
	assert.Equal(t, 10, saved.Quota)
}

func TestAffiliateWalletCreditedFundingIsRecordedWithoutDoubleCredit(t *testing.T) {
	user := setupAffiliateWalletTest(t)
	command := AffiliateWalletCreditCommand{UserID: user.Id, BusinessKey: "topup:1", SourceType: "epay", SourceID: "1", Kind: "paid", Quota: 20}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&User{}).Where("id = ?", user.Id).Update("quota", 20).Error; err != nil {
			return err
		}
		return RecordAffiliateWalletFundingTx(tx, command)
	}))
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error { return RecordAffiliateWalletFundingTx(tx, command) }))
	var saved User
	require.NoError(t, DB.First(&saved, user.Id).Error)
	assert.Equal(t, 20, saved.Quota)
	assert.True(t, saved.AffiliateWalletTracked)
	reserved, err := TryReserveUserQuota(user.Id, 5)
	require.ErrorIs(t, err, ErrAffiliateWalletIdentityRequired)
	assert.False(t, reserved)
	require.NoError(t, DB.First(&saved, user.Id).Error)
	assert.Equal(t, 20, saved.Quota)
}

func TestAffiliateWalletReserveFinalizeAndReplay(t *testing.T) {
	user := setupAffiliateWalletTest(t)
	creditAffiliateWalletTest(t, user.Id, "gift", "gift", 10)
	creditAffiliateWalletTest(t, user.Id, "paid", "paid", 20)
	command := AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "request-one", TargetQuota: 15}
	receipt, err := ReserveAffiliateWallet(command)
	require.NoError(t, err)
	assert.EqualValues(t, -15, receipt.QuotaDelta)
	assert.EqualValues(t, 15, receipt.ReservedQuota)
	replayed, err := ReserveAffiliateWallet(command)
	require.NoError(t, err)
	assert.Zero(t, replayed.QuotaDelta)

	finalCommand := AffiliateWalletFinalizeCommand{UserID: user.Id, RequestID: command.RequestID, ActualQuota: 15}
	final, err := FinalizeAffiliateWallet(finalCommand)
	require.NoError(t, err)
	assert.Zero(t, final.QuotaDelta)
	assert.Equal(t, "finalized", final.Status)
	var lots []AffiliateFundingLot
	require.NoError(t, DB.Where("user_id = ?", user.Id).Order("id").Find(&lots).Error)
	require.Len(t, lots, 2)
	assert.EqualValues(t, 10, lots[0].ConsumedQuota)
	assert.EqualValues(t, 5, lots[1].ConsumedQuota)
	assert.EqualValues(t, 15, lots[1].AvailableQuota)

	final, err = FinalizeAffiliateWallet(finalCommand)
	require.NoError(t, err)
	assert.Zero(t, final.QuotaDelta)
	var saved User
	require.NoError(t, DB.First(&saved, user.Id).Error)
	assert.Equal(t, 15, saved.Quota)
	var count int64
	require.NoError(t, DB.Model(&AffiliateWalletOperation{}).Where("request_id = ?", command.RequestID).Count(&count).Error)
	assert.EqualValues(t, 1, count)
	finalCommand.ActualQuota = 16
	_, err = FinalizeAffiliateWallet(finalCommand)
	require.ErrorIs(t, err, ErrAffiliateWalletConflict)
}

func TestAffiliateWalletRefundRestoresOriginalLots(t *testing.T) {
	user := setupAffiliateWalletTest(t)
	creditAffiliateWalletTest(t, user.Id, "paid", "paid", 20)
	_, err := ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "failed-request", TargetQuota: 12})
	require.NoError(t, err)
	refund := AffiliateWalletRefundCommand{UserID: user.Id, RequestID: "failed-request"}
	receipt, err := RefundAffiliateWallet(refund)
	require.NoError(t, err)
	assert.EqualValues(t, 12, receipt.QuotaDelta)
	receipt, err = RefundAffiliateWallet(refund)
	require.NoError(t, err)
	assert.Zero(t, receipt.QuotaDelta)
	var lot AffiliateFundingLot
	require.NoError(t, DB.First(&lot).Error)
	assert.EqualValues(t, 20, lot.AvailableQuota)
	assert.Zero(t, lot.ReservedQuota)
	assert.Zero(t, lot.ConsumedQuota)
	_, err = FinalizeAffiliateWallet(AffiliateWalletFinalizeCommand{UserID: user.Id, RequestID: "failed-request", ActualQuota: 12})
	require.ErrorIs(t, err, ErrAffiliateWalletConflict)
}

func TestAffiliateWalletOverReservationAndDebt(t *testing.T) {
	user := setupAffiliateWalletTest(t)
	creditAffiliateWalletTest(t, user.Id, "paid", "paid", 20)
	_, err := ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "debt-request", TargetQuota: 10})
	require.NoError(t, err)
	final, err := FinalizeAffiliateWallet(AffiliateWalletFinalizeCommand{UserID: user.Id, RequestID: "debt-request", ActualQuota: 25})
	require.NoError(t, err)
	assert.EqualValues(t, -15, final.QuotaDelta)
	var operation AffiliateWalletOperation
	require.NoError(t, DB.Where("request_id = ?", "debt-request").First(&operation).Error)
	assert.EqualValues(t, 5, operation.DebtQuota)
	creditAffiliateWalletTest(t, user.Id, "repayment", "paid", 10)
	var lot AffiliateFundingLot
	require.NoError(t, DB.Where("source_id = ?", "repayment").First(&lot).Error)
	assert.EqualValues(t, 5, lot.AvailableQuota)
	assert.EqualValues(t, 5, lot.DebtPaidQuota)
	var saved User
	require.NoError(t, DB.First(&saved, user.Id).Error)
	assert.Equal(t, 5, saved.Quota)
}

func TestAffiliateWalletReservationResizeAndDebt(t *testing.T) {
	user := setupAffiliateWalletTest(t)
	creditAffiliateWalletTest(t, user.Id, "paid", "paid", 20)
	reserved, err := ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "resize", TargetQuota: 10})
	require.NoError(t, err)
	resized, err := AdjustAffiliateWalletReservation(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "resize", TargetQuota: 25}, reserved.Version, true)
	require.NoError(t, err)
	assert.EqualValues(t, -15, resized.QuotaDelta)
	_, err = AdjustAffiliateWalletReservation(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "resize", TargetQuota: 18}, reserved.Version, true)
	require.ErrorIs(t, err, ErrAffiliateWalletConflict)
	resized, err = AdjustAffiliateWalletReservation(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "resize", TargetQuota: 18}, resized.Version, true)
	require.NoError(t, err)
	assert.EqualValues(t, 7, resized.QuotaDelta)
	final, err := FinalizeAffiliateWallet(AffiliateWalletFinalizeCommand{UserID: user.Id, RequestID: "resize", ActualQuota: 15})
	require.NoError(t, err)
	assert.EqualValues(t, 3, final.QuotaDelta)
	var saved User
	require.NoError(t, DB.First(&saved, user.Id).Error)
	assert.Equal(t, 5, saved.Quota)
	var wallet AffiliateTrackedWallet
	require.NoError(t, DB.First(&wallet).Error)
	assert.Zero(t, wallet.DebtQuota)
}

func TestAffiliateWalletRefundOffsetsOtherRequestDebt(t *testing.T) {
	user := setupAffiliateWalletTest(t)
	creditAffiliateWalletTest(t, user.Id, "paid", "paid", 20)
	_, err := ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "first", TargetQuota: 10})
	require.NoError(t, err)
	_, err = ReserveAffiliateWallet(AffiliateWalletReserveCommand{UserID: user.Id, RequestID: "second", TargetQuota: 10})
	require.NoError(t, err)
	_, err = FinalizeAffiliateWallet(AffiliateWalletFinalizeCommand{UserID: user.Id, RequestID: "second", ActualQuota: 15})
	require.NoError(t, err)
	_, err = RefundAffiliateWallet(AffiliateWalletRefundCommand{UserID: user.Id, RequestID: "first"})
	require.NoError(t, err)
	var wallet AffiliateTrackedWallet
	require.NoError(t, DB.First(&wallet).Error)
	assert.Zero(t, wallet.DebtQuota)
	var lot AffiliateFundingLot
	require.NoError(t, DB.First(&lot).Error)
	assert.EqualValues(t, 5, lot.AvailableQuota)
	assert.EqualValues(t, 5, lot.DebtPaidQuota)
	assert.EqualValues(t, 10, lot.ConsumedQuota)
}

func TestAffiliateWalletManualAdjustmentMaintainsSources(t *testing.T) {
	user := setupAffiliateWalletTest(t)
	creditAffiliateWalletTest(t, user.Id, "paid", "paid", 20)
	adjustment, err := AdjustUserQuota(user.Id, common.RoleRootUser, "add", 10)
	require.NoError(t, err)
	assert.Equal(t, 30, adjustment.After)
	adjustment, err = AdjustUserQuota(user.Id, common.RoleRootUser, "subtract", 15)
	require.NoError(t, err)
	assert.Equal(t, 15, adjustment.After)
	var lots []AffiliateFundingLot
	require.NoError(t, DB.Where("user_id = ?", user.Id).Find(&lots).Error)
	remaining := int64(0)
	for _, lot := range lots {
		remaining += lot.AvailableQuota
	}
	assert.EqualValues(t, 15, remaining)
}

func TestAffiliateTransferAllocatesReleasedRewardsOnce(t *testing.T) {
	payment := operation_setting.GetPaymentSetting()
	oldPayment := *payment
	payment.ComplianceConfirmed = true
	payment.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
	t.Cleanup(func() { *payment = oldPayment })
	user := setupAffiliateWalletTest(t)
	partner := AffiliatePartner{UserID: user.Id, Status: "active", Version: 1}
	require.NoError(t, DB.Create(&partner).Error)
	const transferUnit int64 = 500000
	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Updates(map[string]any{"aff_quota": 3 * transferUnit, "aff_history": 2 * transferUnit}).Error)

	budgetMonth := "2026-12"
	budget := AffiliateMonthlyBudget{PartnerID: partner.ID, BudgetMonth: budgetMonth, BudgetFen: 3000, UsedFen: 3000, Version: 1}
	require.NoError(t, DB.Create(&budget).Error)
	for i, amount := range []int64{transferUnit, transferUnit} {
		inviteeID := 100 + i
		attribution := AffiliateAttribution{InviteeID: inviteeID, InviterID: user.Id, PartnerID: partner.ID, PlanVersionID: 1}
		require.NoError(t, DB.Create(&attribution).Error)
		funding := AffiliateFundingEvent{SourceType: "epay", SourceID: "transfer-sale-" + strconv.Itoa(i), UserID: inviteeID, AttributionID: &attribution.ID}
		require.NoError(t, DB.Create(&funding).Error)
		commission := AffiliateCommission{AttributionID: attribution.ID, ActivationFundingID: &funding.ID, Status: "released", ReleasedRewardFen: amount}
		require.NoError(t, DB.Create(&commission).Error)
		entry := AffiliateLedgerEntry{BusinessKey: "release:" + strconv.Itoa(i), AttributionID: attribution.ID, FundingEventID: &funding.ID, EntryType: "release", BudgetMonth: budgetMonth, AmountFen: amount, QuotaDelta: amount, TargetQuota: amount, RemainingTransferQuota: amount}
		require.NoError(t, DB.Create(&entry).Error)
	}

	command := AffiliateTransferCommand{UserID: user.Id, Quota: int(transferUnit + transferUnit/2), RequestID: "transfer-request-001"}
	require.NoError(t, TransferAffiliateRewards(command))
	require.NoError(t, TransferAffiliateRewards(command))

	var saved User
	require.NoError(t, DB.First(&saved, user.Id).Error)
	assert.Equal(t, int(transferUnit+transferUnit/2), saved.AffQuota)
	assert.Equal(t, int(2*transferUnit), saved.AffHistoryQuota)
	assert.Equal(t, int(transferUnit+transferUnit/2), saved.Quota)
	var releases []AffiliateLedgerEntry
	require.NoError(t, DB.Where("entry_type = ?", "release").Order("id").Find(&releases).Error)
	require.Len(t, releases, 2)
	assert.EqualValues(t, []int64{0, transferUnit / 2}, []int64{releases[0].RemainingTransferQuota, releases[1].RemainingTransferQuota})
	var commissionLots []AffiliateFundingLot
	require.NoError(t, DB.Where("user_id = ? AND kind = ?", user.Id, "commission").Find(&commissionLots).Error)
	require.Len(t, commissionLots, 2)
	assert.EqualValues(t, transferUnit+transferUnit/2, commissionLots[0].AvailableQuota+commissionLots[1].AvailableQuota)
	var opening AffiliateLedgerEntry
	require.NoError(t, DB.Where("business_key = ?", fmt.Sprintf("affiliate-opening:%d", user.Id)).First(&opening).Error)
	assert.EqualValues(t, transferUnit, opening.TargetQuota)
	assert.EqualValues(t, transferUnit, opening.RemainingTransferQuota)
}
