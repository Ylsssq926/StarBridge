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
import { AlertCircle, ArrowRight, BookOpen, CheckCircle2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

import { useHomeSiteLinks } from '../../hooks/use-home-site-links'

interface QuickStartProps {
  isAuthenticated?: boolean
}

const CHECKS = [
  'Make sure the Base URL ends with /v1 and the API key is copied completely.',
  'The model you pick must be available in the key group.',
  'Check invocation logs in Usage Logs for the specific error.',
] as const

export function QuickStart(props: QuickStartProps) {
  const { t } = useTranslation()
  const { docsHref, docsIsExternal } = useHomeSiteLinks()

  const steps = [
    {
      num: '01',
      title: t('Sign up and sign in'),
      desc: t(
        'Create an account with your email verification code, then sign in.'
      ),
      to: props.isAuthenticated ? '/dashboard' : '/sign-up',
      action: props.isAuthenticated
        ? t('Go to Dashboard')
        : t('Sign up and get started'),
    },
    {
      num: '02',
      title: t('Create API Key'),
      desc: t(
        'Open API Keys, create a key, and choose a group. The group decides which models you can call and the billing ratio.'
      ),
      to: '/keys',
      action: t('API Keys'),
    },
    {
      num: '03',
      title: t('Connect your tool'),
      desc: t(
        'Copy the Base URL and key into your client, or try once in Playground.'
      ),
      to: '/playground',
      action: t('Playground'),
    },
  ] as const

  const docsButton = docsIsExternal ? (
    <Button
      variant='outline'
      className='rounded-xl'
      render={<a href={docsHref} target='_blank' rel='noopener noreferrer' />}
    >
      <BookOpen className='size-4' aria-hidden='true' />
      {t('Getting started guide')}
    </Button>
  ) : (
    <Button
      variant='outline'
      className='rounded-xl'
      render={<Link to={docsHref} />}
    >
      <BookOpen className='size-4' aria-hidden='true' />
      {t('Getting started guide')}
    </Button>
  )

  return (
    <section className='border-border/50 bg-muted/20 relative z-10 border-y px-6 py-16 md:py-20'>
      <div className='mx-auto max-w-6xl'>
        <div className='flex flex-wrap items-end justify-between gap-4'>
          <div className='max-w-2xl'>
            <p className='text-primary text-xs font-semibold tracking-[0.16em] uppercase'>
              {t('Quick start')}
            </p>
            <h2 className='mt-2 text-2xl leading-tight font-bold tracking-tight md:text-3xl'>
              {t('First time here? Follow these three steps')}
            </h2>
          </div>
          {docsButton}
        </div>

        <ol className='mt-8 grid gap-4 md:grid-cols-3'>
          {steps.map((step) => (
            <li key={step.num}>
              <Card className='border-border/60 bg-card h-full gap-3 rounded-2xl py-5 shadow-xs'>
                <div className='flex h-full flex-col px-5'>
                  <span className='text-primary/80 font-mono text-xs font-semibold tracking-wider'>
                    {step.num}
                  </span>
                  <h3 className='mt-1 text-base font-semibold tracking-tight'>
                    {step.title}
                  </h3>
                  <p className='text-muted-foreground mt-2 text-sm leading-relaxed'>
                    {step.desc}
                  </p>
                  <Button
                    variant='ghost'
                    size='sm'
                    className='mt-auto -ml-2 w-fit self-start px-2 text-sky-700 hover:bg-sky-50 hover:text-sky-800 dark:text-sky-300 dark:hover:bg-sky-400/10'
                    render={<Link to={step.to} />}
                  >
                    {step.action}
                    <ArrowRight className='size-3.5' aria-hidden='true' />
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ol>

        <div className='mt-5 rounded-2xl border border-sky-200/70 bg-sky-50/60 px-4 py-4 sm:px-5 dark:border-sky-400/15 dark:bg-sky-400/5'>
          <div className='flex items-start gap-3'>
            <AlertCircle
              className='mt-0.5 size-4 shrink-0 text-sky-700 dark:text-sky-300'
              aria-hidden='true'
            />
            <div className='min-w-0'>
              <p className='text-sm font-semibold'>
                {t('Stuck on the first call?')}
              </p>
              <ul className='mt-2 grid gap-1.5 md:grid-cols-3'>
                {CHECKS.map((check) => (
                  <li
                    key={check}
                    className='text-muted-foreground flex items-start gap-1.5 text-xs leading-relaxed'
                  >
                    <CheckCircle2
                      className='mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400'
                      aria-hidden='true'
                    />
                    <span>{t(check)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
