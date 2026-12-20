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
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'
import { useSystemConfig } from '@/hooks/use-system-config'

type AuthLayoutProps = {
  children: React.ReactNode
}

export function AuthLayout({ children }: AuthLayoutProps) {
  const { t } = useTranslation()
  const { systemName, logo, loading } = useSystemConfig()

  const brandMark = loading ? (
    <Skeleton className='h-9 w-9 shrink-0 rounded-full' />
  ) : (
    <img
      src={logo}
      alt={t('Logo')}
      className='h-9 w-9 shrink-0 rounded-full object-cover'
    />
  )
  const brandName = loading ? (
    <Skeleton className='h-6 w-24' />
  ) : (
    <div className='text-xl font-semibold tracking-tight'>{systemName}</div>
  )

  return (
    <div className='relative grid min-h-svh w-full max-w-none lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]'>
      <aside className='relative hidden overflow-hidden bg-[linear-gradient(155deg,#feffff_0%,#f5faff_52%,#e7f3ff_100%)] lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16'>
        <div
          aria-hidden='true'
          className='pointer-events-none absolute -top-28 -right-28 size-[440px] rounded-full bg-[radial-gradient(circle,rgba(59,130,196,0.18)_0%,rgba(59,130,196,0.04)_48%,transparent_70%)]'
        />
        <div
          aria-hidden='true'
          className='pointer-events-none absolute -bottom-28 -left-24 size-[380px] rounded-full bg-[radial-gradient(circle,rgba(59,130,196,0.12)_0%,transparent_70%)]'
        />

        <Link
          to='/'
          className='relative z-10 flex items-center gap-2.5 transition-opacity hover:opacity-80'
        >
          {brandMark}
          {brandName}
        </Link>

        <div className='relative z-10 my-auto flex flex-col items-start gap-6 py-8'>
          <div className='space-y-3'>
            <p className='text-primary text-xs font-bold tracking-[0.18em]'>
              {t('Multimodal AI Gateway')}
            </p>
            <h1 className='text-foreground max-w-md text-4xl leading-tight font-bold tracking-[-0.03em] xl:text-[2.6rem]'>
              {t('One key, all modalities')}
            </h1>
            <p className='text-muted-foreground max-w-sm text-base leading-relaxed'>
              {t('Text, image and video models in one place.')}
            </p>
          </div>

          <ul className='text-foreground/85 space-y-3 text-sm font-medium'>
            <li className='flex items-center gap-2.5'>
              <span className='bg-primary size-1.5 shrink-0 rounded-full' />
              {t('Domestic models from 0.2×')}
            </li>
            <li className='flex items-center gap-2.5'>
              <span className='bg-primary size-1.5 shrink-0 rounded-full' />
              {t('Fast first token and prompt caching')}
            </li>
            <li className='flex items-center gap-2.5'>
              <span className='bg-primary size-1.5 shrink-0 rounded-full' />
              {t('Invoices and volume test credits available')}
            </li>
          </ul>

          <img
            src='/brand/avatar-v2.png'
            alt=''
            aria-hidden='true'
            loading='lazy'
            className='mx-auto mt-1 w-44 rounded-full border-4 border-white shadow-[0_18px_42px_rgba(31,87,140,0.18)] xl:w-52'
          />
        </div>

        <p className='text-muted-foreground/70 relative z-10 text-xs leading-relaxed'>
          {t('Prices and models may update with a delay; refer to the site.')}
        </p>
      </aside>

      <div className='bg-background relative flex min-h-svh flex-col'>
        <Link
          to='/'
          className='absolute top-4 left-4 z-10 flex items-center gap-2 transition-opacity hover:opacity-80 sm:top-8 sm:left-8 lg:hidden'
        >
          <div className='relative h-8 w-8 shrink-0'>
            {loading ? (
              <Skeleton className='absolute inset-0 rounded-full' />
            ) : (
              <img
                src={logo}
                alt={t('Logo')}
                className='h-8 w-8 rounded-full object-cover'
              />
            )}
          </div>
          {loading ? (
            <Skeleton className='h-6 w-24' />
          ) : (
            <h1 className='text-xl font-medium'>{systemName}</h1>
          )}
        </Link>
        <div className='container flex flex-1 items-center pt-16 sm:pt-0'>
          <div className='mx-auto flex w-full flex-col justify-center space-y-2 px-4 py-8 sm:w-[480px] sm:p-8'>
            {children}
          </div>
        </div>
      </div>
    </div>
  )
}
