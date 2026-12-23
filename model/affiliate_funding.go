package model

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	AffiliateFundingWaitingProof = "waiting_proof"
	AffiliateFundingConfirmed    = "confirmed"
	AffiliateFundingUnsupported  = "unsupported"
)

// AffiliateFundingFact describes an already credited wallet source. It never
// credits User.Quota. Attribution is captured once while recording the fact.
type AffiliateFundingFact struct {
	SourceType    string
	SourceID      string
	UserID        int
	OccurredAt    int64
	CreditedQuota int64
	Currency      string
	CashBasisFen  int64
	Snapshot      AffiliateQuotaSnapshot
}

type AffiliateFundingConfirmation struct {
	SourceType  string
	SourceID    string
	BasisFen    int64
	ConfirmedAt int64
	Snapshot    AffiliateQuotaSnapshot
}

type AffiliateSaleProofCommand struct {
	RedemptionID   int64
	ActorID        int
	FaceValueFen   int64
	FaceValueQuota int64
	SourceType     string
	BatchReference string
	ConfirmedAt    int64
	Snapshot       AffiliateQuotaSnapshot
}

// AffiliateSaleProofSnapshot retains the conversion price set when proof is
// imported before the code is redeemed.
type AffiliateSaleProofSnapshot struct {
	RedemptionID int64  `gorm:"primaryKey;autoIncrement:false"`
	Price        string `gorm:"type:varchar(64)"`
	QuotaPerUnit string `gorm:"type:varchar(64)"`
}

func migrateAffiliateFundingModels(db *gorm.DB) error {
	return db.AutoMigrate(&AffiliateSaleProofSnapshot{})
}

func RecordAffiliateFundingTx(tx *gorm.DB, fact AffiliateFundingFact) error {
	if tx == nil || fact.UserID <= 0 || fact.OccurredAt <= 0 || fact.CreditedQuota <= 0 || fact.CreditedQuota > common.MaxWalletQuota || fact.CashBasisFen < 0 || strings.TrimSpace(fact.SourceType) == "" || len(fact.SourceType) > 32 || strings.TrimSpace(fact.SourceID) == "" || len(fact.SourceID) > 128 || len(fact.Currency) > 16 || len(fact.Snapshot.Price) > 64 || len(fact.Snapshot.QuotaPerUnit) > 64 {
		return ErrAffiliateInvalid
	}
	var existing AffiliateFundingEvent
	err := tx.Where("source_type = ? AND source_id = ?", fact.SourceType, fact.SourceID).First(&existing).Error
	if err == nil {
		if existing.UserID != fact.UserID || existing.OccurredAt != fact.OccurredAt || existing.CreditedQuota != fact.CreditedQuota || existing.Currency != fact.Currency || (fact.CashBasisFen != 0 && existing.CashBasisFen != fact.CashBasisFen) || (fact.Snapshot.Price != "" && existing.PriceSnapshot != fact.Snapshot.Price) || (fact.Snapshot.QuotaPerUnit != "" && existing.QuotaPerUnitSnapshot != fact.Snapshot.QuotaPerUnit) {
			return ErrAffiliateImmutable
		}
		return nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	event := AffiliateFundingEvent{SourceType: fact.SourceType, SourceID: fact.SourceID, UserID: fact.UserID, OccurredAt: fact.OccurredAt, CreditedQuota: fact.CreditedQuota, Currency: fact.Currency, CashBasisFen: fact.CashBasisFen, PriceSnapshot: fact.Snapshot.Price, QuotaPerUnitSnapshot: fact.Snapshot.QuotaPerUnit, CreatedAt: common.GetTimestamp(), EvidenceStatus: AffiliateFundingUnsupported}
	if fact.SourceType == "redemption" || (fact.SourceType == PaymentProviderEpay && fact.Currency == "CNY") {
		event.EvidenceStatus = AffiliateFundingWaitingProof
	}
	var attribution AffiliateAttribution
	err = tx.Where("invitee_id = ?", fact.UserID).First(&attribution).Error
	if err == nil {
		event.AttributionID = &attribution.ID
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if err := tx.Create(&event).Error; err != nil {
		return err
	}
	var user User
	if err := tx.Select("id", "affiliate_wallet_tracked").First(&user, fact.UserID).Error; err != nil {
		return err
	}
	if !user.AffiliateWalletTracked {
		return nil
	}
	return RecordAffiliateWalletFundingTx(tx, AffiliateWalletCreditCommand{UserID: fact.UserID, BusinessKey: "funding:" + strconv.FormatInt(event.ID, 10), SourceType: fact.SourceType, SourceID: fact.SourceID, Kind: "paid", Quota: fact.CreditedQuota, FundingEventID: &event.ID, EvidenceStatus: event.EvidenceStatus, PriceSnapshot: event.PriceSnapshot, QuotaPerUnitSnapshot: event.QuotaPerUnitSnapshot})
}

func ConfirmAffiliateFundingTx(tx *gorm.DB, command AffiliateFundingConfirmation) error {
	if command.BasisFen <= 0 || command.ConfirmedAt <= 0 || len(command.Snapshot.Price) > 64 || len(command.Snapshot.QuotaPerUnit) > 64 {
		return ErrAffiliateInvalid
	}
	if _, err := AffiliateRewardQuota(0, command.Snapshot); err != nil {
		return fmt.Errorf("%w: funding conversion snapshot", ErrAffiliateInvalid)
	}
	var event AffiliateFundingEvent
	if err := tx.Where("source_type = ? AND source_id = ?", command.SourceType, command.SourceID).First(&event).Error; err != nil {
		return err
	}
	if (event.SourceType != PaymentProviderEpay && event.SourceType != "redemption") || event.Currency != "CNY" {
		return ErrAffiliateInvalid
	}
	if event.EvidenceCompletedAt != nil {
		basis := event.CashBasisFen
		if event.SourceType == "redemption" {
			basis = event.FaceValueFen
		}
		if event.EvidenceStatus != AffiliateFundingConfirmed || basis != command.BasisFen || event.PriceSnapshot != command.Snapshot.Price || event.QuotaPerUnitSnapshot != command.Snapshot.QuotaPerUnit {
			return ErrAffiliateImmutable
		}
		return nil
	}
	completed := max(command.ConfirmedAt, event.OccurredAt, event.CreatedAt)
	if event.AttributionID != nil {
		if _, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{AttributionID: *event.AttributionID, FundingEventIDs: []int64{event.ID}, BudgetMonths: []string{AffiliateBudgetMonth(completed)}}); err != nil {
			return err
		}
	}
	if err := lockForUpdate(tx).First(&event, event.ID).Error; err != nil {
		return err
	}
	basis := event.CashBasisFen
	if event.SourceType == "redemption" {
		basis = event.FaceValueFen
	}
	if event.EvidenceCompletedAt != nil {
		if event.EvidenceStatus != AffiliateFundingConfirmed || basis != command.BasisFen || event.PriceSnapshot != command.Snapshot.Price || event.QuotaPerUnitSnapshot != command.Snapshot.QuotaPerUnit {
			return ErrAffiliateImmutable
		}
		return nil
	}
	if event.EvidenceStatus != AffiliateFundingWaitingProof {
		return ErrAffiliateInvalid
	}
	updates := map[string]any{"evidence_status": AffiliateFundingConfirmed, "evidence_completed_at": completed, "price_snapshot": command.Snapshot.Price, "quota_per_unit_snapshot": command.Snapshot.QuotaPerUnit}
	if event.SourceType == "redemption" {
		updates["face_value_fen"] = command.BasisFen
	} else {
		updates["cash_basis_fen"] = command.BasisFen
	}
	result := tx.Model(&AffiliateFundingEvent{}).Where("id = ? AND evidence_completed_at IS NULL", event.ID).Updates(updates)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrAffiliateConflict
	}
	if err := AssignAffiliateFundingOrdinalTx(tx, event.ID); err != nil {
		return err
	}
	return tx.Model(&AffiliateFundingLot{}).Where("funding_event_id = ?", event.ID).Updates(map[string]any{"basis_fen": command.BasisFen, "evidence_status": AffiliateFundingConfirmed, "price_snapshot": command.Snapshot.Price, "quota_per_unit_snapshot": command.Snapshot.QuotaPerUnit}).Error
}

func AssignAffiliateFundingOrdinalTx(tx *gorm.DB, eventID int64) error {
	var event AffiliateFundingEvent
	if err := tx.First(&event, eventID).Error; err != nil {
		return err
	}
	if event.AttributionID == nil || event.EvidenceStatus != AffiliateFundingConfirmed || event.EvidenceCompletedAt == nil || event.ReadyOrdinal != nil {
		return nil
	}
	set, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{AttributionID: *event.AttributionID, FundingEventIDs: []int64{event.ID}, BudgetMonths: []string{AffiliateBudgetMonth(*event.EvidenceCompletedAt)}})
	if err != nil {
		return err
	}
	if err := lockForUpdate(tx).First(&event, eventID).Error; err != nil {
		return err
	}
	if event.ReadyOrdinal != nil {
		return nil
	}
	ordinal := set.Attribution.NextReadyOrdinal
	if ordinal < 0 || ordinal == math.MaxInt64 {
		return ErrAffiliateInvalid
	}
	result := tx.Model(&AffiliateAttribution{}).Where("id = ? AND next_ready_ordinal = ?", set.Attribution.ID, ordinal).Update("next_ready_ordinal", ordinal+1)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrAffiliateConflict
	}
	result = tx.Model(&AffiliateFundingEvent{}).Where("id = ? AND ready_ordinal IS NULL", event.ID).Updates(map[string]any{"ready_ordinal": ordinal + 1, "ready_at": *event.EvidenceCompletedAt})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrAffiliateConflict
	}
	return nil
}

func RecordAffiliateRedemptionTx(tx *gorm.DB, redemption *Redemption, userID int, redeemedAt int64) error {
	if redemption == nil || redemption.Id <= 0 {
		return ErrAffiliateInvalid
	}
	snapshot := affiliateCurrentQuotaSnapshot()
	if err := RecordAffiliateFundingTx(tx, AffiliateFundingFact{SourceType: "redemption", SourceID: strconv.Itoa(redemption.Id), UserID: userID, OccurredAt: redeemedAt, CreditedQuota: int64(redemption.Quota), Currency: "CNY", Snapshot: snapshot}); err != nil {
		return err
	}
	return mergeAffiliateRedemptionEvidenceTx(tx, int64(redemption.Id), snapshot)
}

func MergeAffiliateSaleProofTx(tx *gorm.DB, command AffiliateSaleProofCommand) error {
	_, err := MergeAffiliateSaleProofResultTx(tx, command)
	return err
}

func MergeAffiliateSaleProofResultTx(tx *gorm.DB, command AffiliateSaleProofCommand) (bool, error) {
	if tx == nil {
		return false, ErrAffiliateInvalid
	}
	if err := requireAffiliateRoot(tx, command.ActorID); err != nil {
		return false, err
	}
	if command.RedemptionID <= 0 || command.FaceValueFen <= 0 || command.FaceValueQuota <= 0 || command.FaceValueQuota > common.MaxWalletQuota || command.ConfirmedAt <= 0 || command.SourceType != "paid" || len(command.BatchReference) > 191 {
		return false, ErrAffiliateInvalid
	}
	if _, err := AffiliateRewardQuota(0, command.Snapshot); err != nil {
		return false, ErrAffiliateInvalid
	}
	var code Redemption
	if err := lockForUpdate(tx).Unscoped().First(&code, command.RedemptionID).Error; err != nil {
		return false, err
	}
	var funding AffiliateFundingEvent
	lookup := tx.Where("source_type = ? AND source_id = ?", "redemption", strconv.FormatInt(command.RedemptionID, 10)).First(&funding).Error
	if errors.Is(lookup, gorm.ErrRecordNotFound) {
		if code.DeletedAt.Valid || code.Status != common.RedemptionCodeStatusEnabled && code.Status != common.RedemptionCodeStatusUsed || code.ExpiredTime != 0 && code.ExpiredTime < command.ConfirmedAt || int64(code.Quota) != command.FaceValueQuota {
			return false, ErrAffiliateInvalid
		}
	} else if lookup == nil && (funding.CreditedQuota != int64(command.FaceValueQuota) || funding.UserID <= 0) {
		return false, ErrAffiliateInvalid
	}
	if lookup != nil && !errors.Is(lookup, gorm.ErrRecordNotFound) {
		return false, lookup
	}
	if lookup == nil && funding.AttributionID != nil && funding.EvidenceCompletedAt == nil {
		completed := max(command.ConfirmedAt, funding.CreatedAt, funding.OccurredAt)
		if _, err := lockAffiliateAccountingSet(tx, AffiliateAccountingLockCommand{AttributionID: *funding.AttributionID, BudgetMonths: []string{AffiliateBudgetMonth(completed)}, FundingEventIDs: []int64{funding.ID}, RedemptionIDs: []int64{command.RedemptionID}}); err != nil {
			return false, err
		}
	}
	proof := AffiliateSaleProof{RedemptionID: command.RedemptionID, Status: "sold", SourceType: command.SourceType, FaceValueFen: command.FaceValueFen, FaceValueQuota: command.FaceValueQuota, BatchReference: command.BatchReference, ConfirmedBy: &command.ActorID, ConfirmedAt: &command.ConfirmedAt, Version: 1}
	result := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "redemption_id"}}, DoNothing: true}).Create(&proof)
	if result.Error != nil {
		return false, result.Error
	}
	created := result.RowsAffected == 1
	if created {
		if err := tx.Create(&AffiliateSaleProofSnapshot{RedemptionID: command.RedemptionID, Price: command.Snapshot.Price, QuotaPerUnit: command.Snapshot.QuotaPerUnit}).Error; err != nil {
			return false, err
		}
	}
	var saved AffiliateSaleProof
	if err := tx.Where("redemption_id = ?", command.RedemptionID).First(&saved).Error; err != nil {
		return false, err
	}
	if saved.Status != "sold" || saved.SourceType != command.SourceType || saved.FaceValueFen != command.FaceValueFen || saved.FaceValueQuota != command.FaceValueQuota || saved.BatchReference != command.BatchReference {
		return false, ErrAffiliateImmutable
	}
	return created, mergeAffiliateRedemptionEvidenceTx(tx, command.RedemptionID, command.Snapshot)
}

func mergeAffiliateRedemptionEvidenceTx(tx *gorm.DB, redemptionID int64, snapshot AffiliateQuotaSnapshot) error {
	var event AffiliateFundingEvent
	err := tx.Where("source_type = ? AND source_id = ?", "redemption", strconv.FormatInt(redemptionID, 10)).First(&event).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	var proof AffiliateSaleProof
	err = tx.Where("redemption_id = ?", redemptionID).First(&proof).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if proof.Status != "sold" || proof.SourceType != "paid" {
		return nil
	}
	if proof.ConfirmedAt == nil || proof.FaceValueQuota != event.CreditedQuota {
		return ErrAffiliateInvalid
	}
	if event.PriceSnapshot != "" && event.QuotaPerUnitSnapshot != "" {
		snapshot = AffiliateQuotaSnapshot{Price: event.PriceSnapshot, QuotaPerUnit: event.QuotaPerUnitSnapshot}
	} else {
		var terms AffiliateSaleProofSnapshot
		if err := tx.First(&terms, "redemption_id = ?", redemptionID).Error; err != nil {
			return err
		}
		snapshot = AffiliateQuotaSnapshot{Price: terms.Price, QuotaPerUnit: terms.QuotaPerUnit}
	}
	return ConfirmAffiliateFundingTx(tx, AffiliateFundingConfirmation{SourceType: event.SourceType, SourceID: event.SourceID, BasisFen: proof.FaceValueFen, ConfirmedAt: max(*proof.ConfirmedAt, event.OccurredAt), Snapshot: snapshot})
}

func ReconcileAffiliateFunding(limit int) (int, error) {
	return ReconcileAffiliateFundingContext(context.Background(), limit)
}

func ReconcileAffiliateFundingContext(ctx context.Context, limit int) (int, error) {
	var events []AffiliateFundingEvent
	idCast := "CAST(redemption_id AS CHAR)"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		idCast = "CAST(redemption_id AS TEXT)"
	}
	proofIDs := DB.WithContext(ctx).Model(&AffiliateSaleProof{}).Select(idCast).Where("status = ? AND source_type = ?", "sold", "paid")
	if err := DB.WithContext(ctx).Where("source_type = ? AND evidence_status = ? AND source_id IN (?)", "redemption", AffiliateFundingWaitingProof, proofIDs).Order("id").Limit(affiliateProcessLimit(limit)).Find(&events).Error; err != nil {
		return 0, err
	}
	processed := 0
	for _, event := range events {
		if err := ctx.Err(); err != nil {
			return processed, err
		}
		id, err := strconv.ParseInt(event.SourceID, 10, 64)
		if err != nil {
			return processed, ErrAffiliateInvalid
		}
		if err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			return mergeAffiliateRedemptionEvidenceTx(tx, id, AffiliateQuotaSnapshot{Price: event.PriceSnapshot, QuotaPerUnit: event.QuotaPerUnitSnapshot})
		}); err != nil {
			return processed, err
		}
		processed++
	}
	return processed, nil
}

func affiliateCurrentQuotaSnapshot() AffiliateQuotaSnapshot {
	return AffiliateQuotaSnapshot{Price: strconv.FormatFloat(operation_setting.Price, 'f', -1, 64), QuotaPerUnit: strconv.FormatFloat(common.QuotaPerUnit, 'f', -1, 64)}
}

func confirmAffiliateManualTopUpTx(tx *gorm.DB, topUp *TopUp) error {
	if topUp.PaymentProvider != PaymentProviderEpay {
		return nil
	}
	var event AffiliateFundingEvent
	err := tx.Where("source_type = ? AND source_id = ?", PaymentProviderEpay, topUp.TradeNo).First(&event).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if event.EvidenceCompletedAt != nil || event.CashBasisFen <= 0 {
		return nil
	}
	return ConfirmAffiliateFundingTx(tx, AffiliateFundingConfirmation{SourceType: event.SourceType, SourceID: event.SourceID, BasisFen: event.CashBasisFen, ConfirmedAt: common.GetTimestamp(), Snapshot: AffiliateQuotaSnapshot{Price: event.PriceSnapshot, QuotaPerUnit: event.QuotaPerUnitSnapshot}})
}

func recordAffiliateTopUpTx(tx *gorm.DB, topUp *TopUp, quota int, received bool) error {
	currency, sourceType := "", topUp.PaymentProvider
	if sourceType == "" {
		sourceType = "unknown"
	}
	if len(sourceType) > 32 {
		sourceType = "provider"
	}
	sourceID := topUp.TradeNo
	if len(sourceID) > 128 {
		sourceID = "topup-id:" + strconv.Itoa(topUp.Id)
	}
	basisFen := int64(0)
	if topUp.PaymentProvider == PaymentProviderEpay {
		currency = "CNY"
		if !math.IsNaN(topUp.Money) && !math.IsInf(topUp.Money, 0) && topUp.Money > 0 {
			fen := decimal.NewFromFloat(topUp.Money).Mul(decimal.NewFromInt(100)).Round(0)
			if !fen.GreaterThan(decimal.NewFromInt(math.MaxInt64)) {
				basisFen = fen.IntPart()
			}
		}
	}
	if err := RecordAffiliateFundingTx(tx, AffiliateFundingFact{SourceType: sourceType, SourceID: sourceID, UserID: topUp.UserId, OccurredAt: topUp.CompleteTime, CreditedQuota: int64(quota), Currency: currency, CashBasisFen: basisFen, Snapshot: affiliateCurrentQuotaSnapshot()}); err != nil {
		return err
	}
	if !received || currency != "CNY" || basisFen <= 0 {
		return nil
	}
	err := ConfirmAffiliateFundingTx(tx, AffiliateFundingConfirmation{SourceType: sourceType, SourceID: sourceID, BasisFen: basisFen, ConfirmedAt: topUp.CompleteTime, Snapshot: affiliateCurrentQuotaSnapshot()})
	if errors.Is(err, ErrAffiliateInvalid) {
		return nil
	}
	return err
}
