package model

import (
	"errors"
	"strconv"

	"gorm.io/gorm"
)

func ReconcileAffiliateLedger() (AffiliateReconciliationResult, error) {
	result := AffiliateReconciliationResult{
		Rows: []AffiliateReadOnlyReconciliation{}, Wallets: []AffiliateWalletReconciliation{}, Budgets: []AffiliateBudgetReconciliation{},
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		partnerUsers := tx.Model(&AffiliatePartner{}).Select("user_id")
		var users []User
		if err := tx.Where("aff_quota <> 0 OR aff_history <> 0 OR id IN (?)", partnerUsers).Select("id", "aff_quota").Order("id").Find(&users).Error; err != nil {
			return err
		}
		for _, user := range users {
			row := AffiliateReadOnlyReconciliation{UserID: user.Id, AvailableQuota: int64(user.AffQuota)}
			var opening AffiliateLedgerEntry
			err := tx.Where("business_key = ?", "affiliate-opening:"+strconv.Itoa(user.Id)).First(&opening).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			attributions := tx.Model(&AffiliateAttribution{}).Select("id").Where("inviter_id = ?", user.Id)
			var entries []AffiliateLedgerEntry
			if err := tx.Where("attribution_id IN (?) OR business_key = ? OR source_ledger_entry_id = ?", attributions, "affiliate-opening:"+strconv.Itoa(user.Id), opening.ID).Find(&entries).Error; err != nil {
				return err
			}
			for _, entry := range entries {
				switch entry.EntryType {
				case "opening":
					row.OpeningQuota += entry.QuotaDelta
					row.RemainingSourceQuota += entry.RemainingTransferQuota
				case "release":
					row.ReleasedQuota += entry.QuotaDelta
					row.RemainingSourceQuota += entry.RemainingTransferQuota
				case "transfer":
					row.TransferredQuota -= entry.QuotaDelta
				case "refund":
					row.RecoveredQuota -= entry.QuotaDelta
				}
			}
			if errors.Is(err, gorm.ErrRecordNotFound) {
				row.OpeningQuota = row.AvailableQuota - row.ReleasedQuota + row.TransferredQuota + row.RecoveredQuota
				row.RemainingSourceQuota += row.OpeningQuota
			}
			partners := tx.Model(&AffiliatePartner{}).Select("id").Where("user_id = ?", user.Id)
			if err := tx.Model(&AffiliateReceivable{}).Where("partner_id IN (?)", partners).
				Select("COALESCE(SUM(amount_quota - recovered_quota - waived_quota), 0)").Scan(&row.OutstandingReceivableQuota).Error; err != nil {
				return err
			}
			row.ExpectedAffQuota = row.OpeningQuota + row.ReleasedQuota - row.TransferredQuota - row.RecoveredQuota
			row.Difference = row.AvailableQuota - row.ExpectedAffQuota
			row.SourceDifference = row.AvailableQuota - row.RemainingSourceQuota
			result.Rows = append(result.Rows, row)
		}
		var wallets []AffiliateTrackedWallet
		if err := tx.Order("user_id").Find(&wallets).Error; err != nil {
			return err
		}
		for _, wallet := range wallets {
			var user User
			if err := tx.Unscoped().Select("id", "quota").First(&user, wallet.UserID).Error; err != nil {
				return err
			}
			var lots []AffiliateFundingLot
			if err := tx.Where("user_id = ?", wallet.UserID).Find(&lots).Error; err != nil {
				return err
			}
			row := AffiliateWalletReconciliation{UserID: user.Id, Quota: int64(user.Quota), DebtQuota: wallet.DebtQuota}
			for _, lot := range lots {
				row.AvailableQuota += lot.AvailableQuota
				row.ConservationDifference += lot.OriginalQuota - lot.AvailableQuota - lot.ReservedQuota - lot.ConsumedQuota - lot.DebtPaidQuota - lot.RevokedQuota
			}
			row.Difference = row.Quota - row.AvailableQuota + row.DebtQuota
			result.Wallets = append(result.Wallets, row)
		}
		var budgets []AffiliateMonthlyBudget
		if err := tx.Order("partner_id, budget_month").Find(&budgets).Error; err != nil {
			return err
		}
		for _, budget := range budgets {
			attributions := tx.Model(&AffiliateAttribution{}).Select("id").Where("partner_id = ?", budget.PartnerID)
			row := AffiliateBudgetReconciliation{PartnerID: budget.PartnerID, BudgetMonth: budget.BudgetMonth, UsedFen: budget.UsedFen}
			if err := tx.Model(&AffiliateLedgerEntry{}).Where("attribution_id IN (?) AND budget_month = ? AND entry_type IN ?", attributions, budget.BudgetMonth, []string{"award", "refund"}).
				Select("COALESCE(SUM(amount_fen), 0)").Scan(&row.LedgerUsedFen).Error; err != nil {
				return err
			}
			row.Difference = row.UsedFen - row.LedgerUsedFen
			result.Budgets = append(result.Budgets, row)
		}
		return nil
	})
	return result, err
}
