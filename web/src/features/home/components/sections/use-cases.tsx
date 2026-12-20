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
  Clapperboard,
  Code2,
  MessageSquareText,
  Puzzle,
  type LucideIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

interface UseCase {
  id: string
  icon: LucideIcon
  titleKey: string
  descKey: string
  tags: readonly string[]
}

const USE_CASES: readonly UseCase[] = [
  {
    id: 'chat',
    icon: MessageSquareText,
    titleKey: 'Chat and writing',
    descKey:
      'Pick a model in Cherry Studio or another client and start chatting.',
    tags: ['DeepSeek', 'GLM', 'Kimi', 'MiniMax'],
  },
  {
    id: 'code',
    icon: Code2,
    titleKey: 'Coding and agents',
    descKey:
      'Connect Claude Code, Codex CLI, or CC Switch and switch models with the same key.',
    tags: ['Claude', 'GPT', 'DeepSeek'],
  },
  {
    id: 'media',
    icon: Clapperboard,
    titleKey: 'Image and video',
    descKey:
      'Call image and video models through the same address and key, billed as you go.',
    tags: ['Image generation', 'Video generation'],
  },
  {
    id: 'apps',
    icon: Puzzle,
    titleKey: 'App development',
    descKey:
      'OpenAI-compatible endpoints: change the Base URL and key in your code and you are ready.',
    tags: ['/v1/chat/completions', '/v1/responses', '/v1/messages'],
  },
]

export function UseCases() {
  const { t } = useTranslation()

  return (
    <section className='relative z-10 px-6 py-16 md:py-20'>
      <div className='mx-auto max-w-6xl'>
        <div className='mb-8 max-w-2xl md:mb-10'>
          <p className='text-primary text-xs font-semibold tracking-[0.16em] uppercase'>
            {t('What you can do')}
          </p>
          <h2 className='mt-2 text-2xl leading-tight font-bold tracking-tight md:text-3xl'>
            {t('Pick by use case, not by parameters')}
          </h2>
          <p className='text-muted-foreground mt-3 text-sm leading-relaxed md:text-base'>
            {t(
              'Choose the scenario that sounds like you, then open the models that fit.'
            )}
          </p>
        </div>

        <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
          {USE_CASES.map((item) => {
            const Icon = item.icon

            return (
              <Card
                key={item.id}
                className='border-border/60 bg-card/85 h-full gap-3 rounded-2xl py-5 shadow-xs transition-all duration-300 hover:-translate-y-0.5 hover:border-sky-300/70 hover:shadow-md dark:hover:border-sky-400/30'
              >
                <div className='px-5'>
                  <div className='flex size-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-100 dark:bg-sky-400/10 dark:text-sky-300 dark:ring-sky-400/15'>
                    <Icon
                      className='size-5'
                      strokeWidth={1.75}
                      aria-hidden='true'
                    />
                  </div>
                  <h3 className='mt-4 text-base font-semibold tracking-tight'>
                    {t(item.titleKey)}
                  </h3>
                  <p className='text-muted-foreground mt-2 text-sm leading-relaxed'>
                    {t(item.descKey)}
                  </p>
                </div>

                <div className='mt-auto flex flex-1 flex-col justify-end gap-3 px-5'>
                  <div className='flex flex-wrap gap-1.5'>
                    {item.tags.map((tag) => {
                      const isLiteral =
                        tag.startsWith('/') || !tag.includes(' ')

                      return (
                        <span
                          key={tag}
                          className={cn(
                            'inline-flex max-w-full items-center truncate rounded-md border px-1.5 py-0.5 text-[11px] leading-5',
                            tag.startsWith('/')
                              ? 'border-border/60 bg-muted/40 text-muted-foreground font-mono'
                              : 'border-border/50 bg-background/70 text-muted-foreground font-medium'
                          )}
                        >
                          {isLiteral ? tag : t(tag)}
                        </span>
                      )
                    })}
                  </div>
                  <Button
                    variant='ghost'
                    size='sm'
                    className='-ml-2 w-fit px-2 text-sky-700 hover:bg-sky-50 hover:text-sky-800 dark:text-sky-300 dark:hover:bg-sky-400/10'
                    render={<Link to='/pricing' />}
                  >
                    {t('Browse models')}
                    <ArrowRight className='size-3.5' aria-hidden='true' />
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      </div>
    </section>
  )
}
