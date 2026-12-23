package model

import (
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"
)

func ChangeAffiliatePartnerStatus(actorID, userID int, expectedVersion int64, status, reason string) error {
	if userID <= 0 || expectedVersion <= 0 || !slices.Contains([]string{"active", "paused", "stopped", "terminated"}, status) || len(reason) > 1000 || status == "terminated" && strings.TrimSpace(reason) == "" {
		return ErrAffiliateInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := requireAffiliateRoot(tx, actorID); err != nil {
			return err
		}
		var partner AffiliatePartner
		if err := lockForUpdate(tx).Where("user_id = ?", userID).First(&partner).Error; err != nil {
			return err
		}
		if partner.Version != expectedVersion {
			return ErrAffiliateConflict
		}
		if partner.Status == "terminated" {
			return ErrAffiliateImmutable
		}
		now := time.Now().Unix()
		version := partner.Version + 1
		selectionVersion := partner.SelectionVersion + 1
		terminatedAt := partner.TerminatedAt
		if status == "terminated" {
			terminatedAt = &now
		}
		result := tx.Model(&AffiliatePartner{}).Where("id = ? AND version = ? AND selection_version = ?", partner.ID, expectedVersion, partner.SelectionVersion).
			Updates(map[string]any{"status": status, "status_reason": reason, "terminated_at": terminatedAt, "version": version, "selection_version": selectionVersion, "updated_by": actorID, "updated_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAffiliateConflict
		}
		return nil
	})
}
