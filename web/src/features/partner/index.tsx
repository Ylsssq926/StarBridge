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
import {
  BadgeCheck,
  Check,
  ChevronDown,
  Coins,
  Send,
  Sparkles,
  Wallet,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import { cn } from '@/lib/utils'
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
    body: 'Send your link to friends. New sign-ups through it bind to you automatically.',
  },
  {
    key: 'earn',
    icon: Coins,
    title: 'Earn and transfer',
    body: 'First top-ups or spending from your referrals are tracked automatically. Transferable commission can move to your balance.',
  },
]

const FAQS = [
  {
    q: 'Who can apply?',
    a: 'Any registered user. Open Wallet → Referral Program, pick a plan and submit; the site owner reviews it.',
  },
  {
    q: 'Can I pick more than one plan?',
    a: 'No. One account binds one plan. If your circle changes later, ask the site owner to switch it.',
  },
  {
    q: 'How do I get paid?',
    a: 'The wallet shows what is still pending, the net commission and what is transferable. Transferable rewards go into your balance and can be spent on the site.',
  },
  {
    q: 'What do I actually send to friends?',
    a: 'Your referral link. New sign-ups through the link are bound to you automatically — the link is what counts.',
  },
]

const FAQ_RULES = [
  'One account binds one plan',
  'Rates, thresholds and caps follow the plan active when you apply',
  'Transferable rewards move to your balance and can be spent on the site',
  'A referral counts once the new user signs up through your link',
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

/** 04 · FAQ — rules on the left, accordion on the right. */
export function PartnerFaq() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(0)

  return (
    <section
      id='faq'
      className='scroll-mt-20 border-b border-border py-16 md:py-24'
    >
      <div className='mx-auto grid max-w-6xl gap-10 px-6 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16'>
        <div>
          <p className='pp-eyebrow'>04 · {t('FAQ')}</p>
          <h2 className='pp-h2 mt-3'>
            {t('Things people ask before applying.')}
          </h2>
          <div className='bg-muted/40 mt-6 rounded-2xl border border-border p-4'>
            <p className='flex items-center gap-2 text-sm font-medium'>
              <Sparkles className='text-primary size-4' aria-hidden />
              {t('Rules first')}
            </p>
            <ul className='text-muted-foreground mt-3 grid gap-2 text-xs'>
              {FAQ_RULES.map((line) => (
                <li key={line} className='flex items-start gap-2'>
                  <Check
                    className='text-primary mt-0.5 size-3.5 shrink-0'
                    aria-hidden
                  />
                  {t(line)}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div>
          {FAQS.map((item, index) => {
            const expanded = open === index
            return (
              <div
                key={item.q}
                className='border-border border-b first:border-t'
              >
                <button
                  type='button'
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? -1 : index)}
                  className='flex w-full items-center justify-between gap-4 py-4 text-left text-sm font-medium'
                >
                  {t(item.q)}
                  <ChevronDown
                    className={cn(
                      'text-muted-foreground size-4 shrink-0 transition-transform',
                      expanded && 'rotate-180'
                    )}
                    aria-hidden
                  />
                </button>
                {expanded ? (
                  <p className='text-muted-foreground pb-4 text-sm leading-relaxed'>
                    {t(item.a)}
                  </p>
                ) : null}
              </div>
            )
          })}
        </div>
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
        <PartnerFaq />
        <Footer />
      </div>
    </PublicLayout>
  )
}
