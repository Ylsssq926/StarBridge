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

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { Input } from '@/components/ui/input'
import { PosterLightbox } from '@/features/partner/components/poster-lightbox'
import { SHARE_POSTERS } from '@/features/partner/content'

interface AffiliateShareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  link: string
}

/**
 * Signed-in partner's "share with friends" panel: referral link plus three
 * user-facing pictures (what the site is, how to plug it in, how billing
 * works). Clicking a picture opens a larger view with save / prev / next.
 */
export function AffiliateShareDialog(props: AffiliateShareDialogProps) {
  const { t } = useTranslation()
  const [zoom, setZoom] = useState<number | null>(null)

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={props.onOpenChange}
        title={t('Share with friends')}
        description={t(
          'Send your link to friends. New sign-ups through it bind to you automatically.'
        )}
        contentClassName='sm:max-w-3xl'
      >
        <div className='grid gap-4'>
          <div className='flex min-w-0 items-center gap-2'>
            <Input
              aria-label={t('Referral link')}
              value={props.link}
              readOnly
              className='bg-background/70 h-9 min-w-0 flex-1 font-mono text-xs'
            />
            <CopyButton
              value={props.link}
              variant='outline'
              className='bg-background size-9'
              iconClassName='size-4'
              tooltip={t('Copy referral link')}
              aria-label={t('Copy referral link')}
            />
          </div>

          <div className='grid gap-2'>
            <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1'>
              <p className='text-sm font-medium'>
                {t('Pictures to send with your link')}
              </p>
              <p className='text-muted-foreground text-xs'>
                {t('Tap a picture to enlarge · long-press to save')}
              </p>
            </div>
            <div className='grid grid-cols-3 gap-2 sm:gap-3'>
              {SHARE_POSTERS.map((poster, index) => (
                <button
                  key={poster.id}
                  type='button'
                  onClick={() => setZoom(index)}
                  className='group block cursor-zoom-in text-left'
                >
                  <img
                    src={poster.src}
                    alt={t(poster.altKey)}
                    loading='lazy'
                    width={1080}
                    height={1440}
                    className='aspect-[3/4] w-full rounded-lg border object-cover transition-transform duration-200 group-hover:-translate-y-0.5'
                  />
                  <span className='text-muted-foreground mt-1.5 block text-xs leading-snug'>
                    {t(poster.titleKey)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </Dialog>

      <PosterLightbox
        posters={SHARE_POSTERS}
        active={zoom}
        onActiveChange={setZoom}
      />
    </>
  )
}
