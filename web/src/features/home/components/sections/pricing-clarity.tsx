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
import {
  ArrowRight,
  Calculator,
  Info,
  ReceiptText,
  RefreshCw,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

const BENEFIT_ICONS = [RefreshCw, ReceiptText, Info]

export function PricingClarity() {
  const { t } = useTranslation()

  const points = [
    t(
      'Top up with Alipay; the balance refreshes automatically when payment arrives.'
    ),
    t('Every call has a log and billing detail you can review anytime.'),
    t('Prices and models may update with a delay; refer to the site.'),
  ]

  return (
    <section className='relative z-10 px-6 py-16 md:py-20'>
      <div className='mx-auto grid max-w-6xl items-center gap-8 lg:grid-cols-12 lg:gap-10'>
        <div className='lg:col-span-6'>
          <p className='text-primary text-xs font-semibold tracking-[0.16em] uppercase'>
            {t('Simple pricing')}
          </p>
          <h2 className='mt-2 text-2xl leading-tight font-bold tracking-tight md:text-3xl'>
            {t('Clear pricing, visible spending')}
          </h2>
          <p className='text-muted-foreground mt-3 max-w-xl text-sm leading-relaxed md:text-base'>
            {t(
              'Pay only for what you use. Input, output, and cache hits are priced separately, and the group you choose for a key sets the final ratio.'
            )}
          </p>

          <ul className='mt-6 space-y-3'>
            {points.map((point, index) => {
              const Icon = BENEFIT_ICONS[index] ?? Info

              return (
                <li key={point} className='flex items-start gap-2.5'>
                  <span className='bg-muted text-muted-foreground mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg'>
                    <Icon className='size-3.5' aria-hidden='true' />
                  </span>
                  <span className='text-muted-foreground text-sm leading-relaxed'>
                    {point}
                  </span>
                </li>
              )
            })}
          </ul>

          <Button
            variant='outline'
            className='mt-6 rounded-xl'
            render={<Link to='/pricing' />}
          >
            {t('View Pricing')}
            <ArrowRight className='size-3.5' aria-hidden='true' />
          </Button>
        </div>

        <div className='lg:col-span-6'>
          <Card className='border-border/60 bg-card/85 ring-border/50 gap-0 rounded-3xl py-0 shadow-[0_24px_60px_-36px_rgba(14,116,144,0.4)]'>
            <div className='border-border/50 flex items-center gap-2.5 border-b px-5 py-4'>
              <span className='flex size-8 items-center justify-center rounded-xl bg-sky-50 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300'>
                <Calculator className='size-4' aria-hidden='true' />
              </span>
              <h3 className='text-sm font-semibold'>
                {t('How billing works')}
              </h3>
            </div>

            <div className='space-y-4 p-5'>
              <div className='bg-muted/35 rounded-2xl px-4 py-4 text-center'>
                <p className='font-mono text-sm font-semibold sm:text-base'>
                  {t('Model price × Group ratio = What you pay')}
                </p>
                <p className='text-muted-foreground mt-1.5 text-xs'>
                  {t('Final prices and charges follow the site pricing page.')}
                </p>
              </div>

              <div className='grid grid-cols-3 gap-2'>
                {[t('Input tokens'), t('Output tokens'), t('Cache hits')].map(
                  (label) => (
                    <div
                      key={label}
                      className='border-border/50 bg-background/60 rounded-xl border px-2 py-2.5 text-center'
                    >
                      <p className='text-xs font-medium'>{label}</p>
                    </div>
                  )
                )}
              </div>

              <p className='text-muted-foreground flex items-start gap-1.5 text-[11px] leading-relaxed'>
                <Info className='mt-0.5 size-3.5 shrink-0' aria-hidden='true' />
                {t(
                  'The group decides which models a key can use and the ratio applied to them.'
                )}
              </p>
            </div>
          </Card>
        </div>
      </div>
    </section>
  )
}
