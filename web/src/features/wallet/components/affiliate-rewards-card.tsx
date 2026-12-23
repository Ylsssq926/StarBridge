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
import { Share2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { cny } from '@/features/affiliate-admin/lib/plan-form'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'

import type { AffiliateSummary, UserWalletData } from '../types'
import { AffiliatePlanPicker } from './affiliate-plan-picker'
import { AffiliateCommissionsDialog } from './dialogs/affiliate-commissions-dialog'

interface AffiliateRewardsCardProps {
  user: UserWalletData | null
  affiliateLink: string
  onTransfer: () => void
  complianceConfirmed?: boolean
  loading?: boolean
  summary?: AffiliateSummary
  error?: unknown
  onRetry?: () => void
}

export function AffiliateRewardsCard(props: AffiliateRewardsCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [commissionsOpen, setCommissionsOpen] = useState(false)
  const summary = props.summary
  const available = summary?.available_quota ?? props.user?.aff_quota ?? 0
  const blocked = Boolean(summary?.blocked_reason) || (summary?.receivable_quota ?? 0) > 0 || summary?.partner?.status === 'paused'

  if (props.loading) {
    return (
      <Card data-card-hover='false' className='bg-muted/20 py-0'>
        <CardContent aria-busy className='grid gap-3 p-4 sm:grid-cols-3'>
          <Skeleton className='h-12 rounded-lg' />
          <Skeleton className='h-12 rounded-lg' />
          <Skeleton className='h-12 rounded-lg' />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card data-card-hover='false' className='min-w-0 bg-muted/20 py-0'>
      <CardContent className='grid gap-4 p-3 sm:p-4'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <div className='flex min-w-0 items-center gap-2.5'>
            <IconBadge tone='chart-3'><Share2 aria-hidden='true' /></IconBadge>
            <h3 className='text-sm font-semibold'>{t('Referral Program')}</h3>
          </div>
          <div className='flex flex-wrap gap-2'>
            {summary ? <Button size='sm' variant='outline' onClick={() => setCommissionsOpen(true)}>{t('Commissions')}</Button> : null}
            {available > 0 ? (
              <Button size='sm' onClick={props.onTransfer} disabled={props.complianceConfirmed === false || blocked}>
                {t('Transfer to Balance')}
              </Button>
            ) : null}
          </div>
        </div>
        <dl className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
          {[
            [t('Transferable rewards'), formatQuota(available)],
            [t('Pending commissions'), summary ? cny(summary.pending_fen, locale) : '—'],
            [t('Net commissions'), summary ? cny(summary.net_reward_fen, locale) : '—'],
            [t('Invites'), formatNumber(summary?.invites ?? props.user?.aff_count ?? 0, locale)],
          ].map(([label, value]) => (
            <div key={label} className='min-w-0'>
              <dt className='text-xs text-muted-foreground'>{label}</dt>
              <dd className='mt-1 break-words text-sm font-semibold tabular-nums'>{value}</dd>
            </div>
          ))}
        </dl>
        <div className='flex min-w-0 items-center gap-2'>
          <Input aria-label={t('Referral link')} value={props.affiliateLink} readOnly className='h-9 min-w-0 flex-1 bg-background/70 font-mono text-xs' />
          <CopyButton value={props.affiliateLink} variant='outline' className='size-9 bg-background' iconClassName='size-4' tooltip={t('Copy referral link')} aria-label={t('Copy referral link')} />
        </div>
        {summary?.partner && !summary.plan ? (
          <p className='text-xs text-muted-foreground'>{t('Choose a plan before sharing this link. New registrations made before selection earn no commission.')}</p>
        ) : null}
        {!summary?.partner ? <p className='text-xs text-muted-foreground'>{t('Sharing a referral link does not grant commission eligibility. Registration has no bonus.')}</p> : null}
        {props.error ? <div role='alert' className='flex flex-wrap items-center gap-2 text-sm'><span>{t('Unable to load affiliate rewards')}</span><Button size='sm' variant='outline' onClick={props.onRetry}>{t('Retry')}</Button></div> : null}
        {blocked ? <p role='alert' className='text-sm text-destructive'>{summary?.blocked_reason ? t(summary.blocked_reason) : t('Reward transfers are paused while a receivable is unresolved.')}</p> : null}
        {props.complianceConfirmed === false ? <p className='text-xs text-muted-foreground'>{t('Referral reward transfer is disabled until the administrator confirms compliance terms.')}</p> : null}
        {summary?.partner ? <AffiliatePlanPicker summary={summary} /> : null}
      </CardContent>
      {commissionsOpen ? <AffiliateCommissionsDialog open onOpenChange={setCommissionsOpen} /> : null}
    </Card>
  )
}
