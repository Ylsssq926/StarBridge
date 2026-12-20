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
import { Link } from '@tanstack/react-router'
import { ArrowRight, BookOpen, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import { RichContent } from '@/components/rich-content'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useStatus } from '@/hooks/use-status'
import { isHttpUrl, isLikelyHtml } from '@/lib/content-format'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getAboutContent } from './api'

function DefaultAboutContent() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const docsHref =
    (status?.docs_link as string | undefined)?.trim() ||
    '/brand/quickstart.html'
  const docsIsExternal = /^https?:\/\//i.test(docsHref)

  return (
    <div className='mx-auto max-w-4xl py-8 md:py-12'>
      <div className='max-w-2xl'>
        <p className='text-primary text-xs font-semibold tracking-[0.16em] uppercase'>
          {t('About')}
        </p>
        <h1 className='mt-2 text-3xl leading-tight font-bold tracking-tight md:text-4xl'>
          {t('About StarBridge')}
        </h1>
        <p className='text-muted-foreground mt-4 text-base leading-relaxed'>
          {t(
            'StarBridge is a multimodal AI gateway that connects text, image, and video models behind one address and one API key.'
          )}
        </p>
      </div>

      <div className='mt-5 flex flex-wrap gap-2'>
        <Badge variant='secondary'>{t('One key, all modalities')}</Badge>
        <Badge variant='secondary'>{t('Invoices available')}</Badge>
        <Badge variant='secondary'>{t('Test credits on request')}</Badge>
      </div>

      <div className='border-border/60 bg-muted/20 mt-8 flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-4 sm:px-5'>
        <Button
          className='h-10 rounded-xl px-4'
          render={<Link to='/pricing' />}
        >
          {t('View Pricing')}
          <ArrowRight className='size-3.5' aria-hidden='true' />
        </Button>
        <Button
          variant='outline'
          className='h-10 rounded-xl px-4'
          render={<Link to='/sign-up' />}
        >
          {t('Sign up and get started')}
        </Button>
        {docsIsExternal ? (
          <Button
            variant='ghost'
            className='h-10 rounded-xl px-3'
            render={
              <a href={docsHref} target='_blank' rel='noopener noreferrer' />
            }
          >
            <BookOpen className='size-4' aria-hidden='true' />
            {t('Getting started guide')}
          </Button>
        ) : (
          <Button
            variant='ghost'
            className='h-10 rounded-xl px-3'
            render={<Link to={docsHref} />}
          >
            <BookOpen className='size-4' aria-hidden='true' />
            {t('Getting started guide')}
          </Button>
        )}
        <span className='text-muted-foreground inline-flex items-center gap-1.5 text-xs'>
          <Info className='size-3.5' aria-hidden='true' />
          {t('Prices and models may update with a delay; refer to the site.')}
        </span>
      </div>
    </div>
  )
}

export function About() {
  const { t } = useTranslation()
  const { data, isLoading } = useQuery({
    queryKey: ['about-content'],
    queryFn: async () => requireServerSuccess(await getAboutContent()),
  })

  const rawContent = data?.data?.trim() ?? ''
  const hasContent = rawContent.length > 0
  const isUrl = hasContent && isHttpUrl(rawContent)
  const contentIsHtml = hasContent && isLikelyHtml(rawContent)

  if (isLoading) {
    return (
      <PublicLayout>
        <div className='mx-auto flex max-w-4xl flex-col gap-4 py-12'>
          <Skeleton className='h-8 w-[45%]' />
          <Skeleton className='h-4 w-full' />
          <Skeleton className='h-4 w-[90%]' />
          <Skeleton className='h-4 w-[80%]' />
        </div>
      </PublicLayout>
    )
  }

  if (!hasContent) {
    return (
      <PublicLayout>
        <DefaultAboutContent />
      </PublicLayout>
    )
  }

  if (isUrl) {
    return (
      <PublicLayout showMainContainer={false}>
        <iframe
          src={rawContent}
          className='h-[calc(100vh-3.5rem)] w-full border-0'
          title={t('About')}
          sandbox='allow-forms allow-popups allow-popups-to-escape-sandbox allow-scripts'
        />
      </PublicLayout>
    )
  }

  if (contentIsHtml) {
    return (
      <PublicLayout showMainContainer={false}>
        <RichContent
          mode='html'
          htmlVariant='isolated'
          content={rawContent}
          className='prose-neutral dark:prose-invert max-w-none'
        />
      </PublicLayout>
    )
  }

  return (
    <PublicLayout>
      <div className='mx-auto max-w-6xl px-4 py-8'>
        <RichContent
          mode='markdown'
          content={rawContent}
          className='prose-neutral dark:prose-invert max-w-none'
        />
      </div>
    </PublicLayout>
  )
}
