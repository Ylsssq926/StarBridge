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
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type PosterItem = {
  id: string
  src: string
  titleKey: string
  altKey: string
}

interface PosterLightboxProps {
  posters: PosterItem[]
  active: number | null
  onActiveChange: (index: number | null) => void
}

/**
 * Shared enlarged view for the recruitment posters (`/partner`, wallet) and
 * the user-facing share pictures (share dialog): prev / next / save, ← → keys.
 */
export function PosterLightbox(props: PosterLightboxProps) {
  const { t } = useTranslation()
  const count = props.posters.length

  const step = useCallback(
    (delta: number) => {
      if (props.active == null || count === 0) return
      props.onActiveChange((props.active + delta + count) % count)
    },
    [count, props]
  )

  useEffect(() => {
    if (props.active == null) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') step(1)
      if (event.key === 'ArrowLeft') step(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props.active, step])

  if (props.active == null) return null
  const current = props.posters[props.active]
  if (!current) return null

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onActiveChange(null)
      }}
      title={t(current.titleKey)}
      description={t('Poster {{index}} of {{total}}', {
        index: props.active + 1,
        total: count,
      })}
      contentClassName='sm:max-w-2xl'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => step(-1)}
          >
            <ChevronLeft className='size-4' aria-hidden />
            {t('Previous poster')}
          </Button>
          <a
            href={current.src}
            download
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            <Download className='size-4' aria-hidden />
            {t('Save picture')}
          </a>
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
        width={1080}
        height={1440}
        className='mx-auto max-h-[70vh] w-auto rounded-lg object-contain'
      />
    </Dialog>
  )
}
