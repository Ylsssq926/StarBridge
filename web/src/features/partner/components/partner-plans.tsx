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
import { Link } from '@tanstack/react-router'
import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { planSummary } from '@/features/affiliate-admin/lib/plan-summary'
import type { Rules } from '@/features/affiliate-admin/types'

import { PARTNER_PLAN_META, partnerPlanName, planHeadlineRate } from '../content'

export function PartnerPlans(props: { plans: Rules[] }) {
  const { t, i18n } = useTranslation()

  return (
    <section
      id='plans'
      className='scroll-mt-20 border-b border-border py-16 md:py-24'
    >
      <div className='mx-auto max-w-6xl px-6'>
        <div className='flex flex-wrap items-end justify-between gap-4'>
          <div className='min-w-0'>
            <p className='pp-eyebrow'>01 · {t('Pick a track')}</p>
            <h2 className='pp-h2 mt-3 max-w-2xl'>
              {t(
                'Three plans. Pick the one that matches what you already have.'
              )}
            </h2>
            <p className='pp-lead mt-3 max-w-2xl'>
              {t(
                'You apply with one plan, and that is the plan you earn on. If your circle changes later, ask the site owner to switch it.'
              )}
            </p>
          </div>
          <span className='text-muted-foreground hidden items-center gap-2 text-xs md:inline-flex'>
            <span className='bg-primary size-1.5 rounded-full' aria-hidden />
            {t('Plans active on this site right now')}
          </span>
        </div>

        <div className='mt-10 grid gap-4 md:grid-cols-3'>
          {props.plans.map((rules, index) => {
            const meta = PARTNER_PLAN_META[rules.mode]
            return (
              <article
                key={rules.mode}
                className='bg-card flex flex-col rounded-2xl border border-border p-5 sm:p-6'
              >
                <div className='flex items-start justify-between gap-4'>
                  <div className='min-w-0'>
                    <p className='text-muted-foreground text-xs tabular-nums'>
                      {String(index + 1).padStart(2, '0')}
                    </p>
                    <h3 className='mt-1 text-lg font-semibold'>
                      {partnerPlanName(rules.mode, t)}
                    </h3>
                    <p className='text-muted-foreground mt-1 text-xs'>
                      {t(meta.audienceKey)}
                    </p>
                  </div>
                  <span className='text-primary shrink-0 text-3xl leading-none font-semibold tabular-nums'>
                    {planHeadlineRate(rules)}
                  </span>
                </div>
                <p className='text-muted-foreground mt-4 flex-1 text-sm leading-relaxed'>
                  {planSummary(rules, t, i18n.language)}
                </p>
                <Link
                  to='/wallet'
                  search={{ plan: rules.mode }}
                  hash='affiliate-rewards'
                  className='text-primary mt-5 inline-flex items-center gap-1 text-sm font-medium hover:underline'
                >
                  {t('Apply with this plan')}
                  <ArrowRight className='size-4' aria-hidden />
                </Link>
              </article>
            )
          })}
        </div>

        <p className='text-muted-foreground mt-6 text-xs'>
          {t(
            'Rates, minimums and caps come from the plans active on this site right now. The numbers shown when you submit your application are the final ones.'
          )}
        </p>
      </div>
    </section>
  )
}
