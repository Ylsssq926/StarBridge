/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { TFunction } from 'i18next'

import { cny, day } from '@/features/affiliate-admin/lib/plan-form'
import { parsePlanRules } from '@/features/affiliate-admin/lib/plan-summary'
import type { Mode, Rules } from '@/features/affiliate-admin/types'

export type PartnerPoster = {
  id: string
  src: string
  titleKey: string
  altKey: string
}

/** Posters live in `web/public/brand/partner/` (960px WebP, ~100–150KB each). */
export const PARTNER_POSTERS: PartnerPoster[] = [
  {
    id: '01-cover',
    src: '/brand/partner/01-cover.webp',
    titleKey: 'Recruitment cover',
    altKey: 'StarBridge partner recruitment poster: up to 15% commission',
  },
  {
    id: '02-big-topup',
    src: '/brand/partner/02-big-topup.webp',
    titleKey: 'Big first top-up',
    altKey: 'StarBridge partner poster: big first top-up, 8–10% commission',
  },
  {
    id: '03-referral',
    src: '/brand/partner/03-referral.webp',
    titleKey: 'New-customer first top-up',
    altKey: 'StarBridge partner poster: new-customer first top-up, 15% commission',
  },
  {
    id: '04-consumption',
    src: '/brand/partner/04-consumption.webp',
    titleKey: 'Spending rebate',
    altKey: 'StarBridge partner poster: spending rebate, 5% commission',
  },
  {
    id: '05-product-start',
    src: '/brand/partner/05-product-start.webp',
    titleKey: 'Why recommend it',
    altKey: 'StarBridge partner poster: product advantages',
  },
]

export type SharePoster = {
  id: string
  src: string
  titleKey: string
  altKey: string
}

/**
 * User-facing posters for signed-in partners to send together with their
 * referral link. Separate from PARTNER_POSTERS: those recruit partners, while
 * a partner sending a link to a friend needs to show what the site does for
 * users. Lives in `web/public/brand/share/` (1080×1440 WebP).
 */
export const SHARE_POSTERS: SharePoster[] = [
  {
    id: 'multimodal',
    src: '/brand/share/01-multimodal.webp',
    titleKey: 'One Key, every modality',
    altKey:
      'StarBridge share poster: one Key for text, image and video models',
  },
  {
    id: 'tools',
    src: '/brand/share/02-tools.webp',
    titleKey: 'Plug in the tools you already use',
    altKey: 'StarBridge share poster: base URL and common clients',
  },
  {
    id: 'billing',
    src: '/brand/share/03-billing.webp',
    titleKey: 'Pay for what you use',
    altKey: 'StarBridge share poster: pay-as-you-go billing',
  },
]

export const PARTNER_PLAN_ORDER: Mode[] = [
  'quality_first_funding',
  'volume_first_funding',
  'consumption_window',
]

type PartnerPlanMeta = {
  nameKey: string
  audienceKey: string
  posterId: string
}

/** Public-facing names: the same words printed on the posters. */
export const PARTNER_PLAN_META: Record<Mode, PartnerPlanMeta> = {
  quality_first_funding: {
    nameKey: 'Big first top-up',
    audienceKey: 'Enterprise clients · big top-ups',
    posterId: '02-big-topup',
  },
  volume_first_funding: {
    nameKey: 'New-customer first top-up',
    audienceKey: 'Community owners · creators',
    posterId: '03-referral',
  },
  consumption_window: {
    nameKey: 'Spending rebate',
    audienceKey: 'Developers · studios · teams',
    posterId: '04-consumption',
  },
}

/**
 * Mirrors the plans enabled on the live site on 2027-01-01. Only used when the
 * public plan endpoint is unreachable (local dev against an older server,
 * offline preview); the API is the source of truth.
 */
export const FALLBACK_PARTNER_RULES: Rules[] = [
  {
    mode: 'quality_first_funding',
    quality: {
      minimum_fen: 2000,
      base_rate_bps: 800,
      upper_tier_minimum_fen: 20000,
      upper_rate_bps: 1000,
      per_invitee_cap_fen: 5000,
      window_seconds: 2592000,
    },
  },
  {
    mode: 'volume_first_funding',
    volume: {
      minimum_fen: 2000,
      rate_bps: 1500,
      per_invitee_cap_fen: 1000,
      window_seconds: 2592000,
    },
  },
  {
    mode: 'consumption_window',
    consumption: {
      activation_minimum_fen: 2000,
      rate_bps: 500,
      per_invitee_cap_fen: 5000,
      window_seconds: 2592000,
    },
  },
]

export function partnerPlanName(mode: string, t: TFunction): string {
  const meta = PARTNER_PLAN_META[mode as Mode]
  return meta ? t(meta.nameKey) : mode
}

export function partnerPlanPoster(mode: string): PartnerPoster | undefined {
  const meta = PARTNER_PLAN_META[mode as Mode]
  return meta ? PARTNER_POSTERS.find((poster) => poster.id === meta.posterId) : undefined
}

/** Headline rate printed big on the card, e.g. `8–10%`. */
export function planHeadlineRate(rules: Rules): string {
  if (rules.mode === 'quality_first_funding') {
    return `${rules.quality.base_rate_bps / 100}–${rules.quality.upper_rate_bps / 100}%`
  }
  if (rules.mode === 'volume_first_funding') {
    return `${rules.volume.rate_bps / 100}%`
  }
  return `${rules.consumption.rate_bps / 100}%`
}

/** One-liner used inside the wallet application block. */
export function planShortLine(rules: Rules, t: TFunction, language?: string): string {
  if (rules.mode === 'quality_first_funding') {
    const terms = rules.quality
    return t(
      'First top-up of {{min}} within {{days}} days: {{base}}%; {{tier}} or more: {{upper}}%. Max {{cap}} per invitee.',
      {
        days: Math.round(terms.window_seconds / day),
        min: cny(terms.minimum_fen, language),
        base: terms.base_rate_bps / 100,
        tier: cny(terms.upper_tier_minimum_fen, language),
        upper: terms.upper_rate_bps / 100,
        cap: cny(terms.per_invitee_cap_fen, language),
      }
    )
  }
  if (rules.mode === 'volume_first_funding') {
    const terms = rules.volume
    return t(
      'First top-up of {{min}} within {{days}} days: {{rate}}%. Max {{cap}} per invitee.',
      {
        days: Math.round(terms.window_seconds / day),
        min: cny(terms.minimum_fen, language),
        rate: terms.rate_bps / 100,
        cap: cny(terms.per_invitee_cap_fen, language),
      }
    )
  }
  const terms = rules.consumption
  return t(
    'First top-up of {{min}} activates the plan; spending within {{days}} days: {{rate}}%. Max {{cap}} per invitee.',
    {
      days: Math.round(terms.window_seconds / day),
      min: cny(terms.activation_minimum_fen, language),
      rate: terms.rate_bps / 100,
      cap: cny(terms.per_invitee_cap_fen, language),
    }
  )
}

/** Turns the public plan endpoint payload into an ordered list of rules. */
export function resolvePartnerPlans(
  cards: { rules_json: string }[] | undefined
): Rules[] {
  const parsed = (cards ?? [])
    .map((card) => parsePlanRules(card.rules_json))
    .filter((rules): rules is Rules => Boolean(rules))
  if (parsed.length === 0) return FALLBACK_PARTNER_RULES

  const ordered = PARTNER_PLAN_ORDER.map((mode) =>
    parsed.find((rules) => rules.mode === mode)
  ).filter((rules): rules is Rules => Boolean(rules))
  return ordered.length > 0 ? ordered : FALLBACK_PARTNER_RULES
}
