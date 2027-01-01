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

/** Slim header for /partner: one line of title, one lead, a few text links. */
export function PartnerHeader() {
  const { t } = useTranslation()
  return (
    <section className='border-b border-border'>
      <div className='mx-auto max-w-6xl px-6 py-12 md:py-16'>
        <p className='pp-eyebrow'>{t('Partner Program')}</p>
        <h1 className='mt-3 max-w-2xl text-3xl leading-tight font-semibold tracking-tight md:text-4xl'>
          {t(
            'Recommend StarBridge. Get paid for it, with numbers you can follow.'
          )}
        </h1>
        <p className='text-muted-foreground mt-3 max-w-2xl text-sm leading-relaxed'>
          {t(
            'Three plans, pick the one that fits the circle you already have. Every referral keeps its own record — what was earned, what is still pending, and how much is left to release.'
          )}
        </p>
        <nav
          aria-label={t('Partner Program')}
          className='mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm'
        >
          <Link
            to='/wallet'
            className='text-primary inline-flex items-center gap-1 font-medium hover:underline'
          >
            {t('Become a partner')}
            <ArrowRight className='size-4' aria-hidden />
          </Link>
          <a
            href='#plans'
            className='text-muted-foreground hover:text-foreground'
          >
            {t('Three plans')}
          </a>
          <a
            href='#posters'
            className='text-muted-foreground hover:text-foreground'
          >
            {t('5 posters')}
          </a>
          <a
            href='#how'
            className='text-muted-foreground hover:text-foreground'
          >
            {t('Four steps')}
          </a>
          <a
            href='#faq'
            className='text-muted-foreground hover:text-foreground'
          >
            {t('FAQ')}
          </a>
        </nav>
      </div>
    </section>
  )
}
