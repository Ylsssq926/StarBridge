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
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'

import { PARTNER_POSTERS } from '../content'

/**
 * The five partner-recruitment posters in an endless horizontal strip.
 * Clicking one opens a lightbox (← / → to flip).
 */
export function PartnerPosters() {
  const { t } = useTranslation()
  const [active, setActive] = useState<number | null>(null)

  const step = useCallback((delta: number) => {
    setActive((current) =>
      current == null
        ? current
        : (current + delta + PARTNER_POSTERS.length) % PARTNER_POSTERS.length
    )
  }, [])

  useEffect(() => {
    if (active == null) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') step(1)
      if (event.key === 'ArrowLeft') step(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, step])

  const current = active == null ? null : PARTNER_POSTERS[active]

  return (
    <section
      id='posters'
      className='scroll-mt-20 border-b border-[var(--pp-border)] py-16 md:py-24'
    >
      <div className='mx-auto max-w-6xl px-6'>
        <p className='pp-eyebrow'>02 · {t('Posters')}</p>
        <h2 className='pp-h2 mt-3'>
          {t('Five posters for the partner program.')}
        </h2>
        <p className='pp-lead mt-3 max-w-2xl'>
          {t('Click any poster to see it larger.')}
        </p>

        <div className='pp-marquee mt-10 overflow-hidden'>
          <div className='pp-marquee-track flex w-max'>
            {[0, 1].map((copy) => (
              <div key={copy} className='flex shrink-0 gap-4 pr-4'>
                {PARTNER_POSTERS.map((poster, index) => (
                  <button
                    key={`${copy}-${poster.id}`}
                    type='button'
                    tabIndex={copy === 1 ? -1 : undefined}
                    aria-hidden={copy === 1 ? true : undefined}
                    onClick={() => setActive(index)}
                    className='group block w-48 shrink-0 cursor-zoom-in text-left'
                  >
                    <img
                      src={poster.src}
                      alt={t(poster.altKey)}
                      loading='lazy'
                      width={960}
                      height={1280}
                      className='pp-poster aspect-[3/4] w-full object-cover transition-transform duration-200 group-hover:-translate-y-1'
                    />
                    <span className='mt-2 block text-xs text-[var(--pp-muted)]'>
                      {t(poster.titleKey)}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      {current ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setActive(null)
          }}
          title={t(current.titleKey)}
          description={t('Poster {{index}} of {{total}}', {
            index: (active ?? 0) + 1,
            total: PARTNER_POSTERS.length,
          })}
          contentClassName='sm:max-w-2xl'
          footer={
            <div className='flex w-full items-center justify-between gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => step(-1)}
              >
                <ChevronLeft className='size-4' aria-hidden />
                {t('Previous poster')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => step(1)}
              >
                {t('Next poster')}
                <ChevronRight className='size-4' aria-hidden />
              </Button>
            </div>
          }
        >
          <img
            src={current.src}
            alt={t(current.altKey)}
            width={960}
            height={1280}
            className='mx-auto max-h-[70vh] w-auto rounded-lg object-contain'
          />
        </Dialog>
      ) : null}
    </section>
  )
}
