package model

import (
	"errors"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

var (
	ErrAffiliateWalletConflict         = errors.New("affiliate wallet operation conflicted")
	ErrAffiliateWalletInsufficient     = errors.New("affiliate wallet quota insufficient")
	ErrAffiliateWalletUntracked        = errors.New("affiliate wallet is not tracked")
	ErrAffiliateWalletInvariant        = errors.New("affiliate wallet sources do not match balance")
	ErrAffiliateWalletIdentityRequired = errors.New("tracked wallet requires a persistent operation identity")
)

type AffiliateTrackedWallet struct {
	UserID       int   `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	TrackedSince int64 `json:"tracked_since"`
	Version      int64 `json:"version"`
	DebtQuota    int64 `json:"debt_quota"`
}

type AffiliateFundingLot struct {
	ID                   int64  `json:"id" gorm:"primaryKey"`
	UserID               int    `json:"user_id" gorm:"index;uniqueIndex:idx_affiliate_lot_source,priority:1"`
	SourceType           string `json:"source_type" gorm:"type:varchar(32);uniqueIndex:idx_affiliate_lot_source,priority:2"`
	SourceID             string `json:"source_id" gorm:"type:varchar(128);uniqueIndex:idx_affiliate_lot_source,priority:3"`
	Kind                 string `json:"kind" gorm:"type:varchar(32);index"`
	FundingEventID       *int64 `json:"funding_event_id" gorm:"index"`
	OriginalQuota        int64  `json:"original_quota"`
	AvailableQuota       int64  `json:"available_quota"`
	ReservedQuota        int64  `json:"reserved_quota"`
	ConsumedQuota        int64  `json:"consumed_quota"`
	DebtPaidQuota        int64  `json:"debt_paid_quota"`
	RevokedQuota         int64  `json:"revoked_quota"`
	BasisFen             int64  `json:"basis_fen"`
	EvidenceStatus       string `json:"evidence_status" gorm:"type:varchar(32)"`
	PriceSnapshot        string `json:"price_snapshot" gorm:"type:varchar(64)"`
	QuotaPerUnitSnapshot string `json:"quota_per_unit_snapshot" gorm:"type:varchar(64)"`
	CreatedAt            int64  `json:"created_at"`
}

type AffiliateWalletAllocation struct {
	LotID int64 `json:"lot_id"`
	Quota int64 `json:"quota"`
}

type AffiliateWalletOperation struct {
	ID                   int64  `json:"id" gorm:"primaryKey"`
	UserID               int    `json:"user_id" gorm:"uniqueIndex:idx_affiliate_wallet_request,priority:1;index"`
	RequestID            string `json:"request_id" gorm:"type:varchar(128);uniqueIndex:idx_affiliate_wallet_request,priority:2"`
	Status               string `json:"status" gorm:"type:varchar(32);index"`
	ReservedQuota        int64  `json:"reserved_quota"`
	ActualQuota          int64  `json:"actual_quota"`
	DebtQuota            int64  `json:"debt_quota"`
	OutstandingDebtQuota int64  `json:"outstanding_debt_quota"`
	Purpose              string `json:"purpose" gorm:"type:varchar(32)"`
	Version              int64  `json:"version"`
	AllocationsJSON      string `json:"-" gorm:"type:text"`
	CreatedAt            int64  `json:"created_at"`
	FinalizedAt          *int64 `json:"finalized_at" gorm:"index"`
}

type AffiliateWalletCreditCommand struct {
	UserID               int
	BusinessKey          string
	SourceType           string
	SourceID             string
	Kind                 string
	Quota                int64
	FundingEventID       *int64
	BasisFen             int64
	EvidenceStatus       string
	PriceSnapshot        string
	QuotaPerUnitSnapshot string
}

type AffiliateWalletReserveCommand struct {
	UserID      int
	RequestID   string
	TargetQuota int64
}

type AffiliateWalletFinalizeCommand struct {
	UserID      int
	RequestID   string
	ActualQuota int64
}

type AffiliateWalletRefundCommand struct {
	UserID    int
	RequestID string
}

type AffiliateWalletReceipt struct {
	OperationID   int64
	Status        string
	ReservedQuota int64
	ActualQuota   int64
	QuotaDelta    int64
	Version       int64
}

func migrateAffiliateWalletModels(db *gorm.DB) error {
	return db.AutoMigrate(&AffiliateTrackedWallet{}, &AffiliateFundingLot{}, &AffiliateWalletOperation{})
}

func IsAffiliateWalletTracked(userID int) (bool, error) {
	if common.RedisEnabled {
		user, err := GetUserCache(userID)
		if err == nil {
			return user.AffiliateWalletTracked, nil
		}
	}
	var user User
	err := DB.Select("id", "affiliate_wallet_tracked").First(&user, userID).Error
	return user.AffiliateWalletTracked, err
}

func createAffiliateTrackedWalletTx(tx *gorm.DB, user *User) error {
	if user == nil || user.Id <= 0 {
		return errors.New("invalid tracked wallet user")
	}
	wallet := AffiliateTrackedWallet{UserID: user.Id, TrackedSince: common.GetTimestamp(), Version: 1}
	if user.Quota < 0 {
		wallet.DebtQuota = -int64(user.Quota)
	}
	if err := tx.Create(&wallet).Error; err != nil {
		return err
	}
	if err := tx.Model(&User{}).Where("id = ?", user.Id).Update("affiliate_wallet_tracked", true).Error; err != nil {
		return err
	}
	user.AffiliateWalletTracked = true
	if user.Quota > 0 {
		lot := AffiliateFundingLot{
			UserID: user.Id, SourceType: "opening", SourceID: "opening", Kind: "opening",
			OriginalQuota: int64(user.Quota), AvailableQuota: int64(user.Quota),
		}
		if err := tx.Create(&lot).Error; err != nil {
			return err
		}
	}
	return nil
}

func ApplyAffiliateWalletCreditTx(tx *gorm.DB, command AffiliateWalletCreditCommand) error {
	return applyAffiliateWalletCreditTx(tx, command, false)
}

func RecordAffiliateWalletFundingTx(tx *gorm.DB, command AffiliateWalletCreditCommand) error {
	return applyAffiliateWalletCreditTx(tx, command, true)
}

func ApplyAffiliateWalletAdjustmentTx(tx *gorm.DB, userID int, adjustmentID string, delta int64) error {
	if userID <= 0 || adjustmentID == "" || delta == 0 {
		return errors.New("invalid affiliate wallet adjustment")
	}
	var wallet AffiliateTrackedWallet
	if err := lockForUpdate(tx).First(&wallet, "user_id = ?", userID).Error; err != nil {
		return err
	}
	requestID := "adjust:" + adjustmentID
	var prior AffiliateWalletOperation
	err := tx.Where("user_id = ? AND request_id = ?", userID, requestID).First(&prior).Error
	if err == nil {
		if prior.ActualQuota != delta || prior.Status != "adjusted" {
			return ErrAffiliateWalletConflict
		}
		return nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	var user User
	if err := lockForUpdate(tx).Select("id", "quota").First(&user, userID).Error; err != nil {
		return err
	}
	lot := AffiliateFundingLot{UserID: userID, SourceType: "manual", SourceID: adjustmentID, Kind: "manual"}
	if delta > 0 {
		amount := delta
		debtPaid := min(wallet.DebtQuota, amount)
		if err := repayAffiliateWalletDebtTx(tx, userID, debtPaid, 0); err != nil {
			return err
		}
		lot.OriginalQuota, lot.AvailableQuota, lot.DebtPaidQuota = amount, amount-debtPaid, debtPaid
	} else {
		amount := -delta
		allocations, missing, err := reserveAffiliateFundingLotsTx(tx, userID, amount)
		if err != nil {
			return err
		}
		if missing > 0 {
			lot.OriginalQuota, lot.RevokedQuota, lot.Kind = missing, missing, "manual_debt"
			wallet.DebtQuota += missing
		}
		for _, allocation := range allocations {
			result := tx.Model(&AffiliateFundingLot{}).Where("id = ? AND reserved_quota >= ?", allocation.LotID, allocation.Quota).
				Updates(map[string]any{"reserved_quota": gorm.Expr("reserved_quota - ?", allocation.Quota), "consumed_quota": gorm.Expr("consumed_quota + ?", allocation.Quota)})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrAffiliateWalletConflict
			}
		}
	}
	if lot.OriginalQuota > 0 {
		if err := tx.Create(&lot).Error; err != nil {
			return err
		}
	}
	if err := tx.Model(&User{}).Where("id = ? AND quota = ?", userID, user.Quota).Update("quota", gorm.Expr("quota + ?", delta)).Error; err != nil {
		return err
	}
	if err := tx.Model(&AffiliateTrackedWallet{}).Where("user_id = ? AND version = ?", userID, wallet.Version).
		Updates(map[string]any{"version": wallet.Version + 1, "debt_quota": wallet.DebtQuota}).Error; err != nil {
		return err
	}
	return tx.Create(&AffiliateWalletOperation{UserID: userID, RequestID: requestID, Status: "adjusted", ActualQuota: delta, Version: 1}).Error
}

func applyAffiliateWalletCreditTx(tx *gorm.DB, command AffiliateWalletCreditCommand, alreadyCredited bool) error {
	if command.UserID <= 0 || strings.TrimSpace(command.BusinessKey) == "" || len(command.BusinessKey) > 128 ||
		command.SourceType == "" || len(command.SourceType) > 32 || command.SourceID == "" || len(command.SourceID) > 128 ||
		command.Quota <= 0 || command.Quota > common.MaxWalletQuota || command.BasisFen < 0 {
		return errors.New("invalid affiliate wallet credit")
	}
	var user User
	if err := lockForUpdate(tx).Select("id", "quota", "affiliate_wallet_tracked").First(&user, command.UserID).Error; err != nil {
		return err
	}
	if !user.AffiliateWalletTracked {
		return ErrAffiliateWalletUntracked
	}
	var wallet AffiliateTrackedWallet
	if err := lockForUpdate(tx).First(&wallet, "user_id = ?", command.UserID).Error; err != nil {
		return err
	}
	var prior AffiliateWalletOperation
	err := tx.Where("user_id = ? AND request_id = ?", command.UserID, "credit:"+command.BusinessKey).First(&prior).Error
	if err == nil {
		var lot AffiliateFundingLot
		if err := tx.Where("user_id = ? AND source_type = ? AND source_id = ?", command.UserID, command.SourceType, command.SourceID).First(&lot).Error; err != nil {
			return err
		}
		if prior.Status != "credited" || prior.ActualQuota != command.Quota || lot.OriginalQuota != command.Quota ||
			lot.Kind != command.Kind || lot.BasisFen != command.BasisFen {
			return ErrAffiliateWalletConflict
		}
		return nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	debtPaid := min(wallet.DebtQuota, command.Quota)
	if err := repayAffiliateWalletDebtTx(tx, command.UserID, debtPaid, 0); err != nil {
		return err
	}
	lot := AffiliateFundingLot{
		UserID: command.UserID, SourceType: command.SourceType, SourceID: command.SourceID, Kind: command.Kind,
		OriginalQuota: command.Quota, AvailableQuota: command.Quota - debtPaid, DebtPaidQuota: debtPaid,
		FundingEventID: command.FundingEventID, BasisFen: command.BasisFen, EvidenceStatus: command.EvidenceStatus,
		PriceSnapshot: command.PriceSnapshot, QuotaPerUnitSnapshot: command.QuotaPerUnitSnapshot,
	}
	if err := tx.Create(&lot).Error; err != nil {
		return err
	}
	if !alreadyCredited {
		result := tx.Model(&User{}).Where("id = ? AND quota <= ?", command.UserID, common.MaxWalletQuota-command.Quota).
			Update("quota", gorm.Expr("quota + ?", command.Quota))
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrWalletQuotaLimitExceeded
		}
	}
	result := tx.Model(&AffiliateTrackedWallet{}).Where("user_id = ? AND version = ?", command.UserID, wallet.Version).
		Updates(map[string]any{"debt_quota": wallet.DebtQuota - debtPaid, "version": wallet.Version + 1})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrAffiliateWalletConflict
	}
	return tx.Create(&AffiliateWalletOperation{
		UserID: command.UserID, RequestID: "credit:" + command.BusinessKey, Status: "credited", ActualQuota: command.Quota, Version: 1,
	}).Error
}

func ReserveAffiliateWallet(command AffiliateWalletReserveCommand) (AffiliateWalletReceipt, error) {
	var receipt AffiliateWalletReceipt
	err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		receipt, err = reserveAffiliateWalletTx(tx, command, nil, false)
		return err
	})
	return receipt, err
}

func AdjustAffiliateWalletReservation(command AffiliateWalletReserveCommand, expectedVersion int64, allowDebt bool) (AffiliateWalletReceipt, error) {
	var receipt AffiliateWalletReceipt
	err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		receipt, err = reserveAffiliateWalletTx(tx, command, &expectedVersion, allowDebt)
		return err
	})
	return receipt, err
}

func reserveAffiliateWalletTx(tx *gorm.DB, command AffiliateWalletReserveCommand, expectedVersion *int64, allowDebt bool) (AffiliateWalletReceipt, error) {
	if command.UserID <= 0 || command.RequestID == "" || len(command.RequestID) > 128 || strings.HasPrefix(command.RequestID, "credit:") || command.TargetQuota < 0 || command.TargetQuota > common.MaxWalletQuota {
		return AffiliateWalletReceipt{}, errors.New("invalid affiliate wallet reservation")
	}
	var user User
	if err := lockForUpdate(tx).Select("id", "quota", "affiliate_wallet_tracked").First(&user, command.UserID).Error; err != nil {
		return AffiliateWalletReceipt{}, err
	}
	if !user.AffiliateWalletTracked {
		return AffiliateWalletReceipt{}, ErrAffiliateWalletUntracked
	}
	var wallet AffiliateTrackedWallet
	if err := lockForUpdate(tx).First(&wallet, "user_id = ?", command.UserID).Error; err != nil {
		return AffiliateWalletReceipt{}, err
	}
	var operation AffiliateWalletOperation
	err := tx.Where("user_id = ? AND request_id = ?", command.UserID, command.RequestID).First(&operation).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return AffiliateWalletReceipt{}, err
	}
	if operation.ID != 0 && operation.Status != "reserved" {
		return AffiliateWalletReceipt{}, ErrAffiliateWalletConflict
	}
	if expectedVersion != nil && operation.Version != *expectedVersion {
		return AffiliateWalletReceipt{}, ErrAffiliateWalletConflict
	}
	if operation.ID != 0 && (operation.ReservedQuota == command.TargetQuota || expectedVersion == nil && operation.ReservedQuota > command.TargetQuota) {
		return affiliateWalletReceipt(operation, 0), nil
	}
	delta := command.TargetQuota - operation.ReservedQuota
	if delta > 0 && !allowDebt && int64(user.Quota) < delta {
		return AffiliateWalletReceipt{}, ErrAffiliateWalletInsufficient
	}
	allocations := []AffiliateWalletAllocation{}
	if operation.AllocationsJSON != "" {
		if err := common.UnmarshalJsonStr(operation.AllocationsJSON, &allocations); err != nil {
			return AffiliateWalletReceipt{}, err
		}
	}
	debt := wallet.DebtQuota
	if delta >= 0 {
		extra, missing, err := reserveAffiliateFundingLotsTx(tx, command.UserID, delta)
		if err != nil {
			return AffiliateWalletReceipt{}, err
		}
		if missing != 0 && !allowDebt {
			return AffiliateWalletReceipt{}, ErrAffiliateWalletInvariant
		}
		allocations = append(allocations, extra...)
		operation.DebtQuota += missing
		operation.OutstandingDebtQuota += missing
		debt += missing
	} else {
		returned := -delta
		debtCancelled := min(returned, operation.DebtQuota)
		debtRemoved := min(debtCancelled, operation.OutstandingDebtQuota)
		debt -= debtRemoved
		operation.DebtQuota -= debtCancelled
		operation.OutstandingDebtQuota -= debtRemoved
		returned -= debtCancelled
		if repaid := debtCancelled - debtRemoved; repaid > 0 {
			lot := AffiliateFundingLot{UserID: command.UserID, SourceType: "debt_refund", SourceID: fmt.Sprintf("%d-%d", operation.ID, operation.Version), Kind: "compensation", OriginalQuota: repaid, AvailableQuota: repaid}
			if err := tx.Create(&lot).Error; err != nil {
				return AffiliateWalletReceipt{}, err
			}
		}
		for i := len(allocations) - 1; i >= 0 && returned > 0; i-- {
			released := min(returned, allocations[i].Quota)
			debtPaid := min(released, debt)
			debt -= debtPaid
			if err := repayAffiliateWalletDebtTx(tx, command.UserID, debtPaid, operation.ID); err != nil {
				return AffiliateWalletReceipt{}, err
			}
			result := tx.Model(&AffiliateFundingLot{}).Where("id = ? AND user_id = ? AND reserved_quota >= ?", allocations[i].LotID, command.UserID, released).
				Updates(map[string]any{"reserved_quota": gorm.Expr("reserved_quota - ?", released), "available_quota": gorm.Expr("available_quota + ?", released-debtPaid), "debt_paid_quota": gorm.Expr("debt_paid_quota + ?", debtPaid)})
			if result.Error != nil {
				return AffiliateWalletReceipt{}, result.Error
			}
			if result.RowsAffected != 1 {
				return AffiliateWalletReceipt{}, ErrAffiliateWalletInvariant
			}
			allocations[i].Quota -= released
			returned -= released
		}
		if returned != 0 {
			return AffiliateWalletReceipt{}, ErrAffiliateWalletInvariant
		}
	}
	encoded, err := common.Marshal(allocations)
	if err != nil {
		return AffiliateWalletReceipt{}, err
	}
	if _, err := common.WalletQuotaFromDecimalStrict(decimal.NewFromInt(int64(user.Quota)).Sub(decimal.NewFromInt(delta))); err != nil {
		return AffiliateWalletReceipt{}, err
	}
	if delta != 0 {
		result := tx.Model(&User{}).Where("id = ? AND quota = ?", command.UserID, user.Quota).Update("quota", gorm.Expr("quota - ?", delta))
		if result.Error != nil {
			return AffiliateWalletReceipt{}, result.Error
		}
		if result.RowsAffected != 1 {
			return AffiliateWalletReceipt{}, ErrAffiliateWalletConflict
		}
	}
	operation.UserID, operation.RequestID, operation.Status = command.UserID, command.RequestID, "reserved"
	operation.ReservedQuota, operation.AllocationsJSON = command.TargetQuota, string(encoded)
	operation.Version++
	if err := tx.Save(&operation).Error; err != nil {
		return AffiliateWalletReceipt{}, err
	}
	if err := advanceAffiliateWalletVersionTx(tx, wallet, debt); err != nil {
		return AffiliateWalletReceipt{}, err
	}
	return affiliateWalletReceipt(operation, -delta), nil
}

func reserveAffiliateFundingLotsTx(tx *gorm.DB, userID int, amount int64) ([]AffiliateWalletAllocation, int64, error) {
	allocations := make([]AffiliateWalletAllocation, 0)
	remaining := amount
	// Unverified paid lots retain their source identity for later proof matching.
	for _, paid := range []bool{false, true} {
		query := lockForUpdate(tx).Where("user_id = ? AND available_quota > ?", userID, 0)
		if paid {
			query = query.Where("kind = ?", "paid")
		} else {
			query = query.Where("kind <> ?", "paid")
		}
		var lots []AffiliateFundingLot
		if err := query.Order("id").Find(&lots).Error; err != nil {
			return nil, remaining, err
		}
		for _, lot := range lots {
			if remaining == 0 {
				break
			}
			reserved := min(remaining, lot.AvailableQuota)
			result := tx.Model(&AffiliateFundingLot{}).Where("id = ? AND available_quota >= ?", lot.ID, reserved).
				Updates(map[string]any{"available_quota": gorm.Expr("available_quota - ?", reserved), "reserved_quota": gorm.Expr("reserved_quota + ?", reserved)})
			if result.Error != nil {
				return nil, remaining, result.Error
			}
			if result.RowsAffected != 1 {
				return nil, remaining, ErrAffiliateWalletConflict
			}
			allocations = append(allocations, AffiliateWalletAllocation{LotID: lot.ID, Quota: reserved})
			remaining -= reserved
		}
	}
	return allocations, remaining, nil
}

func FinalizeAffiliateWallet(command AffiliateWalletFinalizeCommand) (AffiliateWalletReceipt, error) {
	if command.ActualQuota < 0 || command.ActualQuota > common.MaxWalletQuota {
		return AffiliateWalletReceipt{}, errors.New("invalid affiliate wallet final quota")
	}
	return settleAffiliateWallet(command.UserID, command.RequestID, command.ActualQuota, false)
}

func RefundAffiliateWallet(command AffiliateWalletRefundCommand) (AffiliateWalletReceipt, error) {
	return settleAffiliateWallet(command.UserID, command.RequestID, 0, true)
}

func settleAffiliateWallet(userID int, requestID string, actual int64, refund bool) (AffiliateWalletReceipt, error) {
	var receipt AffiliateWalletReceipt
	err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		receipt, err = settleAffiliateWalletTx(tx, userID, requestID, actual, refund)
		return err
	})
	return receipt, err
}

func settleAffiliateWalletTx(tx *gorm.DB, userID int, requestID string, actual int64, refund bool) (AffiliateWalletReceipt, error) {
	if userID <= 0 || requestID == "" || len(requestID) > 128 || actual < 0 || actual > common.MaxWalletQuota {
		return AffiliateWalletReceipt{}, errors.New("invalid affiliate wallet operation")
	}
	var user User
	if err := lockForUpdate(tx).Select("id", "affiliate_wallet_tracked").First(&user, userID).Error; err != nil {
		return AffiliateWalletReceipt{}, err
	}
	if !user.AffiliateWalletTracked {
		return AffiliateWalletReceipt{}, ErrAffiliateWalletUntracked
	}
	var operation AffiliateWalletOperation
	if err := tx.Where("user_id = ? AND request_id = ?", userID, requestID).First(&operation).Error; err != nil {
		return AffiliateWalletReceipt{}, err
	}
	status := "finalized"
	if refund {
		status = "refunded"
	}
	if operation.Status == status && operation.ActualQuota == actual {
		return affiliateWalletReceipt(operation, 0), nil
	}
	if operation.Status != "reserved" {
		return AffiliateWalletReceipt{}, ErrAffiliateWalletConflict
	}
	originalReserved := operation.ReservedQuota
	if _, err := reserveAffiliateWalletTx(tx, AffiliateWalletReserveCommand{UserID: userID, RequestID: requestID, TargetQuota: actual}, &operation.Version, true); err != nil {
		return AffiliateWalletReceipt{}, err
	}
	if err := tx.First(&operation, operation.ID).Error; err != nil {
		return AffiliateWalletReceipt{}, err
	}
	allocations := []AffiliateWalletAllocation{}
	if err := common.UnmarshalJsonStr(operation.AllocationsJSON, &allocations); err != nil {
		return AffiliateWalletReceipt{}, err
	}
	remaining := actual
	finalAllocations := make([]AffiliateWalletAllocation, 0, len(allocations))
	for _, allocation := range allocations {
		if allocation.Quota == 0 {
			continue
		}
		result := tx.Model(&AffiliateFundingLot{}).Where("id = ? AND user_id = ? AND reserved_quota >= ?", allocation.LotID, userID, allocation.Quota).
			Updates(map[string]any{"reserved_quota": gorm.Expr("reserved_quota - ?", allocation.Quota), "consumed_quota": gorm.Expr("consumed_quota + ?", allocation.Quota)})
		if result.Error != nil {
			return AffiliateWalletReceipt{}, result.Error
		}
		if result.RowsAffected != 1 {
			return AffiliateWalletReceipt{}, ErrAffiliateWalletInvariant
		}
		finalAllocations = append(finalAllocations, allocation)
		remaining -= allocation.Quota
	}
	if remaining != operation.DebtQuota {
		return AffiliateWalletReceipt{}, ErrAffiliateWalletInvariant
	}
	encoded, err := common.Marshal(finalAllocations)
	if err != nil {
		return AffiliateWalletReceipt{}, err
	}
	now := common.GetTimestamp()
	operation.Status, operation.ActualQuota, operation.FinalizedAt = status, actual, &now
	operation.ReservedQuota, operation.AllocationsJSON = originalReserved, string(encoded)
	operation.Version++
	if err := tx.Save(&operation).Error; err != nil {
		return AffiliateWalletReceipt{}, err
	}
	if status == "finalized" {
		if err := recordAffiliateConsumptionAllocationsTx(tx, operation, finalAllocations); err != nil {
			return AffiliateWalletReceipt{}, err
		}
	}
	return affiliateWalletReceipt(operation, originalReserved-actual), nil
}

func repayAffiliateWalletDebtTx(tx *gorm.DB, userID int, amount int64, excludeOperationID int64) error {
	if amount == 0 {
		return nil
	}
	var operations []AffiliateWalletOperation
	if err := lockForUpdate(tx).Where("user_id = ? AND outstanding_debt_quota > ? AND id <> ?", userID, 0, excludeOperationID).Order("id").Find(&operations).Error; err != nil {
		return err
	}
	for _, operation := range operations {
		if amount == 0 {
			break
		}
		paid := min(amount, operation.OutstandingDebtQuota)
		result := tx.Model(&AffiliateWalletOperation{}).Where("id = ? AND outstanding_debt_quota >= ?", operation.ID, paid).
			Update("outstanding_debt_quota", gorm.Expr("outstanding_debt_quota - ?", paid))
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateWalletConflict
		}
		amount -= paid
	}
	return nil
}

func advanceAffiliateWalletVersionTx(tx *gorm.DB, wallet AffiliateTrackedWallet, debt int64) error {
	result := tx.Model(&AffiliateTrackedWallet{}).Where("user_id = ? AND version = ?", wallet.UserID, wallet.Version).
		Updates(map[string]any{"version": wallet.Version + 1, "debt_quota": debt})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return fmt.Errorf("%w: wallet version changed", ErrAffiliateWalletConflict)
	}
	return nil
}

func affiliateWalletReceipt(operation AffiliateWalletOperation, delta int64) AffiliateWalletReceipt {
	return AffiliateWalletReceipt{
		OperationID: operation.ID, Status: operation.Status, ReservedQuota: operation.ReservedQuota,
		ActualQuota: operation.ActualQuota, QuotaDelta: delta, Version: operation.Version,
	}
}
