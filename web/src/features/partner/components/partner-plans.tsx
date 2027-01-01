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

import {
  PARTNER_PLAN_META,
  partnerPlanName,
  partnerPlanPoster,
  planHeadlineRate,
} from '../content'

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

        <div className='bg-card mt-10 overflow-x-auto rounded-2xl border border-border'>
          <table className='w-full text-left text-sm'>
            <thead>
              <tr className='text-muted-foreground border-b border-border text-[11px] tracking-wider uppercase'>
                <th className='px-3 py-3 font-medium sm:px-5'>
                  {t('Plan name')}
                </th>
                <th className='px-3 py-3 font-medium sm:px-5'>
                  {t('Commission rate')}
                </th>
                <th className='hidden px-5 py-3 font-medium md:table-cell'>
                  {t('Rules')}
                </th>
                <th className='hidden px-5 py-3 font-medium lg:table-cell'>
                  {t('Best for')}
                </th>
                <th className='px-3 py-3 sm:px-5' />
              </tr>
            </thead>
            <tbody>
              {props.plans.map((rules, index) => {
                const meta = PARTNER_PLAN_META[rules.mode]
                const poster = partnerPlanPoster(rules.mode)
                return (
                  <tr
                    key={rules.mode}
                    className='hover:bg-muted/40 border-b border-border align-top transition-colors last:border-b-0'
                  >
                    <td className='px-3 py-4 sm:px-5 sm:py-5'>
                      <div className='flex items-center gap-3'>
                        {poster ? (
                          <img
                            src={poster.src}
                            alt=''
                            loading='lazy'
                            className='w-10 rounded border border-border object-cover'
                            style={{ aspectRatio: '3 / 4' }}
                          />
                        ) : null}
                        <div>
                          <p className='text-muted-foreground text-xs tabular-nums'>
                            {String(index + 1).padStart(2, '0')}
                          </p>
                          <p className='text-base font-semibold whitespace-nowrap'>
                            {partnerPlanName(rules.mode, t)}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className='px-3 py-4 sm:px-5 sm:py-5'>
                      <span className='text-primary text-3xl leading-none font-semibold tabular-nums'>
                        {planHeadlineRate(rules)}
                      </span>
                    </td>
                    <td className='text-muted-foreground hidden max-w-md px-5 py-5 leading-relaxed md:table-cell'>
                      {planSummary(rules, t, i18n.language)}
                    </td>
                    <td className='text-muted-foreground hidden px-5 py-5 lg:table-cell'>
                      {t(meta.audienceKey)}
                    </td>
                    <td className='px-3 py-4 text-right sm:px-5 sm:py-5'>
                      <Link
                        to='/wallet'
                        aria-label={t('Apply with this plan')}
                        className='text-primary -m-2 inline-flex items-center justify-center gap-1 rounded-full p-2 text-sm font-medium whitespace-nowrap hover:underline sm:m-0 sm:p-0'
                      >
                        <span className='hidden sm:inline'>
                          {t('Apply with this plan')}
                        </span>
                        <ArrowRight className='size-5 sm:size-4' aria-hidden />
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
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
