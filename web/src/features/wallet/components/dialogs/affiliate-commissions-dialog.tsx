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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cny, modeName } from '@/features/affiliate-admin/lib/plan-form'

import { getAffiliateCommissions } from '../../api'

export function AffiliateCommissionsDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['affiliate', 'self', 'commissions', page],
    queryFn: async () =>
      requireServerSuccess(await getAffiliateCommissions(page, 20)).data,
    enabled: props.open,
    placeholderData: (previous) => previous,
    meta: { errorToast: false },
  })
  const items = query.data?.items ?? []
  const total = query.data?.total ?? items.length
  const totalPages = Math.max(1, Math.ceil(total / 20))

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Commissions')}
      description={t('Your own affiliate records. Amounts are commission rewards, not cash withdrawals.')}
      contentClassName='sm:max-w-xl'
      footer={
        <Button variant='outline' onClick={() => props.onOpenChange(false)}>
          {t('Close')}
        </Button>
      }
    >
      {query.isLoading ? <LoadingState /> : null}
      {query.isError ? (
        <ErrorState onRetry={() => void query.refetch()} />
      ) : null}
      {!query.isLoading && !query.isError && items.length === 0 ? (
        <p className='p-6 text-center text-sm text-muted-foreground'>
          {t('No commissions yet')}
        </p>
      ) : null}
      {!query.isLoading && !query.isError && items.length > 0 ? (
        <ul className='grid gap-2'>
          {items.map((record) => (
            <li
              key={record.id}
              className='grid grid-cols-[1fr_auto] gap-2 rounded-lg border p-3'
            >
              <div className='min-w-0'>
                <div className='font-medium'>
                  {modeName(record.mode, t)} · #{record.id}
                </div>
                <div className='text-xs text-muted-foreground'>
                  {record.budget_month}
                </div>
              </div>
              <div className='text-end'>
                <Badge variant='secondary'>{t(record.status)}</Badge>
                <div className='mt-1 font-semibold tabular-nums'>
                  {cny(record.target_reward_fen, i18n.language)}
                </div>
              </div>
              {record.blocked_reason ? (
                <p className='col-span-full text-xs text-muted-foreground'>
                  {t(record.blocked_reason)}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {totalPages > 1 ? (
        <div className='flex items-center justify-between gap-2 pt-1'>
          <Button
            size='sm'
            variant='outline'
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            {t('Previous')}
          </Button>
          <span className='text-xs text-muted-foreground'>
            {t('Page {{current}} of {{total}}', { current: page, total: totalPages })}
          </span>
          <Button
            size='sm'
            variant='outline'
            disabled={page >= totalPages}
            onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
          >
            {t('Next')}
          </Button>
        </div>
      ) : null}
    </Dialog>
  )
}
