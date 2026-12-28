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
import { formatNumber } from '@/lib/format'

import { getPartners, plansQuery } from '../api'
import { allowedPlans, cny, selectable, statusName } from '../lib/plan-form'
import type { AffiliatePartner, AffiliatePlanVersion } from '../types'
import { PartnerDialog } from './partner-dialog'

export function PartnersTable(props: { onGoToPlans: () => void }) {
  const { t, i18n } = useTranslation()
  const [editing, setEditing] = useState<AffiliatePartner | 'new'>()
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 })
  const [now] = useState(() => Math.floor(Date.now() / 1000))
  const partners = useQuery({
    queryKey: ['affiliate', 'admin', 'partners', pagination.pageIndex, pagination.pageSize],
    queryFn: () => getPartners({ p: pagination.pageIndex + 1, page_size: pagination.pageSize }),
    placeholderData: (previous) => previous,
  })
  const plans = useQuery(plansQuery)
  const planList = (plans.data ?? []) as AffiliatePlanVersion[]
  const hasSelectablePlan = planList.some((plan) => selectable(plan, now))

  const columns = [
    { id: 'user', header: t('User'), cell: (ctx: { row: { original: AffiliatePartner } }) => {
      const user = ctx.row.original
      return (
        <div className='grid'>
          <span className='font-medium'>{user.username ? `#${user.user_id} ${user.username}` : `#${user.user_id}`}</span>
          {user.email ? <span className='text-muted-foreground text-xs'>{user.email}</span> : null}
        </div>
      )
    } },
    { id: 'status', header: t('Status'), cell: (ctx: { row: { original: AffiliatePartner } }) => <Badge variant={ctx.row.original.status === 'active' ? 'default' : 'secondary'}>{statusName(ctx.row.original.status, t)}</Badge> },
    { id: 'current', header: t('Current plan'), cell: (ctx: { row: { original: AffiliatePartner } }) => {
      const current = planList.find((value) => value.id === ctx.row.original.current_plan_version_id)
      return current ? `${current.plan_key} v${current.version}` : t('Not selected yet')
    } },
    { id: 'plans', header: t('Allowed plans'), cell: (ctx: { row: { original: AffiliatePartner } }) => {
      const row = ctx.row.original
      const ids = allowedPlans(row) ?? []
      return ids.map((id) => {
        const plan = planList.find((value) => value.id === id)
        return plan ? `${plan.plan_key} v${plan.version}` : `#${id}`
      }).join(', ') || t('None')
    } },
    { id: 'budget', header: t('Monthly budget'), cell: (ctx: { row: { original: AffiliatePartner } }) => cny(ctx.row.original.next_monthly_budget_fen ?? ctx.row.original.monthly_budget_fen, i18n.language) },
    { id: 'effective', header: t('Budget effective'), cell: (ctx: { row: { original: AffiliatePartner } }) => ctx.row.original.budget_effective_month ?? t('Current month') },
    { id: 'pending', header: t('Pending commissions'), cell: (ctx: { row: { original: AffiliatePartner } }) => cny(ctx.row.original.pending_fen ?? 0, i18n.language) },
    { id: 'net', header: t('Net commissions'), cell: (ctx: { row: { original: AffiliatePartner } }) => cny(ctx.row.original.net_reward_fen ?? 0, i18n.language) },
    { id: 'invites', header: t('Invites'), cell: (ctx: { row: { original: AffiliatePartner } }) => formatNumber(ctx.row.original.invites ?? 0) },
    { id: 'actions', header: t('Actions'), cell: (ctx: { row: { original: AffiliatePartner } }) => <Button size='sm' variant='outline' onClick={() => setEditing(ctx.row.original)}>{t('Edit')}</Button> },
  ]
  const { table } = useDataTable({
    data: partners.data?.items??[],
    columns,
    manualPagination: true,
    totalCount: partners.data?.total??0,
    pagination,
    onPaginationChange: setPagination,
  })
  if (partners.isError || plans.isError) {
    return <ErrorState onRetry={() => { void partners.refetch(); void plans.refetch() }} />
  }
  if (!partners.data || !plans.data) return <LoadingState />
  return (
    <div className='grid gap-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-sm text-muted-foreground'>{t('A partner can select one published plan. The shared monthly budget is explicit and applies across plan versions.')}</p>
        <Button size='sm' disabled={!hasSelectablePlan} onClick={() => setEditing('new')}>{t('Add partner')}</Button>
      </div>
      {!hasSelectablePlan ? (
        <div role='alert' className='flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm'>
          <span>{t('No published plan is available yet. Publish a plan first, then add partners.')}</span>
          <Button size='sm' variant='outline' onClick={props.onGoToPlans}>{t('Go to Plans')}</Button>
        </div>
      ) : null}
      <DataTablePage table={table} columns={columns} isFetching={partners.isFetching} emptyTitle={t('No partners found')} emptyDescription={t('Assign an eligible account as an affiliate partner to get started.')} />
      {editing ? <PartnerDialog partner={editing === 'new' ? undefined : editing} plans={planList} onClose={() => setEditing(undefined)} /> : null}
    </div>
  )
}
