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
import { ArrowRight, BookOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

import { useHomeSiteLinks } from '../../hooks/use-home-site-links'

interface CTAProps {
  className?: string
  isAuthenticated?: boolean
}

export function CTA(props: CTAProps) {
  const { t } = useTranslation()
  const { docsHref, docsIsExternal } = useHomeSiteLinks()

  const docsButton = docsIsExternal ? (
    <Button
      variant='outline'
      className='border-border/70 bg-background/70 h-11 rounded-xl px-5 text-sm font-medium backdrop-blur'
      render={<a href={docsHref} target='_blank' rel='noopener noreferrer' />}
    >
      <BookOpen className='size-4' aria-hidden='true' />
      {t('Getting started guide')}
    </Button>
  ) : (
    <Button
      variant='outline'
      className='border-border/70 bg-background/70 h-11 rounded-xl px-5 text-sm font-medium backdrop-blur'
      render={<Link to={docsHref} />}
    >
      <BookOpen className='size-4' aria-hidden='true' />
      {t('Getting started guide')}
    </Button>
  )

  return (
    <section className='relative z-10 px-6 py-16 md:py-20'>
      <div className='relative mx-auto max-w-6xl overflow-hidden rounded-3xl border border-sky-200/70 bg-[linear-gradient(135deg,#f7fbff_0%,#eaf5ff_52%,#fff8e8_100%)] px-6 py-10 shadow-[0_26px_70px_-44px_rgba(14,116,144,0.55)] sm:px-10 md:py-12 dark:border-sky-400/15 dark:bg-[linear-gradient(135deg,color-mix(in_oklch,oklch(0.32_0.06_240)_30%,var(--card))_0%,var(--card)_58%,color-mix(in_oklch,oklch(0.34_0.05_85)_22%,var(--card))_100%)]'>
        <div
          aria-hidden='true'
          className='pointer-events-none absolute -top-20 -right-16 size-56 rounded-full bg-sky-200/40 blur-3xl dark:bg-sky-500/10'
        />
        <div
          aria-hidden='true'
          className='pointer-events-none absolute -bottom-24 left-1/3 size-52 rounded-full bg-amber-200/35 blur-3xl dark:bg-amber-500/10'
        />

        <div className='relative flex flex-col items-start justify-between gap-8 lg:flex-row lg:items-center'>
          <div className='max-w-2xl'>
            <p className='text-xs font-semibold tracking-[0.16em] text-sky-700 uppercase dark:text-sky-300'>
              {t('Start your first call')}
            </p>
            <h2 className='mt-2 text-2xl leading-tight font-bold tracking-tight sm:text-3xl md:text-[2.1rem]'>
              {t('Your first call can be three minutes away')}
            </h2>
            <p className='text-muted-foreground mt-3 text-sm leading-relaxed md:text-base'>
              {t(
                'Sign up, create a key, and fill it into your tool. If you get stuck, the getting started guide walks you through every step.'
              )}
            </p>

            <div className='mt-6 flex flex-wrap items-center gap-3'>
              {props.isAuthenticated ? (
                <>
                  <Button
                    className='group h-11 rounded-xl px-5 text-sm font-medium shadow-[0_12px_28px_-14px_rgba(37,99,235,0.65)]'
                    render={<Link to='/dashboard' />}
                  >
                    {t('Go to Dashboard')}
                    <ArrowRight
                      className='ml-1 size-4 transition-transform duration-200 group-hover:translate-x-0.5'
                      aria-hidden='true'
                    />
                  </Button>
                  <Button
                    variant='outline'
                    className='border-border/70 bg-background/70 hover:bg-muted/60 h-11 rounded-xl px-5 text-sm font-medium backdrop-blur'
                    render={<Link to='/pricing' />}
                  >
                    {t('View Pricing')}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    className='group h-11 rounded-xl px-5 text-sm font-medium shadow-[0_12px_28px_-14px_rgba(37,99,235,0.65)]'
                    render={<Link to='/sign-up' />}
                  >
                    {t('Sign up and get started')}
                    <ArrowRight
                      className='ml-1 size-4 transition-transform duration-200 group-hover:translate-x-0.5'
                      aria-hidden='true'
                    />
                  </Button>
                  <Button
                    variant='outline'
                    className='border-border/70 bg-background/70 hover:bg-muted/60 h-11 rounded-xl px-5 text-sm font-medium backdrop-blur'
                    render={<Link to='/pricing' />}
                  >
                    {t('View Pricing')}
                  </Button>
                </>
              )}
              {docsButton}
            </div>
          </div>

          <img
            src='/brand/avatar-v2.png'
            alt=''
            aria-hidden='true'
            loading='lazy'
            className='hidden size-36 shrink-0 rounded-3xl border-4 border-white/80 object-cover shadow-[0_18px_42px_rgba(31,87,140,0.22)] sm:block lg:size-40 dark:border-white/10'
          />
        </div>
      </div>
    </section>
  )
}
