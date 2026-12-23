package service

import (
	"context"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
)

const affiliateCommissionBatchSize = 100

// ProcessAffiliateCommissionPass replays sale-proof reconciliation, claims
// ready first-funding facts and releases normal same-day rewards. Each stage is
// bounded and idempotent so lease loss simply leaves remaining rows for retry.
func ProcessAffiliateCommissionPass(ctx context.Context) (map[string]int, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	reconciled, err := model.ReconcileAffiliateFundingContext(ctx, affiliateCommissionBatchSize)
	if err != nil {
		return nil, err
	}
	claimed, err := model.ProcessReadyAffiliateFundingContext(ctx, affiliateCommissionBatchSize)
	if err != nil {
		return nil, err
	}
	consumption, err := model.ProcessAffiliateConsumptionContext(ctx, affiliateCommissionBatchSize)
	if err != nil {
		return nil, err
	}
	released, err := model.ReleasePendingAffiliateCommissionsContext(ctx, affiliateCommissionBatchSize)
	if err != nil {
		return nil, err
	}
	walletReceipts, err := model.ProcessPendingAffiliateWalletCredits(affiliateCommissionBatchSize)
	if err != nil {
		return nil, err
	}
	return map[string]int{"reconciled_redemptions": reconciled, "claimed_funding": claimed, "consumption_allocations": consumption, "released_commissions": released, "wallet_cache_receipts_synced": walletReceipts}, nil
}

type affiliateCommissionHandler struct{}

func RegisterAffiliateCommissionSystemTaskHandler() {
	RegisterSystemTaskHandler(affiliateCommissionHandler{})
}

func (affiliateCommissionHandler) Type() string            { return model.SystemTaskTypeAffiliateCommission }
func (affiliateCommissionHandler) Enabled() bool           { return true }
func (affiliateCommissionHandler) Interval() time.Duration { return 15 * time.Second }
func (affiliateCommissionHandler) NewPayload() any         { return nil }

func (affiliateCommissionHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	if err := ctx.Err(); err != nil {
		finishAffiliateCommissionSystemTask(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	result, err := ProcessAffiliateCommissionPass(ctx)
	if err != nil {
		if ctx.Err() != nil {
			logger.LogWarn(ctx, common.LogText("affiliate commission task stopped after lease loss"))
		}
		finishAffiliateCommissionSystemTask(task, runnerID, model.SystemTaskStatusFailed, result, err)
		return
	}
	finishAffiliateCommissionSystemTask(task, runnerID, model.SystemTaskStatusSucceeded, result, nil)
}

func finishAffiliateCommissionSystemTask(task *model.SystemTask, runnerID string, status model.SystemTaskStatus, result any, runErr error) {
	errorMessage := ""
	if runErr != nil {
		errorMessage = runErr.Error()
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, status, result, errorMessage); err != nil {
		logger.LogError(context.Background(), common.LogText("affiliate commission task %s failed to persist result: %v", task.TaskID, err))
	}
}
