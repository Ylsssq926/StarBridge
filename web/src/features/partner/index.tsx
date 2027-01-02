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
import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, Coins, Send, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getPublicAffiliatePlans } from './api'
import { PartnerHeader } from './components/partner-header'
import { PartnerPlans } from './components/partner-plans'
import { PartnerPosters } from './components/partner-posters'
import { resolvePartnerPlans } from './content'

const STEPS = [
  {
    key: 'apply',
    icon: Wallet,
    title: 'Apply in the wallet',
    body: 'Open Wallet → Referral Program, pick a plan and submit the application.',
  },
  {
    key: 'review',
    icon: BadgeCheck,
    title: 'Get approved',
    body: 'The site owner reviews it. Once approved, your referral link shows up in the same place.',
  },
  {
    key: 'share',
    icon: Send,
    title: 'Share it',
    body: 'Your referral link. New sign-ups through the link are bound to you automatically — the link is what counts.',
  },
  {
    key: 'earn',
    icon: Coins,
    title: 'Earn and transfer',
    body: 'The wallet shows what is still pending, the net commission and what is transferable. Transferable rewards go into your balance and can be spent on the site.',
  },
]

/** 03 · Four steps — one four-cell strip. */
export function PartnerSteps() {
  const { t } = useTranslation()
  return (
    <section
      id='how'
      className='scroll-mt-20 border-b border-border py-16 md:py-24'
    >
      <div className='mx-auto max-w-6xl px-6'>
        <p className='pp-eyebrow'>03 · {t('How it works')}</p>
        <h2 className='pp-h2 mt-3'>
          {t('Four steps, from application to the first commission.')}
        </h2>

        <ol className='bg-border mt-10 grid gap-px overflow-hidden rounded-2xl border border-border sm:grid-cols-2 lg:grid-cols-4'>
          {STEPS.map((step, index) => {
            const Icon = step.icon
            return (
              <li key={step.key} className='bg-card p-6'>
                <div className='flex items-start justify-between'>
                  <span className='text-primary text-xs font-semibold tracking-widest tabular-nums'>
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <Icon
                    className='text-muted-foreground/70 size-4'
                    aria-hidden
                  />
                </div>
                <h3 className='mt-4 text-base font-semibold'>
                  {t(step.title)}
                </h3>
                <p className='text-muted-foreground mt-2 text-sm leading-relaxed'>
                  {t(step.body)}
                </p>
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}

export function Partner() {
  const plansQuery = useQuery({
    queryKey: ['affiliate', 'public-plans'],
    queryFn: async () =>
      requireServerSuccess(await getPublicAffiliatePlans()).data?.items ?? [],
    staleTime: 5 * 60 * 1000,
    retry: false,
    meta: { errorToast: false },
  })
  const plans = resolvePartnerPlans(plansQuery.data)

  return (
    <PublicLayout showMainContainer={false}>
      <div className='pp'>
        <PartnerHeader />
        <PartnerPlans plans={plans} />
        <PartnerPosters />
        <PartnerSteps />
        <Footer />
      </div>
    </PublicLayout>
  )
}
