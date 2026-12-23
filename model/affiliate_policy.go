package model

import (
	"errors"
	"fmt"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
)

type AffiliateQualityRules struct {
	MinimumFen          int64 `json:"minimum_fen"`
	UpperTierMinimumFen int64 `json:"upper_tier_minimum_fen"`
	BaseRateBPS         int64 `json:"base_rate_bps"`
	UpperRateBPS        int64 `json:"upper_rate_bps"`
	PerInviteeCapFen    int64 `json:"per_invitee_cap_fen"`
	WindowSeconds       int64 `json:"window_seconds"`
}

type AffiliateRewardQuote struct {
	Eligible     bool
	RateBPS      int64
	RawRewardFen int64
	RewardFen    int64
}

type AffiliateQuotaSnapshot struct {
	Price        string
	QuotaPerUnit string
}

type AffiliateVolumeRules struct {
	MinimumFen       int64 `json:"minimum_fen"`
	RateBPS          int64 `json:"rate_bps"`
	PerInviteeCapFen int64 `json:"per_invitee_cap_fen"`
	WindowSeconds    int64 `json:"window_seconds"`
}

type AffiliateConsumptionRules struct {
	ActivationMinimumFen int64 `json:"activation_minimum_fen"`
	RateBPS              int64 `json:"rate_bps"`
	PerInviteeCapFen     int64 `json:"per_invitee_cap_fen"`
	WindowSeconds        int64 `json:"window_seconds"`
}

type AffiliateConsumptionQuote struct {
	ConsumedValueFen     int64
	TheoreticalRewardFen int64
	IncrementRewardFen   int64
}

type AffiliateMode string

const (
	AffiliateModeQualityFirstFunding AffiliateMode = "quality_first_funding"
	AffiliateModeVolumeFirstFunding  AffiliateMode = "volume_first_funding"
	AffiliateModeConsumptionWindow   AffiliateMode = "consumption_window"
)

type AffiliatePlanRules struct {
	Mode        AffiliateMode              `json:"mode"`
	Quality     *AffiliateQualityRules     `json:"quality,omitempty"`
	Volume      *AffiliateVolumeRules      `json:"volume,omitempty"`
	Consumption *AffiliateConsumptionRules `json:"consumption,omitempty"`
}

func QuoteAffiliateFirstFunding(basisFen int64, rules AffiliateQualityRules) (AffiliateRewardQuote, error) {
	if err := validateAffiliateQualityRules(rules); err != nil {
		return AffiliateRewardQuote{}, err
	}
	if basisFen < 0 {
		return AffiliateRewardQuote{}, errors.New("funding basis cannot be negative")
	}
	if basisFen < rules.MinimumFen {
		return AffiliateRewardQuote{}, nil
	}

	rate := rules.BaseRateBPS
	if basisFen >= rules.UpperTierMinimumFen {
		rate = rules.UpperRateBPS
	}
	rawReward := decimal.NewFromInt(basisFen).
		Mul(decimal.NewFromInt(rate)).
		Div(decimal.NewFromInt(10_000)).
		Floor().IntPart()
	reward := min(rawReward, rules.PerInviteeCapFen)
	return AffiliateRewardQuote{
		Eligible:     true,
		RateBPS:      rate,
		RawRewardFen: rawReward,
		RewardFen:    reward,
	}, nil
}

func AffiliateRewardQuota(rewardFen int64, snapshot AffiliateQuotaSnapshot) (int, error) {
	if rewardFen < 0 {
		return 0, errors.New("commission amount cannot be negative")
	}
	price, err := decimal.NewFromString(snapshot.Price)
	if err != nil || !price.IsPositive() {
		return 0, errors.New("invalid commission price snapshot")
	}
	unit, err := decimal.NewFromString(snapshot.QuotaPerUnit)
	if err != nil || !unit.IsPositive() {
		return 0, errors.New("invalid commission quota snapshot")
	}
	numerator := decimal.NewFromInt(rewardFen).Mul(unit)
	denominator := price.Mul(decimal.NewFromInt(100))
	quotient, _ := numerator.QuoRem(denominator, 0)
	quota, err := common.WalletQuotaFromDecimalStrict(quotient)
	if err != nil {
		return 0, fmt.Errorf("convert commission to quota: %w", err)
	}
	return quota, nil
}

func QuoteAffiliateVolumeFunding(basisFen int64, rules AffiliateVolumeRules) (AffiliateRewardQuote, error) {
	if err := validateAffiliateVolumeRules(rules); err != nil {
		return AffiliateRewardQuote{}, err
	}
	if basisFen < 0 {
		return AffiliateRewardQuote{}, errors.New("funding basis cannot be negative")
	}
	if basisFen < rules.MinimumFen {
		return AffiliateRewardQuote{}, nil
	}
	rawReward := decimal.NewFromInt(basisFen).
		Mul(decimal.NewFromInt(rules.RateBPS)).
		Div(decimal.NewFromInt(10_000)).
		Floor().IntPart()
	return AffiliateRewardQuote{
		Eligible:     true,
		RateBPS:      rules.RateBPS,
		RawRewardFen: rawReward,
		RewardFen:    min(rawReward, rules.PerInviteeCapFen),
	}, nil
}

func AffiliateConsumptionActivationEligible(basisFen int64, rules AffiliateConsumptionRules) (bool, error) {
	if err := validateAffiliateConsumptionRules(rules); err != nil {
		return false, err
	}
	if basisFen < 0 {
		return false, errors.New("funding basis cannot be negative")
	}
	return basisFen >= rules.ActivationMinimumFen, nil
}

func QuoteAffiliateConsumptionTarget(
	fundingBasisFen int64,
	fundingQuota int64,
	consumedQuota int64,
	processedRewardFen int64,
	rules AffiliateConsumptionRules,
) (AffiliateConsumptionQuote, error) {
	if err := validateAffiliateConsumptionRules(rules); err != nil {
		return AffiliateConsumptionQuote{}, err
	}
	if fundingBasisFen < 0 || fundingQuota <= 0 || consumedQuota < 0 || processedRewardFen < 0 {
		return AffiliateConsumptionQuote{}, errors.New("invalid consumption target input")
	}
	if processedRewardFen > rules.PerInviteeCapFen {
		return AffiliateConsumptionQuote{}, errors.New("processed reward exceeds affiliate cap")
	}
	if consumedQuota > fundingQuota {
		consumedQuota = fundingQuota
	}
	consumedValueNumerator := decimal.NewFromInt(consumedQuota).Mul(decimal.NewFromInt(fundingBasisFen))
	consumedValueDenominator := decimal.NewFromInt(fundingQuota)
	consumedValue, _ := consumedValueNumerator.QuoRem(consumedValueDenominator, 0)
	consumedValueFen := consumedValue.IntPart()
	rewardNumerator := consumedValueNumerator.Mul(decimal.NewFromInt(rules.RateBPS))
	rewardDenominator := consumedValueDenominator.Mul(decimal.NewFromInt(10_000))
	theoreticalReward, _ := rewardNumerator.QuoRem(rewardDenominator, 0)
	theoreticalRewardFen := min(theoreticalReward.IntPart(), rules.PerInviteeCapFen)
	increment := max(int64(0), theoreticalRewardFen-processedRewardFen)
	return AffiliateConsumptionQuote{
		ConsumedValueFen:     consumedValueFen,
		TheoreticalRewardFen: theoreticalRewardFen,
		IncrementRewardFen:   increment,
	}, nil
}

func (rules AffiliatePlanRules) Validate() error {
	validModes := map[AffiliateMode]bool{
		AffiliateModeQualityFirstFunding: true,
		AffiliateModeVolumeFirstFunding:  true,
		AffiliateModeConsumptionWindow:   true,
	}
	if !validModes[rules.Mode] {
		return errors.New("invalid affiliate mode")
	}
	count := 0
	if rules.Quality != nil {
		count++
	}
	if rules.Volume != nil {
		count++
	}
	if rules.Consumption != nil {
		count++
	}
	if count != 1 {
		return errors.New("affiliate plan must contain exactly one mode rule")
	}
	switch rules.Mode {
	case AffiliateModeQualityFirstFunding:
		if rules.Quality == nil {
			return errors.New("quality rules are required")
		}
		return validateAffiliateQualityRules(*rules.Quality)
	case AffiliateModeVolumeFirstFunding:
		if rules.Volume == nil {
			return errors.New("volume rules are required")
		}
		return validateAffiliateVolumeRules(*rules.Volume)
	case AffiliateModeConsumptionWindow:
		if rules.Consumption == nil {
			return errors.New("consumption rules are required")
		}
		return validateAffiliateConsumptionRules(*rules.Consumption)
	default:
		return errors.New("invalid affiliate mode")
	}
}

func validateAffiliateVolumeRules(rules AffiliateVolumeRules) error {
	if rules.MinimumFen <= 0 || rules.RateBPS < 0 || rules.RateBPS > 10_000 || rules.PerInviteeCapFen < 0 || rules.WindowSeconds < 0 {
		return errors.New("invalid affiliate volume rules")
	}
	return nil
}

func validateAffiliateConsumptionRules(rules AffiliateConsumptionRules) error {
	if rules.ActivationMinimumFen <= 0 || rules.RateBPS < 0 || rules.RateBPS > 10_000 || rules.PerInviteeCapFen < 0 || rules.WindowSeconds < 0 {
		return errors.New("invalid affiliate consumption rules")
	}
	return nil
}

func validateAffiliateQualityRules(rules AffiliateQualityRules) error {
	if rules.MinimumFen <= 0 || rules.UpperTierMinimumFen < rules.MinimumFen {
		return errors.New("invalid affiliate funding thresholds")
	}
	if rules.BaseRateBPS < 0 || rules.UpperRateBPS < 0 || rules.BaseRateBPS > 10_000 || rules.UpperRateBPS > 10_000 {
		return errors.New("invalid affiliate rates")
	}
	if rules.PerInviteeCapFen < 0 || rules.WindowSeconds < 0 {
		return errors.New("invalid affiliate limits")
	}
	return nil
}
