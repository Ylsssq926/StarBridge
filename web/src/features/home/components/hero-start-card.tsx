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

import { CopyButton } from '@/components/copy-button'

interface HeroStartCardProps {
  docsHref: string
  docsIsExternal: boolean
  baseUrl: string
}

const START_STEP_KEYS = [
  [
    'Sign up and sign in',
    'Use your email verification code and set a password.',
  ],
  [
    'Create API Key',
    'Open API Keys in the console, create a key, and pick a group.',
  ],
  [
    'Connect your tool',
    'Fill in the Base URL and key, or try once in Playground.',
  ],
] as const

export function HeroStartCard(props: HeroStartCardProps) {
  const { t } = useTranslation()

  return (
    <div className='relative mx-auto w-full max-w-lg'>
      <div
        aria-hidden='true'
        className='pointer-events-none absolute -inset-6 -z-10 rounded-[2.5rem] bg-[radial-gradient(ellipse_at_top_right,rgba(56,189,248,0.22),transparent_62%),radial-gradient(ellipse_at_bottom_left,rgba(59,130,246,0.16),transparent_58%)] blur-2xl dark:opacity-40'
      />

      <div className='border-border/70 bg-card/95 relative overflow-hidden rounded-3xl border p-5 shadow-[0_26px_70px_-38px_rgba(14,116,144,0.45)] backdrop-blur sm:p-6 dark:shadow-[0_26px_70px_-30px_rgba(0,0,0,0.75)]'>
        <div
          aria-hidden='true'
          className='pointer-events-none absolute -top-24 -right-16 size-48 rounded-full bg-sky-200/35 blur-3xl dark:bg-sky-500/10'
        />

        <div className='relative flex items-start justify-between gap-4'>
          <div className='min-w-0'>
            <p className='text-xs font-semibold tracking-[0.16em] text-sky-700 uppercase dark:text-sky-300'>
              {t('Start in three steps')}
            </p>
            <h2 className='mt-1.5 text-lg font-semibold tracking-tight sm:text-xl'>
              {t('First time here? Start here')}
            </h2>
          </div>
          <img
            src='/brand/avatar-v2.png'
            alt=''
            aria-hidden='true'
            loading='lazy'
            className='size-14 shrink-0 rounded-2xl border border-white/80 object-cover shadow-sm sm:size-16 dark:border-white/10'
          />
        </div>

        <ol className='relative mt-5 space-y-4'>
          {START_STEP_KEYS.map(([title, description], index) => (
            <li key={title} className='flex items-start gap-3'>
              <span className='mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-sky-100 text-xs font-semibold text-sky-700 ring-1 ring-sky-200/70 dark:bg-sky-400/10 dark:text-sky-300 dark:ring-sky-400/20'>
                {index + 1}
              </span>
              <div className='min-w-0'>
                <p className='text-sm font-medium'>{t(title)}</p>
                <p className='text-muted-foreground mt-0.5 text-xs leading-relaxed'>
                  {t(description)}
                </p>
              </div>
            </li>
          ))}
        </ol>

        <div className='border-border/60 bg-muted/30 mt-5 rounded-2xl border p-3'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-[11px] font-semibold tracking-wider uppercase'>
              Base URL
            </span>
            <span className='text-muted-foreground/70 text-[11px]'>
              {t('OpenAI Compatible')}
            </span>
          </div>
          <div className='mt-1.5 flex items-center justify-between gap-2'>
            <code className='min-w-0 truncate font-mono text-xs'>
              {props.baseUrl}
            </code>
            <CopyButton
              value={props.baseUrl}
              size='sm'
              variant='ghost'
              className='h-6 gap-1 px-1.5 text-[11px]'
              iconClassName='size-3'
              tooltip={t('Copy Base URL')}
              successTooltip={t('Copied!')}
              aria-label={t('Copy Base URL')}
            >
              {t('Copy')}
            </CopyButton>
          </div>
        </div>

        <div className='relative mt-4 flex flex-wrap items-center justify-between gap-3'>
          <p className='text-muted-foreground text-xs leading-relaxed'>
            {t('Not sure where to click? The guide walks you through it.')}
          </p>
          {props.docsIsExternal ? (
            <a
              href={props.docsHref}
              target='_blank'
              rel='noopener noreferrer'
              className='inline-flex items-center gap-1 text-xs font-medium text-sky-700 transition-colors hover:text-sky-800 dark:text-sky-300 dark:hover:text-sky-200'
            >
              <BookOpen className='size-3.5' aria-hidden='true' />
              {t('Getting started guide')}
              <ArrowRight className='size-3.5' aria-hidden='true' />
            </a>
          ) : (
            <Link
              to={props.docsHref}
              className='inline-flex items-center gap-1 text-xs font-medium text-sky-700 transition-colors hover:text-sky-800 dark:text-sky-300 dark:hover:text-sky-200'
            >
              <BookOpen className='size-3.5' aria-hidden='true' />
              {t('Getting started guide')}
              <ArrowRight className='size-3.5' aria-hidden='true' />
            </Link>
          )}
        </div>
      </div>
    </div>
  )
}
