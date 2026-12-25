import type { TFunction } from 'i18next'

import { cny, day } from './plan-form'
import { rulesSchema, type Rules } from '../types'

export function parsePlanRules(raw: string | undefined): Rules | undefined {
  if (!raw) return undefined
  try {
    const parsed = rulesSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export function planSummary(rules: Rules, t: TFunction, language?: string): string {
  if (rules.mode === 'quality_first_funding') {
    const terms = rules.quality
    return t('Within {{days}} days of registration, a single top-up of {{min}} earns {{base}}%; from {{tier}} it earns {{upper}}%; max {{cap}} per invitee.', {
      days: Math.round(terms.window_seconds / day),
      min: cny(terms.minimum_fen, language),
      base: terms.base_rate_bps / 100,
      tier: cny(terms.upper_tier_minimum_fen, language),
      upper: terms.upper_rate_bps / 100,
      cap: cny(terms.per_invitee_cap_fen, language),
    })
  }
  if (rules.mode === 'volume_first_funding') {
    const terms = rules.volume
    return t('Within {{days}} days of registration, a first single top-up of {{min}} earns {{rate}}%; max {{cap}} per invitee.', {
      days: Math.round(terms.window_seconds / day),
      min: cny(terms.minimum_fen, language),
      rate: terms.rate_bps / 100,
      cap: cny(terms.per_invitee_cap_fen, language),
    })
  }
  const terms = rules.consumption
  return t('Within {{days}} days of registration, a single top-up of {{min}} activates the plan; within {{window}} days after activation, actual spending of that top-up earns {{rate}}%; max {{cap}} per invitee. The activation top-up itself does not earn a commission.', {
    days: Math.round(terms.window_seconds / day),
    window: Math.round(terms.window_seconds / day),
    min: cny(terms.activation_minimum_fen, language),
    rate: terms.rate_bps / 100,
    cap: cny(terms.per_invitee_cap_fen, language),
  })
}
