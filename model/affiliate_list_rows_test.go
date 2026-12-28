package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAffiliateAdminListsExposeUserContact(t *testing.T) {
	db, _, partnerUserID := affiliatePlanFixture(t)
	require.NoError(t, db.Model(&User{}).Where("id = ?", partnerUserID).
		Updates(map[string]any{"username": "token-swallower", "email": "partner@example.com"}).Error)
	require.NoError(t, db.Create(&AffiliatePartner{
		UserID: partnerUserID, Status: "active", AllowedPlanVersionIDs: "[]", MonthlyBudgetFen: 100000,
	}).Error)
	require.NoError(t, db.Create(&AffiliateApplication{
		UserID: partnerUserID, Mode: AffiliateModeQualityFirstFunding, Status: "approved", Version: 2, BudgetFen: 100000,
	}).Error)

	partners, total, err := ListAffiliatePartners(0, 10)
	require.NoError(t, err)
	require.Equal(t, int64(1), total)
	require.Len(t, partners, 1)
	assert.Equal(t, partnerUserID, partners[0].UserID)
	assert.Equal(t, "token-swallower", partners[0].Username)
	assert.Equal(t, "partner@example.com", partners[0].Email)

	applications, total, err := ListAffiliateApplications("", 0, 10)
	require.NoError(t, err)
	require.Equal(t, int64(1), total)
	require.Len(t, applications, 1)
	assert.Equal(t, "token-swallower", applications[0].Username)
	assert.Equal(t, "partner@example.com", applications[0].Email)
}