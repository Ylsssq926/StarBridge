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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PARTNER_POSTERS } from '../content'
import { PosterLightbox } from './poster-lightbox'

/**
 * The five partner-recruitment posters in an endless horizontal strip.
 * Clicking one opens a lightbox (← / → to flip).
 */
export function PartnerPosters() {
  const { t } = useTranslation()
  const [active, setActive] = useState<number | null>(null)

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

      <PosterLightbox
        posters={PARTNER_POSTERS}
        active={active}
        onActiveChange={setActive}
      />
    </section>
  )
}
