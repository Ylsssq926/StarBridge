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
import { ArrowRight, BookOpen, Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

import { useHomeSiteLinks } from '../../hooks/use-home-site-links'
import { HeroStartCard } from '../hero-start-card'

interface HeroProps {
  className?: string
  isAuthenticated?: boolean
}

const TRUST_KEYS = [
  'Alipay top-up',
  'Invoices available',
  'Test credits on request',
] as const

export function Hero(props: HeroProps) {
  const { t } = useTranslation()
  const { docsHref, docsIsExternal, baseUrl } = useHomeSiteLinks()

  const docsButton = docsIsExternal ? (
    <Button
      variant='outline'
      className='border-border/70 bg-background/70 hover:bg-muted/60 h-11 rounded-xl px-5 text-sm font-medium backdrop-blur'
      render={<a href={docsHref} target='_blank' rel='noopener noreferrer' />}
    >
      <BookOpen className='size-4' aria-hidden='true' />
      {t('Getting started guide')}
    </Button>
  ) : (
    <Button
      variant='outline'
      className='border-border/70 bg-background/70 hover:bg-muted/60 h-11 rounded-xl px-5 text-sm font-medium backdrop-blur'
      render={<Link to={docsHref} />}
    >
      <BookOpen className='size-4' aria-hidden='true' />
      {t('Getting started guide')}
    </Button>
  )

  return (
    <section className='relative z-10 overflow-hidden px-6 pt-24 pb-14 md:pt-32 md:pb-20 lg:pt-36'>
      <div
        aria-hidden='true'
        className='pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(180deg,var(--background)_0%,color-mix(in_oklch,oklch(0.95_0.035_230)_55%,var(--background))_58%,var(--background)_100%)] dark:bg-[linear-gradient(180deg,var(--background)_0%,color-mix(in_oklch,oklch(0.3_0.06_240)_35%,var(--background))_58%,var(--background)_100%)]'
      />
      <div
        aria-hidden='true'
        className='pointer-events-none absolute inset-0 -z-10 opacity-60 dark:opacity-30'
        style={{
          background: [
            'radial-gradient(ellipse 42% 40% at 12% 8%, oklch(0.86 0.1 220 / 45%) 0%, transparent 70%)',
            'radial-gradient(ellipse 38% 42% at 88% 18%, oklch(0.84 0.11 250 / 40%) 0%, transparent 72%)',
            'radial-gradient(ellipse 36% 30% at 68% 92%, oklch(0.9 0.08 90 / 28%) 0%, transparent 70%)',
          ].join(', '),
        }}
      />
      <div
        aria-hidden='true'
        className='absolute inset-0 -z-10 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_65%_55%_at_50%_25%,black_15%,transparent_100%)] bg-[size:4rem_4rem] opacity-[0.18] dark:opacity-[0.12]'
      />

      <div className='mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-10'>
        <div className='flex flex-col items-start text-left lg:col-span-6'>
          <div className='border-primary/20 bg-background/70 text-primary mb-5 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold tracking-wide shadow-xs backdrop-blur'>
            <span className='relative flex size-1.5'>
              <span className='bg-primary/60 absolute inline-flex h-full w-full animate-ping rounded-full opacity-70' />
              <span className='bg-primary relative inline-flex size-1.5 rounded-full' />
            </span>
            <span>{t('Multimodal AI Gateway')}</span>
          </div>

          <h1 className='landing-animate-fade-up text-[clamp(2.3rem,5vw,3.6rem)] leading-[1.12] font-bold tracking-[-0.03em] opacity-0'>
            {t('One key,')}
            <br />
            <span className='bg-gradient-to-r from-sky-600 via-blue-600 to-indigo-500 bg-clip-text text-transparent dark:from-sky-400 dark:via-blue-400 dark:to-indigo-300'>
              {t('all mainstream AI models')}
            </span>
          </h1>

          <p
            className='landing-animate-fade-up text-muted-foreground mt-5 max-w-xl text-[15px] leading-relaxed opacity-0 sm:text-base'
            style={{ animationDelay: '100ms' }}
          >
            {t(
              'Text, image, and video models in one place. Works with Cherry Studio, CC Switch, Claude Code, Codex CLI, and other tools you already use. Pay as you go, with balance and usage in view.'
            )}
          </p>

          <div
            className='landing-animate-fade-up mt-7 flex flex-wrap items-center gap-3 opacity-0'
            style={{ animationDelay: '170ms' }}
          >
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
                {docsButton}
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
                {docsButton}
              </>
            )}
          </div>

          <ul
            className='landing-animate-fade-up mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 opacity-0'
            style={{ animationDelay: '230ms' }}
          >
            {TRUST_KEYS.map((key) => (
              <li
                key={key}
                className='text-muted-foreground inline-flex items-center gap-1.5 text-xs font-medium sm:text-[13px]'
              >
                <span className='flex size-4 items-center justify-center rounded-full bg-sky-100 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300'>
                  <Check className='size-2.5' aria-hidden='true' />
                </span>
                {t(key)}
              </li>
            ))}
          </ul>

          <p
            className='landing-animate-fade-up text-muted-foreground/70 mt-4 max-w-xl text-xs leading-relaxed opacity-0'
            style={{ animationDelay: '280ms' }}
          >
            {t('Prices and models may update with a delay; refer to the site.')}
          </p>
        </div>

        <div
          className='landing-animate-fade-up flex w-full justify-center opacity-0 lg:col-span-6'
          style={{ animationDelay: '160ms' }}
        >
          <HeroStartCard
            docsHref={docsHref}
            docsIsExternal={docsIsExternal}
            baseUrl={baseUrl}
          />
        </div>
      </div>
    </section>
  )
}
