package controller

import (
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const affiliateRequestBodyLimit = 1 << 20

func decodeAffiliateRequest(c *gin.Context, target any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, affiliateRequestBodyLimit)
	if err := common.DecodeJsonBody(c.Request.Body, target); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return false
	}
	return true
}

func affiliatePage(c *gin.Context) (int, int) {
	page := common.GetPageQuery(c)
	if page.Page < 1 || page.PageSize < 1 || page.PageSize > 100 {
		return 0, 0
	}
	return page.GetStartIdx(), page.GetPageSize()
}

func GetAffiliateSelf(c *gin.Context) {
	result, err := model.GetAffiliateSelfSummary(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, result)
}

func GetAffiliateSelfPlans(c *gin.Context) {
	plans, err := model.ListAffiliateSelfPlans(c.GetInt("id"), common.GetTimestamp())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": plans})
}

// GetAffiliatePublicPlans exposes the currently enabled affiliate plans to the
// public partner landing page. Read-only and free of any account data.
func GetAffiliatePublicPlans(c *gin.Context) {
	plans, err := model.ListAffiliatePlanCards(false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": plans})
}

func SelectAffiliateSelfPlan(c *gin.Context) {
	var request struct {
		PlanVersionID   int64 `json:"plan_version_id"`
		ExpectedVersion int64 `json:"expected_version"`
	}
	if !decodeAffiliateRequest(c, &request) || request.PlanVersionID <= 0 || request.ExpectedVersion < 0 {
		if !c.Writer.Written() {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		}
		return
	}
	if err := model.SelectAffiliatePlan(model.AffiliatePlanSelectionCommand{ActorID: c.GetInt("id"), PlanVersionID: request.PlanVersionID, ExpectedVersion: request.ExpectedVersion}); err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccessT(c, "Plan selected", nil)
}

func GetAffiliateSelfCommissions(c *gin.Context) {
	offset, limit := affiliatePage(c)
	if limit == 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid pagination"))
		return
	}
	items, total, err := model.ListAffiliateSelfCommissions(c.GetInt("id"), offset, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": total})
}

func ListAffiliateAdminPlans(c *gin.Context) {
	plans, err := model.ListAffiliatePlans()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": plans})
}

func SaveAffiliateAdminPlan(c *gin.Context) {
	var request struct {
		ID               int64                    `json:"id"`
		ExpectedRevision int64                    `json:"expected_revision"`
		PlanKey          string                   `json:"plan_key"`
		Version          int64                    `json:"version"`
		Rules            model.AffiliatePlanRules `json:"rules"`
		ReleaseKey       string                   `json:"release_key"`
		StartsAt         int64                    `json:"starts_at"`
		EndsAt           *int64                   `json:"ends_at"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	plan, err := model.SaveAffiliatePlanDraft(model.AffiliatePlanDraftCommand{
		ID: request.ID, ActorID: c.GetInt("id"), ExpectedRevision: request.ExpectedRevision,
		PlanKey: request.PlanKey, Version: request.Version, Rules: request.Rules,
		ReleaseKey: request.ReleaseKey, StartsAt: request.StartsAt, EndsAt: request.EndsAt,
	})
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.plan.save", map[string]any{"plan_id": plan.ID, "plan_key": plan.PlanKey, "version": plan.Version, "mode": plan.Mode, "revision": plan.Revision})
	common.ApiSuccess(c, plan)
}

func ConfirmAffiliateAdminRelease(c *gin.Context) {
	var request struct {
		MatrixVersion   string                         `json:"matrix_version"`
		EvidenceSummary string                         `json:"evidence_summary"`
		Quality         model.AffiliateReleaseEvidence `json:"quality"`
		Volume          model.AffiliateReleaseEvidence `json:"volume"`
		Consumption     model.AffiliateReleaseEvidence `json:"consumption"`
		Database        model.AffiliateReleaseEvidence `json:"database"`
		Browser         model.AffiliateReleaseEvidence `json:"browser"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	releaseKey := c.Param("releaseKey")
	if err := model.ConfirmAffiliateReleaseReadiness(model.AffiliateReleaseConfirmationCommand{
		ActorID: c.GetInt("id"), ReleaseKey: releaseKey, MatrixVersion: request.MatrixVersion,
		EvidenceSummary: request.EvidenceSummary, Quality: request.Quality, Volume: request.Volume,
		Consumption: request.Consumption, Database: request.Database, Browser: request.Browser,
	}); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.release.confirm", map[string]any{"release_key": releaseKey, "matrix_version": request.MatrixVersion})
	common.ApiSuccess(c, nil)
}

func PublishAffiliateAdminPlan(c *gin.Context) {
	planID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || planID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		ExpectedRevision int64 `json:"expected_revision"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	if err := model.PublishAffiliatePlan(planID, request.ExpectedRevision, c.GetInt("id")); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.plan.publish", map[string]any{"plan_id": planID, "revision": request.ExpectedRevision})
	common.ApiSuccess(c, nil)
}

func SetAffiliateAdminPlanSelectionOpen(c *gin.Context) {
	planID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || planID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		ExpectedRevision int64 `json:"expected_revision"`
		Open             bool  `json:"open"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	if err := model.SetAffiliatePlanSelectionOpen(planID, request.ExpectedRevision, c.GetInt("id"), request.Open); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.plan.selection", map[string]any{"plan_id": planID, "open": request.Open, "revision": request.ExpectedRevision})
	common.ApiSuccess(c, nil)
}

func ListAffiliateAdminPartners(c *gin.Context) {
	offset, limit := affiliatePage(c)
	if limit == 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid pagination"))
		return
	}
	items, total, err := model.ListAffiliatePartners(offset, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": total})
}

func SaveAffiliateAdminPartner(c *gin.Context) {
	var request struct {
		UserID                int     `json:"user_id"`
		ExpectedVersion       int64   `json:"expected_version"`
		AllowedPlanVersionIDs []int64 `json:"allowed_plan_version_ids"`
		MonthlyBudgetFen      *int64  `json:"monthly_budget_fen"`
		Status                string  `json:"status"`
		StartsAt              int64   `json:"starts_at"`
		EndsAt                *int64  `json:"ends_at"`
		Reason                string  `json:"reason"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	command := model.AffiliatePartnerCommand{
		ActorID: c.GetInt("id"), UserID: request.UserID, ExpectedVersion: request.ExpectedVersion,
		AllowedPlanVersionIDs: request.AllowedPlanVersionIDs, MonthlyBudgetFen: request.MonthlyBudgetFen,
		Status: request.Status, StartsAt: request.StartsAt, EndsAt: request.EndsAt, Reason: request.Reason,
	}
	if err := model.AssignAffiliatePartner(command); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.partner.save", map[string]any{"target_user_id": request.UserID, "status": request.Status, "plan_count": len(request.AllowedPlanVersionIDs), "monthly_budget_fen": request.MonthlyBudgetFen, "reason": request.Reason})
	common.ApiSuccess(c, nil)
}

func AdjustAffiliateAdminFunding(c *gin.Context) {
	fundingID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || fundingID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		ExpectedVersion int64  `json:"expected_version"`
		BusinessKey     string `json:"business_key"`
		RefundedFen     int64  `json:"refunded_fen"`
		RevokedFaceFen  int64  `json:"revoked_face_value_fen"`
		Reason          string `json:"reason"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	if err := model.AdjustAffiliateFunding(model.AffiliateRefundCommand{
		FundingEventID: fundingID, ActorID: c.GetInt("id"), BusinessKey: request.BusinessKey,
		ExpectedVersion: request.ExpectedVersion, RefundedFen: request.RefundedFen,
		RevokedFaceFen: request.RevokedFaceFen, Reason: request.Reason,
	}); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.funding.adjust", map[string]any{"funding_event_id": fundingID, "refunded_fen": request.RefundedFen, "revoked_face_value_fen": request.RevokedFaceFen, "reason": request.Reason})
	common.ApiSuccess(c, nil)
}

func ResolveAffiliateAdminReceivable(c *gin.Context) {
	receivableID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || receivableID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		ExpectedVersion int64  `json:"expected_version"`
		BusinessKey     string `json:"business_key"`
		Resolution      string `json:"resolution"`
		Quota           int64  `json:"quota"`
		Reason          string `json:"reason"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	if err := model.ResolveAffiliateReceivable(model.AffiliateReceivableCommand{
		ReceivableID: receivableID, ActorID: c.GetInt("id"), BusinessKey: request.BusinessKey,
		ExpectedVersion: request.ExpectedVersion, Resolution: request.Resolution,
		Quota: request.Quota, Reason: request.Reason,
	}); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.receivable.resolve", map[string]any{"receivable_id": receivableID, "resolution": request.Resolution, "quota": request.Quota, "reason": request.Reason})
	common.ApiSuccess(c, nil)
}

func ListAffiliateAdminCommissions(c *gin.Context) {
	offset, limit := affiliatePage(c)
	if limit == 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid pagination"))
		return
	}
	partnerID := int64(0)
	if value := c.Query("partner_id"); value != "" {
		parsed, err := strconv.ParseInt(value, 10, 64)
		if err != nil || parsed <= 0 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid partner ID"))
			return
		}
		partnerID = parsed
	}
	status := c.Query("status")
	if !validAffiliateCommissionStatus(status) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid commission status"))
		return
	}
	items, total, err := model.ListAffiliateCommissions(offset, limit, partnerID, status)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": total})
}

func validAffiliateCommissionStatus(status string) bool {
	return status == "" || slices.Contains([]string{"pending", "active", "released", "receivable", "blocked", "compliance_hold", "reclaimed", "closed"}, status)
}

func PreviewAffiliateSaleProofs(c *gin.Context) {
	var request affiliateSaleProofRequest
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	preview, err := previewAffiliateSaleProofRequest(request)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, preview)
}

func ConfirmAffiliateSaleProofs(c *gin.Context) {
	var request affiliateSaleProofRequest
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	preview, err := previewAffiliateSaleProofRequest(request)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	currentSnapshot := preview.Snapshot
	if request.Snapshot == nil || request.Snapshot.Price != currentSnapshot.Price || request.Snapshot.QuotaPerUnit != currentSnapshot.QuotaPerUnit {
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("Pricing changed after preview. Run preview again."))
		return
	}
	snapshot := *request.Snapshot
	result := affiliateSaleProofResult{Items: make([]affiliateSaleProofItemResult, 0, len(request.Items)), Snapshot: snapshot}
	if err := model.DB.Transaction(func(tx *gorm.DB) error {
		for _, item := range request.Items {
			code, err := findAffiliateRedemption(tx, item)
			if err != nil {
				result.Items = append(result.Items, affiliateSaleProofItemResult{Status: "unknown", Reason: "Unknown code"})
				result.Rejected++
				continue
			}
			if int64(code.Quota) != item.FaceValueQuota {
				result.Items = append(result.Items, affiliateSaleProofItemResult{RedemptionID: code.Id, Status: "conflict", Reason: "Code face value changed"})
				result.Rejected++
				continue
			}
			command := model.AffiliateSaleProofCommand{RedemptionID: int64(code.Id), ActorID: c.GetInt("id"), FaceValueFen: item.FaceValueFen, FaceValueQuota: item.FaceValueQuota, SourceType: "paid", BatchReference: item.BatchReference, ConfirmedAt: common.GetTimestamp(), Snapshot: snapshot}
			created, err := model.MergeAffiliateSaleProofResultTx(tx, command)
			if err != nil {
				return err
			}
			status := "existing"
			if created {
				status = "matched"
				result.Created++
			} else {
				result.Existing++
			}
			result.Items = append(result.Items, affiliateSaleProofItemResult{RedemptionID: code.Id, Status: status, FaceValueFen: item.FaceValueFen, FaceValueQuota: item.FaceValueQuota})
		}
		return nil
	}); err != nil {
		common.ApiError(c, err)
		return
	}
	if len(request.Items) > 0 {
		recordManageAudit(c, "affiliate.sale_proofs.confirm", map[string]any{"created": result.Created, "existing": result.Existing, "rejected": result.Rejected, "batch_reference": request.Items[0].BatchReference})
	}
	common.ApiSuccess(c, result)
}

type affiliateSaleProofRequest struct {
	Items    []affiliateSaleProofItem      `json:"items"`
	Snapshot *model.AffiliateQuotaSnapshot `json:"snapshot"`
}

type affiliateSaleProofItem struct {
	RedemptionID   int64  `json:"redemption_id"`
	Code           string `json:"code"`
	FaceValueFen   int64  `json:"face_value_fen"`
	FaceValueQuota int64  `json:"face_value_quota"`
	BatchReference string `json:"batch_reference"`
}

type affiliateSaleProofItemResult struct {
	RedemptionID   int    `json:"redemption_id"`
	Status         string `json:"status"`
	Reason         string `json:"reason,omitempty"`
	FaceValueFen   int64  `json:"face_value_fen"`
	FaceValueQuota int64  `json:"face_value_quota"`
}

type affiliateSaleProofResult struct {
	Items    []affiliateSaleProofItemResult `json:"items"`
	Created  int                            `json:"created"`
	Existing int                            `json:"existing"`
	Rejected int                            `json:"rejected"`
	Snapshot model.AffiliateQuotaSnapshot   `json:"snapshot"`
}

func validateAffiliateSaleProofRequest(request affiliateSaleProofRequest) error {
	if len(request.Items) == 0 || len(request.Items) > 500 {
		return common.NewMessage("Enter between 1 and 500 codes or IDs")
	}
	seen := make(map[string]struct{}, len(request.Items))
	for _, item := range request.Items {
		if (item.RedemptionID > 0) == (strings.TrimSpace(item.Code) != "") || item.RedemptionID < 0 || utf8.RuneCountInString(item.Code) > 512 || item.FaceValueFen <= 0 || item.FaceValueQuota <= 0 || item.FaceValueQuota > common.MaxWalletQuota || strings.TrimSpace(item.BatchReference) == "" || len(item.BatchReference) > 191 {
			return common.NewMessage("Invalid sale proof item")
		}
		identity := "id:" + strconv.FormatInt(item.RedemptionID, 10)
		if item.RedemptionID == 0 {
			identity = "code:" + item.Code
		}
		if _, exists := seen[identity]; exists {
			return common.NewMessage("Remove duplicate codes or IDs before preview")
		}
		seen[identity] = struct{}{}
	}
	return nil
}

func previewAffiliateSaleProofRequest(request affiliateSaleProofRequest) (affiliateSaleProofResult, error) {
	if err := validateAffiliateSaleProofRequest(request); err != nil {
		return affiliateSaleProofResult{}, err
	}
	result := affiliateSaleProofResult{Items: make([]affiliateSaleProofItemResult, 0, len(request.Items)), Snapshot: model.AffiliateQuotaSnapshot{Price: strconv.FormatFloat(operation_setting.Price, 'f', -1, 64), QuotaPerUnit: strconv.FormatFloat(common.QuotaPerUnit, 'f', -1, 64)}}
	for _, item := range request.Items {
		code, err := findAffiliateRedemption(model.DB, item)
		if err != nil {
			result.Items = append(result.Items, affiliateSaleProofItemResult{RedemptionID: int(item.RedemptionID), Status: "unknown", Reason: "Unknown code"})
			result.Rejected++
			continue
		}
		row := affiliateSaleProofItemResult{RedemptionID: code.Id, FaceValueFen: item.FaceValueFen, FaceValueQuota: item.FaceValueQuota}
		if int64(code.Quota) != item.FaceValueQuota {
			row.Status, row.Reason = "conflict", "Code face value changed"
			result.Rejected++
		} else {
			var proof model.AffiliateSaleProof
			err := model.DB.Where("redemption_id = ?", code.Id).First(&proof).Error
			if err == nil {
				if proof.FaceValueFen == item.FaceValueFen && proof.FaceValueQuota == item.FaceValueQuota && proof.BatchReference == item.BatchReference && proof.Status == "sold" {
					row.Status = "existing"
					result.Existing++
				} else {
					row.Status, row.Reason = "conflict", "Sale proof already exists with different details"
					result.Rejected++
				}
			} else if !errors.Is(err, gorm.ErrRecordNotFound) {
				return affiliateSaleProofResult{}, err
			} else if code.Status == common.RedemptionCodeStatusUsed {
				row.Status = "redeemed"
				result.Created++
			} else if code.Status == common.RedemptionCodeStatusEnabled {
				row.Status = "matched"
				result.Created++
			} else {
				row.Status, row.Reason = "rejected", "Redemption code is not available"
				result.Rejected++
			}
		}
		result.Items = append(result.Items, row)
	}
	return result, nil
}

func findAffiliateRedemption(db *gorm.DB, item affiliateSaleProofItem) (*model.Redemption, error) {
	var code model.Redemption
	query := db.Unscoped()
	if item.RedemptionID > 0 {
		return &code, query.First(&code, item.RedemptionID).Error
	}
	return &code, query.Where("key = ?", item.Code).First(&code).Error
}

func GetAffiliateAdminReconciliation(c *gin.Context) {
	result, err := model.ReconcileAffiliateLedger()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, result)
}

func ProcessAffiliateAdminCommissions(c *gin.Context) {
	result, err := service.ProcessAffiliateCommissionPass(c.Request.Context())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	cacheSynced, err := model.ProcessPendingAffiliateWalletCredits(100)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	auditParams := make(map[string]any, len(result)+1)
	for key, value := range result {
		auditParams[key] = value
	}
	auditParams["wallet_cache_receipts_synced"] = cacheSynced
	recordManageAudit(c, "affiliate.process", auditParams)
	common.ApiSuccess(c, auditParams)
}

func affiliateModeFromString(value string) (model.AffiliateMode, bool) {
	switch model.AffiliateMode(value) {
	case model.AffiliateModeQualityFirstFunding, model.AffiliateModeVolumeFirstFunding, model.AffiliateModeConsumptionWindow:
		return model.AffiliateMode(value), true
	default:
		return "", false
	}
}

func ApplyAffiliateSelfPlan(c *gin.Context) {
	var request struct {
		Mode string `json:"mode"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	mode, ok := affiliateModeFromString(request.Mode)
	if !ok {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid plan"))
		return
	}
	application, err := model.SubmitAffiliateApplication(c.GetInt("id"), mode)
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	common.ApiSuccess(c, application)
}

func ListAffiliateAdminApplications(c *gin.Context) {
	offset, limit := affiliatePage(c)
	if limit == 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid pagination"))
		return
	}
	items, total, err := model.ListAffiliateApplications(c.Query("status"), offset, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": total})
}

func ApproveAffiliateAdminApplication(c *gin.Context) {
	applicationID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || applicationID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		MonthlyBudgetFen int64  `json:"monthly_budget_fen"`
		Reason           string `json:"reason"`
		ExpectedVersion  int64  `json:"expected_version"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	if err := model.ApproveAffiliateApplication(applicationID, c.GetInt("id"), request.MonthlyBudgetFen, request.Reason, request.ExpectedVersion); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.application.approve", map[string]any{"application_id": applicationID, "monthly_budget_fen": request.MonthlyBudgetFen})
	common.ApiSuccess(c, nil)
}

func RejectAffiliateAdminApplication(c *gin.Context) {
	applicationID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || applicationID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		Reason          string `json:"reason"`
		ExpectedVersion int64  `json:"expected_version"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	if err := model.RejectAffiliateApplication(applicationID, c.GetInt("id"), request.Reason, request.ExpectedVersion); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.application.reject", map[string]any{"application_id": applicationID, "reason": request.Reason})
	common.ApiSuccess(c, nil)
}

func ListAffiliateAdminPlanCards(c *gin.Context) {
	cards, err := model.ListAffiliatePlanCards(true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": cards})
}

func SaveAffiliateAdminPlanCard(c *gin.Context) {
	mode, ok := affiliateModeFromString(c.Param("mode"))
	if !ok {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid plan"))
		return
	}
	var request struct {
		Rules            model.AffiliatePlanRules `json:"rules"`
		ExpectedRevision int64                    `json:"expected_revision"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	card, err := model.SaveAffiliateCurrentPlan(mode, request.Rules, request.ExpectedRevision, c.GetInt("id"))
	if err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.plan.save", map[string]any{"mode": mode, "revision": card.Revision})
	common.ApiSuccess(c, card)
}

func CreateAffiliateAdminPartnerDirect(c *gin.Context) {
	var request struct {
		UserID           int    `json:"user_id"`
		Mode             string `json:"mode"`
		MonthlyBudgetFen int64  `json:"monthly_budget_fen"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	mode, ok := affiliateModeFromString(request.Mode)
	if !ok || request.UserID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if err := model.CreateAffiliatePartnerDirect(request.UserID, mode, request.MonthlyBudgetFen, c.GetInt("id")); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.partner.create", map[string]any{"target_user_id": request.UserID, "mode": mode, "monthly_budget_fen": request.MonthlyBudgetFen})
	common.ApiSuccess(c, nil)
}

func UpdateAffiliateAdminPartnerBudget(c *gin.Context) {
	partnerID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || partnerID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		MonthlyBudgetFen int64 `json:"monthly_budget_fen"`
		ExpectedVersion  int64 `json:"expected_version"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	if err := model.UpdateAffiliatePartnerBudget(partnerID, c.GetInt("id"), request.MonthlyBudgetFen, request.ExpectedVersion); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.partner.budget", map[string]any{"partner_id": partnerID, "monthly_budget_fen": request.MonthlyBudgetFen})
	common.ApiSuccess(c, nil)
}

func RebindAffiliateAdminPartnerPlan(c *gin.Context) {
	partnerID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || partnerID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		Mode            string `json:"mode"`
		ExpectedVersion int64  `json:"expected_version"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	mode, ok := affiliateModeFromString(request.Mode)
	if !ok {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid plan"))
		return
	}
	if err := model.RebindAffiliatePartnerPlan(partnerID, mode, c.GetInt("id"), request.ExpectedVersion); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.partner.plan", map[string]any{"partner_id": partnerID, "mode": mode})
	common.ApiSuccess(c, nil)
}

func UpdateAffiliateAdminPartnerStatus(c *gin.Context) {
	partnerID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || partnerID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	var request struct {
		ExpectedVersion int64  `json:"expected_version"`
		Status          string `json:"status"`
		Reason          string `json:"reason"`
	}
	if !decodeAffiliateRequest(c, &request) {
		return
	}
	if err := model.ChangeAffiliatePartnerStatusByID(partnerID, c.GetInt("id"), request.ExpectedVersion, request.Status, request.Reason); err != nil {
		writeAffiliateError(c, err)
		return
	}
	recordManageAudit(c, "affiliate.partner.status", map[string]any{"partner_id": partnerID, "status": request.Status, "reason": request.Reason})
	common.ApiSuccess(c, nil)
}

func writeAffiliateError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrAffiliateForbidden):
		common.ApiErrorStatus(c, http.StatusForbidden, err)
	case errors.Is(err, model.ErrAffiliateConflict), errors.Is(err, model.ErrAffiliateWalletConflict):
		common.ApiErrorStatus(c, http.StatusConflict, err)
	case errors.Is(err, model.ErrAffiliateImmutable), errors.Is(err, model.ErrAffiliateReleaseNotReady), errors.Is(err, model.ErrAffiliatePlanUnavailable), errors.Is(err, model.ErrAffiliatePartnerInactive), errors.Is(err, model.ErrAffiliateReleaseBlocked):
		common.ApiErrorStatus(c, http.StatusConflict, err)
	case errors.Is(err, model.ErrAffiliateInvalid):
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
	default:
		common.ApiError(c, err)
	}
}
