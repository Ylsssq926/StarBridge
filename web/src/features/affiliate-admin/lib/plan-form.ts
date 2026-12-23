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
import { z } from 'zod'

import { toIntlLocale } from '@/i18n/languages'

import {
  modes,
  rulesSchema,
  statuses,
  type AffiliatePartner,
  type AffiliatePlanVersion,
  type Draft,
  type Mode,
  type Period,
  type Rules,
  type PartnerStatus,
} from '../types'

const invalidAmount = 'Invalid amount'

export const hundredths = z
  .string()
  .trim()
  .regex(/^\d+(?:[.,]\d{1,2})?$/, invalidAmount)
  .transform((value) => {
    const [units, fraction = ''] = value.split(/[.,]/)
    return Number(units + fraction.padEnd(2, '0'))
  })
  .pipe(z.int({error:invalidAmount}).nonnegative(invalidAmount))

export const positiveInteger = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Invalid number')
  .transform(Number)
  .pipe(z.number().int().positive('Invalid number'))

const rate = hundredths.refine(value=>value<=10000, 'Invalid percentage')
const required = z.string().trim().min(1, 'Required')
const date = z
  .string()
  .refine(
    (value) => !value || Number.isFinite(Date.parse(`${value}+08:00`)),
    'Invalid date'
  )
  .transform((value) => (value ? Math.floor(Date.parse(`${value}+08:00`) / 1000) : 0))

function hasValidPeriod(values: Period) {
  return values.ends_at == null || values.ends_at > values.starts_at
}

export function decimalInput(value: number): string {
  const digits = String(value).padStart(3, '0')
  const fraction = digits.slice(-2).replace(/0+$/, '')
  return digits.slice(0, -2) + (fraction ? `.${fraction}` : '')
}

export function cny(value: number | undefined, language?: string): string {
  if (value == null || !Number.isSafeInteger(value)) return '—'
  const locale = toIntlLocale(language)
  const formatted = new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(Math.abs(value)/100)
  return `${value < 0 ? '−' : ''}¥${formatted}`
}

export function modeName(mode: Mode, t: TFunction): string {
  switch (mode) {
    case 'quality_first_funding':
      return t('Tiered first top-up')
    case 'volume_first_funding':
      return t('Volume first top-up')
    case 'consumption_window':
      return t('Time-limited spending')
  }
}

export function readRules(plan: AffiliatePlanVersion): Rules | undefined {
  try {
    const parsed = rulesSchema.safeParse(
      plan.rules ?? JSON.parse(plan.rules_json ?? '')
    )
    if (parsed.success && parsed.data.mode === plan.mode) return parsed.data
  } catch {
    return undefined
  }
  return undefined
}

export function allowedPlans(partner: Pick<AffiliatePartner,'allowed_plan_version_ids'>): number[] | undefined {
  try {
    const value = partner.allowed_plan_version_ids
    const parsed:unknown=typeof value==='string'?JSON.parse(value):value
    return z.array(z.number().int().positive()).parse(parsed)
  } catch {
    return undefined
  }
}

export function inPeriod(period: Period, now: number) {
  return period.starts_at <= now && (period.ends_at == null || period.ends_at > now)
}

export function selectable(plan: AffiliatePlanVersion, now: number) {
  return (
    plan.status === 'published' &&
    plan.open_for_selection &&
    Boolean(plan.release_key) &&
    plan.release_ready !== false &&
    inPeriod(plan, now) &&
    Boolean(readRules(plan))
  )
}

export function shanghaiDate(seconds?: number | null): string {
  if (!seconds) return ''
  return new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 16)
}

const periodFields = {
  starts_at: date,
  ends_at: date.transform((value) => value || null),
}

const evidence = z.object({
  reference: required,
  digest: required,
})

export const evidenceSchema = z.object({
  quality: evidence,
  volume: evidence,
  consumption: evidence,
  database: evidence,
  browser: evidence,
  matrix_version: required.max(64, 'Invalid value'),
  evidence_summary: required,
})

export type Evidence = z.infer<typeof evidenceSchema>
export const day = 86400

export function statusName(status:PartnerStatus,t:TFunction){
  if(status==='active')return t('Active')
  if(status==='paused')return t('Paused')
  if(status==='stopped')return t('Stopped')
  return t('Terminated')
}

export const partnerSchema = z
  .object({
    ...periodFields,
    user_id: positiveInteger,
    monthly_budget_fen: hundredths,
    allowed_plan_version_ids: z.array(z.number().int().positive()),
    status: z.enum(statuses),
    reason: z.string().trim(),
  })
  .refine(hasValidPeriod, {
    path: ['ends_at'],
    message: 'End time must be after start time',
  })
  .refine((value) => value.status === 'active' || value.reason.length > 0, {
    path: ['reason'],
    message: 'Required',
  })
  .refine((value) => value.allowed_plan_version_ids.length > 0, {
    path: ['allowed_plan_version_ids'],
    message: 'Select at least one plan',
  })

export const planSchema = z
  .object({
    ...periodFields,
    mode: z.enum(modes),
    plan_key: required.max(64, 'Invalid value'),
    version: positiveInteger,
    release_key: required
      .max(128, 'Invalid value')
      .refine((value) => !/[/?#]/.test(value) && value!=='.' && value!=='..', 'Invalid value'),
    minimum: hundredths.refine(value=>value>0, invalidAmount),
    rate,
    cap: hundredths,
    days: positiveInteger.refine(
      (value) => Number.isSafeInteger(value * day),
      'Invalid number'
    ),
    upper: hundredths.optional(),
    upperRate: rate.optional(),
  })
  .refine(hasValidPeriod, {
    path: ['ends_at'],
    message: 'End time must be after start time',
  })
  .refine(
    (value) =>
      value.mode !== 'quality_first_funding' || (
      value.upper != null &&
      value.upper > value.minimum &&
      value.upperRate != null),
    {
      path: ['upper'],
      message: 'Upper tier must exceed the minimum',
    }
  )
  .transform((value): Omit<import('../types').Draft, 'id'|'expected_revision'> => {
    const { mode, minimum, rate, cap, days, upper, upperRate, ...draft } = value
    const shared = {
      per_invitee_cap_fen: cap,
      window_seconds: days * day,
    }

    if (mode === 'quality_first_funding') {
      if(upper==null||upperRate==null)throw new Error('Invalid rules')
      return {
        ...draft,
        rules: {
          mode,
          quality: {
            ...shared,
            minimum_fen: minimum,
            base_rate_bps: rate,
            upper_tier_minimum_fen: upper,
            upper_rate_bps: upperRate,
          },
        },
      }
    }

    if (mode === 'volume_first_funding') {
      return {
        ...draft,
        rules: {
          mode,
          volume: { ...shared, minimum_fen: minimum, rate_bps: rate },
        },
      }
    }

    return {
      ...draft,
      rules: {
        mode,
        consumption: {
          ...shared,
          activation_minimum_fen: minimum,
          rate_bps: rate,
        },
      },
    }
  })

export type PlanInput = z.input<typeof planSchema>

export const defaultAffiliateReleaseKey = 'starbridge-affiliate-v1'

export function defaultAffiliateDrafts(releaseKey: string): Draft[] {
  const shared = { per_invitee_cap_fen: 5000, window_seconds: 30 * day }
  return [
    {
      plan_key: 'quality_first_funding',
      version: 1,
      release_key: releaseKey,
      starts_at: 0,
      ends_at: null,
      expected_revision: 0,
      rules: {
        mode: 'quality_first_funding',
        quality: {
          ...shared,
          minimum_fen: 2000,
          base_rate_bps: 800,
          upper_tier_minimum_fen: 20000,
          upper_rate_bps: 1000,
        },
      },
    },
    {
      plan_key: 'volume_first_funding',
      version: 1,
      release_key: releaseKey,
      starts_at: 0,
      ends_at: null,
      expected_revision: 0,
      rules: {
        mode: 'volume_first_funding',
        volume: {
          ...shared,
          minimum_fen: 2000,
          rate_bps: 1500,
          per_invitee_cap_fen: 1000,
        },
      },
    },
    {
      plan_key: 'consumption_window',
      version: 1,
      release_key: releaseKey,
      starts_at: 0,
      ends_at: null,
      expected_revision: 0,
      rules: {
        mode: 'consumption_window',
        consumption: {
          ...shared,
          activation_minimum_fen: 2000,
          rate_bps: 500,
        },
      },
    },
  ]
}

export function draftValues(mode: Mode, plan?: AffiliatePlanVersion): PlanInput {
  const rules = plan && readRules(plan)
  const values = {
    mode,
    plan_key: plan?.plan_key ?? mode,
    version: String(plan?.version ?? 1),
    release_key: plan?.release_key ?? '',
    starts_at: shanghaiDate(plan?.starts_at),
    ends_at: shanghaiDate(plan?.ends_at),
    minimum: '20',
    days: '30',
    cap: '50',
    rate: '5',
  }

  if (mode === 'quality_first_funding') {
    const terms = rules?.mode === mode ? rules.quality : undefined
    return {
      ...values,
      minimum: decimalInput(terms?.minimum_fen ?? 2000),
      rate: decimalInput(terms?.base_rate_bps ?? 800),
      upperRate: decimalInput(terms?.upper_rate_bps ?? 1000),
      upper: decimalInput(terms?.upper_tier_minimum_fen ?? 20000),
      cap: decimalInput(terms?.per_invitee_cap_fen ?? 5000),
      days: String((terms?.window_seconds ?? 30 * day) / day),
    }
  }

  if (mode === 'volume_first_funding') {
    const terms = rules?.mode === mode ? rules.volume : undefined
    return {
      ...values,
      minimum: decimalInput(terms?.minimum_fen ?? 2000),
      rate: decimalInput(terms?.rate_bps ?? 1500),
      cap: decimalInput(terms?.per_invitee_cap_fen ?? 1000),
      days: String((terms?.window_seconds ?? 30 * day) / day),
    }
  }

  const terms = rules?.mode === mode ? rules.consumption : undefined
  return {
    ...values,
    minimum: decimalInput(terms?.activation_minimum_fen ?? 2000),
    rate: decimalInput(terms?.rate_bps ?? 500),
    cap: decimalInput(terms?.per_invitee_cap_fen ?? 5000),
    days: String((terms?.window_seconds ?? 30 * day) / day),
  }
}
