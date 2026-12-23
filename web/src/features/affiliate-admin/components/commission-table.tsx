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
import type { PaginationState } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

import { getCommissions } from '../api'
import { cny, modeName } from '../lib/plan-form'
import type { Commission } from '../types'

export function CommissionTable() {
  const { t, i18n } = useTranslation()
  const [partnerId, setPartnerId] = useState('')
  const [status, setStatus] = useState('')
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 })
  const query = useQuery({
    queryKey: ['affiliate', 'admin', 'commissions', partnerId, status, pagination.pageIndex, pagination.pageSize],
    queryFn: () => getCommissions({
      p: pagination.pageIndex + 1,
      page_size: pagination.pageSize,
      partner_id: partnerId ? Number(partnerId) : undefined,
      status: status || undefined,
    }),
    placeholderData: (previous) => previous,
  })
  const columns = [
    { id: 'partner', header: t('Partner'), cell: (ctx: { row: { original: Commission } }) => `#${ctx.row.original.partner_id ?? '—'}` },
    { id: 'invitee', header: t('Invitee ID'), cell: (ctx: { row: { original: Commission } }) => `#${ctx.row.original.invitee_id ?? '—'}` },
    { id: 'mode', header: t('Rule'), cell: (ctx: { row: { original: Commission } }) => modeName(ctx.row.original.mode, t) },
    { id: 'status', header: t('Status'), cell: (ctx: { row: { original: Commission } }) => <Badge variant='secondary'>{t(ctx.row.original.status)}</Badge> },
    { id: 'basis', header: t('Basis'), cell: (ctx: { row: { original: Commission } }) => {
      const row = ctx.row.original
      if (row.cash_basis_fen != null) return cny(row.cash_basis_fen, i18n.language)
      if (row.face_value_fen != null) return cny(row.face_value_fen, i18n.language)
      return '—'
    } },
    { id: 'amount', header: t('Reward'), cell: (ctx: { row: { original: Commission } }) => cny(ctx.row.original.target_reward_fen, i18n.language) },
    { id: 'budget', header: t('Budget cut'), cell: (ctx: { row: { original: Commission } }) => cny(ctx.row.original.budget_truncated_fen ?? 0, i18n.language) },
    { id: 'reason', header: t('Reason'), cell: (ctx: { row: { original: Commission } }) => ctx.row.original.blocked_reason ? t(ctx.row.original.blocked_reason) : '—' },
  ]
  const { table } = useDataTable({ data: query.data?.items??[], columns, manualPagination: true, totalCount: query.data?.total??0, pagination, onPaginationChange: setPagination })
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  if (!query.data) return <LoadingState />
  return (
    <div className='grid gap-3'>
      <div className='flex flex-wrap items-end gap-2'>
        <label className='grid gap-1 text-sm'><span>{t('Partner ID')}</span><Input value={partnerId} inputMode='numeric' onChange={(event) => { setPartnerId(event.target.value); setPagination((value) => ({ ...value, pageIndex: 0 })) }} /></label>
        <label className='grid gap-1 text-sm'><span>{t('Status')}</span><Input value={status} onChange={(event) => { setStatus(event.target.value); setPagination((value) => ({ ...value, pageIndex: 0 })) }} /></label>
        <Button variant='outline' onClick={() => { setPartnerId(''); setStatus(''); setPagination((value) => ({ ...value, pageIndex: 0 })) }}>{t('Clear')}</Button>
      </div>
      <DataTablePage table={table} columns={columns} isFetching={query.isFetching} hideMobile emptyTitle={t('No commissions found')} emptyDescription={t('Commission records will appear after eligible funding or paid usage is confirmed.')} />
    </div>
  )
}
