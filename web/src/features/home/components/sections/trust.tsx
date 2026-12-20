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
import {
  FileText,
  Gauge,
  KeyRound,
  Layers,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

const REASONS: ReadonlyArray<{
  id: string
  icon: LucideIcon
  titleKey: string
  descKey: string
}> = [
  {
    id: 'speed',
    icon: Gauge,
    titleKey: 'Streaming and cache pricing',
    descKey:
      'Responses stream back as they are generated. Models with cache pricing charge less for repeated context.',
  },
  {
    id: 'modality',
    icon: Layers,
    titleKey: 'One key, all modalities',
    descKey: 'Text, image, and video models share one address and one key.',
  },
  {
    id: 'tools',
    icon: KeyRound,
    titleKey: 'Works with common tools',
    descKey:
      'Cherry Studio, CC Switch, Claude Code, Codex CLI, and OpenAI-compatible clients.',
  },
  {
    id: 'billing',
    icon: FileText,
    titleKey: 'Invoices and test credits',
    descKey:
      'Invoices are available. Ask about test credits before scaling up.',
  },
]

export function Trust() {
  const { t } = useTranslation()

  return (
    <section className='border-border/50 bg-muted/15 relative z-10 border-y px-6 py-16 md:py-20'>
      <div className='mx-auto max-w-6xl'>
        <div className='max-w-2xl'>
          <p className='text-primary inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.16em] uppercase'>
            <Sparkles className='size-3.5' aria-hidden='true' />
            {t('Why StarBridge')}
          </p>
          <h2 className='mt-2 text-2xl leading-tight font-bold tracking-tight md:text-3xl'>
            {t('A smoother way to use AI models')}
          </h2>
          <p className='text-muted-foreground mt-3 text-sm leading-relaxed md:text-base'>
            {t('A few things you will notice from the first call.')}
          </p>
        </div>

        <div className='mt-8 grid gap-4 sm:grid-cols-2'>
          {REASONS.map((reason) => {
            const Icon = reason.icon

            return (
              <div
                key={reason.id}
                className='border-border/60 bg-card/80 flex items-start gap-4 rounded-2xl border p-5 shadow-xs'
              >
                <span className='flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-100 dark:bg-sky-400/10 dark:text-sky-300 dark:ring-sky-400/15'>
                  <Icon
                    className='size-5'
                    strokeWidth={1.75}
                    aria-hidden='true'
                  />
                </span>
                <div className='min-w-0'>
                  <h3 className='text-sm font-semibold sm:text-[15px]'>
                    {t(reason.titleKey)}
                  </h3>
                  <p className='text-muted-foreground mt-1.5 text-sm leading-relaxed'>
                    {t(reason.descKey)}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
