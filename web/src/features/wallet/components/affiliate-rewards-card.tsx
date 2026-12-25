import { Share2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { cny, modeName } from '@/features/affiliate-admin/lib/plan-form'
import { parsePlanRules, planSummary } from '@/features/affiliate-admin/lib/plan-summary'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { useAffiliateApplication } from '../hooks/use-affiliate'
import type { AffiliateSummary, UserWalletData } from '../types'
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
  const partner = summary?.partner
  const application = summary?.application
  const available = summary?.available_quota ?? props.user?.aff_quota ?? 0
  const blocked = Boolean(summary?.blocked_reason) || (summary?.receivable_quota ?? 0) > 0
  const { plans, apply } = useAffiliateApplication(!partner)
  const [mode, setMode] = useState('')
  const selectedMode = mode || plans.data?.[0]?.mode || 'quality_first_funding'
  const selectedCard = plans.data?.find((plan) => plan.mode === (application?.status === 'pending' ? application.mode : selectedMode))
  const rules = partner ? parsePlanRules(summary?.plan?.rules_json) ?? parsePlanRules(selectedCard?.rules_json) : parsePlanRules(selectedCard?.rules_json)
  const summaryText = rules ? planSummary(rules, t, i18n.language) : ''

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
            {partner ? <Button size='sm' variant='outline' onClick={() => setCommissionsOpen(true)}>{t('Commissions')}</Button> : null}
            {available > 0 ? (
              <Button size='sm' onClick={props.onTransfer} disabled={props.complianceConfirmed === false || blocked}>
                {t('Transfer to Balance')}
              </Button>
            ) : null}
          </div>
        </div>

        {partner ? (
          <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
            {[
              [t('Transferable rewards'), formatQuota(available)],
              [t('Pending commissions'), cny(summary?.pending_fen ?? 0, locale)],
              [t('Net commissions'), cny(summary?.net_reward_fen ?? 0, locale)],
              [t('Invites'), formatNumber(summary?.invites ?? 0, locale)],
            ].map(([label, value]) => (
              <div key={label} className='min-w-0'>
                <dt className='text-xs text-muted-foreground'>{label}</dt>
                <dd className='mt-1 break-words text-sm font-semibold tabular-nums'>{value}</dd>
              </div>
            ))}
          </div>
        ) : null}

        {partner ? <p className='text-sm text-muted-foreground'>{t('Current plan')}: {summary?.plan?.mode ? modeName(summary.plan.mode, t) : '—'}</p> : null}
        {partner && summaryText ? <p className='text-xs leading-relaxed text-muted-foreground'>{summaryText}</p> : null}
        {partner && partner.status !== 'active' ? <p role='alert' className='text-sm text-destructive'>{t('Status')}: {t(partner.status === 'paused' || partner.status === 'stopped' ? 'Paused' : 'Terminated')}</p> : null}
        {!partner && application?.status === 'pending' ? <p className='text-sm text-muted-foreground'>{t('Application pending')}: {modeName(application.mode, t)}</p> : null}
        {!partner && application?.status === 'pending' && summaryText ? <p className='text-xs leading-relaxed text-muted-foreground'>{summaryText}</p> : null}
        {!partner && application?.status === 'rejected' ? <p role='alert' className='text-sm text-destructive'>{t('Application rejected')}: {application.reason}</p> : null}

        {summary && !partner && (!application || application.status === 'rejected') ? (
          <div className='grid gap-2 rounded-lg border p-3'>
            <p className='text-sm font-medium'>{t('Apply as partner')}</p>
            <div className='flex flex-wrap items-center gap-2'>
              <select className='h-9 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-sm' value={selectedMode} onChange={(event) => setMode(event.target.value)}>
                {(plans.data ?? []).map((plan) => <option key={plan.mode} value={plan.mode}>{modeName(plan.mode, t)}</option>)}
              </select>
              <Button size='sm' disabled={apply.isPending || !plans.data?.length} onClick={() => apply.mutate(selectedMode)}>{t('Apply')}</Button>
            </div>
            {summaryText ? <p className='text-xs leading-relaxed text-muted-foreground'>{summaryText}</p> : null}
            {apply.error ? <p role='alert' className='text-xs text-destructive'>{getServerErrorMessage(apply.error, t('Unable to apply'))}</p> : null}
          </div>
        ) : null}

        {partner ? (
          <div className='flex min-w-0 items-center gap-2'>
            <Input aria-label={t('Referral link')} value={props.affiliateLink} readOnly className='h-9 min-w-0 flex-1 bg-background/70 font-mono text-xs' />
            <CopyButton value={props.affiliateLink} variant='outline' className='size-9 bg-background' iconClassName='size-4' tooltip={t('Copy referral link')} aria-label={t('Copy referral link')} />
          </div>
        ) : null}
        {props.error ? <div role='alert' className='flex flex-wrap items-center gap-2 text-sm'><span>{t('Unable to load affiliate rewards')}</span><Button size='sm' variant='outline' onClick={props.onRetry}>{t('Retry')}</Button></div> : null}
        {blocked ? <p role='alert' className='text-sm text-destructive'>{summary?.blocked_reason ? t(summary.blocked_reason) : t('Reward transfers are paused while a receivable is unresolved.')}</p> : null}
        {props.complianceConfirmed === false ? <p className='text-xs text-muted-foreground'>{t('Referral reward transfer is disabled until the administrator confirms compliance terms.')}</p> : null}
      </CardContent>
      {commissionsOpen ? <AffiliateCommissionsDialog open onOpenChange={setCommissionsOpen} /> : null}
    </Card>
  )
}
