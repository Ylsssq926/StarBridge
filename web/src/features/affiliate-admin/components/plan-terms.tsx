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
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { cny, day } from '../lib/plan-form'
import type { Rules } from '../types'

export function PlanTerms(props: { rules: Rules }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const rules = props.rules
  const isConsumption = rules.mode === 'consumption_window'
  let rate:number
  let minimum: number
  let details: string
  let cap: number
  let windowSeconds: number

  if (rules.mode === 'quality_first_funding') {
    const terms = rules.quality
    rate=terms.base_rate_bps
    minimum = terms.minimum_fen
    cap = terms.per_invitee_cap_fen
    windowSeconds = terms.window_seconds
    details = t('{{base}}% below {{tier}} and {{upper}}% from {{tier}}', {
      base: formatNumber(terms.base_rate_bps / 100, locale),
      upper: formatNumber(terms.upper_rate_bps / 100, locale),
      tier: cny(terms.upper_tier_minimum_fen, i18n.language),
    })
  } else if (rules.mode === 'volume_first_funding') {
    const terms = rules.volume
    rate=terms.rate_bps
    minimum = terms.minimum_fen
    cap = terms.per_invitee_cap_fen
    windowSeconds = terms.window_seconds
    details = t('{{rate}}% on the first qualifying top-up', {
      rate: formatNumber(terms.rate_bps / 100, locale),
    })
  } else {
    const terms = rules.consumption
    rate=terms.rate_bps
    minimum = terms.activation_minimum_fen
    cap = terms.per_invitee_cap_fen
    windowSeconds = terms.window_seconds
    details = t('{{rate}}% on paid usage settled within {{days}} days of activation', {
      rate: formatNumber(terms.rate_bps / 100, locale),
      days: formatNumber(windowSeconds / day, locale),
    })
  }

  const reward = Math.min(Number(BigInt(minimum)*BigInt(rate)/10000n),cap)
  const example = { amount: cny(minimum, i18n.language), reward: cny(reward, i18n.language) }

  return (
    <div className='grid gap-1.5 text-sm text-muted-foreground'>
      <p className='font-medium text-foreground'>{details}</p>
      <p>
        {t('One top-up of at least {{amount}} within {{days}} days after registration', {
          amount: example.amount,
          days: formatNumber(isConsumption ? 30 : windowSeconds / day, locale),
        })}
      </p>
      <p>{t('Lifetime cap per invitee {{cap}}', { cap: cny(cap, i18n.language) })}</p>
      <p>
        {isConsumption
          ? t('Spend {{amount}} in paid credit to earn {{reward}}', example)
          : t('Top up {{amount}} to earn {{reward}}', example)}
      </p>
      {isConsumption ? (
        <p className='text-xs'>
          {t(
            'Activation pays nothing. Top-ups never extend the window. Free credit and rewards are used first and earn nothing. Paid credit follows in order of receipt.'
          )}
        </p>
      ) : null}
    </div>
  )
}
