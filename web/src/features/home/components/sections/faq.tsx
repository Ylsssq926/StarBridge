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

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'

import { useHomeSiteLinks } from '../../hooks/use-home-site-links'

const FAQ_ITEMS: ReadonlyArray<{ questionKey: string; answerKey: string }> = [
  {
    questionKey: 'Never written code before. Can I still use it?',
    answerKey:
      'Yes. Use a client like Cherry Studio and fill in the Base URL and API key to get started.',
  },
  {
    questionKey: 'What is an API key?',
    answerKey:
      'Think of it as the key that lets your tools call models. Create one in the console, copy it into your client or code, and never share it publicly.',
  },
  {
    questionKey: 'What is a group, and how do I choose one?',
    answerKey:
      'A group decides which models a key can use and the billing ratio applied to them. Pick one by use case when creating a key, or check the getting started guide if you are unsure.',
  },
  {
    questionKey: 'How do I top up, and how long does it take?',
    answerKey:
      'Open Wallet after signing in and pay with Alipay. Arrival can take 1 to 2 minutes, and the page refreshes automatically. Please do not pay twice.',
  },
  {
    questionKey: 'Can I get an invoice or test credits first?',
    answerKey:
      'Invoices are available. If you plan to use a larger volume, ask about test credits first to check model quality, cache, and speed before scaling up.',
  },
]

export function FAQ() {
  const { t } = useTranslation()
  const { docsHref, docsIsExternal } = useHomeSiteLinks()

  const docsButton = docsIsExternal ? (
    <Button
      variant='link'
      className='h-auto p-0 text-sm'
      render={<a href={docsHref} target='_blank' rel='noopener noreferrer' />}
    >
      <BookOpen className='size-4' aria-hidden='true' />
      {t('Getting started guide')}
      <ArrowRight className='size-3.5' aria-hidden='true' />
    </Button>
  ) : (
    <Button
      variant='link'
      className='h-auto p-0 text-sm'
      render={<Link to={docsHref} />}
    >
      <BookOpen className='size-4' aria-hidden='true' />
      {t('Getting started guide')}
      <ArrowRight className='size-3.5' aria-hidden='true' />
    </Button>
  )

  return (
    <section className='relative z-10 px-6 py-16 md:py-20'>
      <div className='mx-auto grid max-w-6xl gap-8 lg:grid-cols-12 lg:gap-12'>
        <div className='lg:col-span-4'>
          <p className='text-primary text-xs font-semibold tracking-[0.16em] uppercase'>
            {t('FAQ')}
          </p>
          <h2 className='mt-2 text-2xl leading-tight font-bold tracking-tight md:text-3xl'>
            {t('Questions new users often ask')}
          </h2>
          <p className='text-muted-foreground mt-3 text-sm leading-relaxed'>
            {t(
              'Short answers to the things people ask before their first call.'
            )}
          </p>
          <div className='mt-4'>{docsButton}</div>
        </div>

        <div className='lg:col-span-8'>
          <Accordion className='border-border/60 bg-card/75 rounded-2xl border px-4 sm:px-5'>
            {FAQ_ITEMS.map((item, index) => (
              <AccordionItem
                key={item.questionKey}
                value={`faq-${index}`}
                className='border-border/50 last:border-b-0'
              >
                <AccordionTrigger className='py-4 text-sm font-medium hover:no-underline sm:text-[15px]'>
                  {t(item.questionKey)}
                </AccordionTrigger>
                <AccordionContent className='text-muted-foreground text-sm leading-relaxed'>
                  <p>{t(item.answerKey)}</p>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </div>
    </section>
  )
}
