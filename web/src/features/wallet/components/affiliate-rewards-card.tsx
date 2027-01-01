import { Link } from '@tanstack/react-router'
import { ArrowRight, Share2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { cny } from '@/features/affiliate-admin/lib/plan-form'
import { parsePlanRules, planSummary } from '@/features/affiliate-admin/lib/plan-summary'
import {
  PARTNER_PLAN_ORDER,
  PARTNER_POSTERS,
  partnerPlanName,
  planHeadlineRate,
  planShortLine,
} from '@/features/partner/content'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { useAffiliateApplication } from '../hooks/use-affiliate'
import type { AffiliateSummary, UserWalletData } from '../types'
import { AffiliateCommissionsDialog } from './dialogs/affiliate-commissions-dialog'
import { AffiliateShareDialog } from './dialogs/affiliate-share-dialog'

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
  const [shareOpen, setShareOpen] = useState(false)
  const summary = props.summary
  const partner = summary?.partner
  const application = summary?.application
  const available = summary?.available_quota ?? props.user?.aff_quota ?? 0
  const blocked = Boolean(summary?.blocked_reason) || (summary?.receivable_quota ?? 0) > 0
  const { plans, apply } = useAffiliateApplication(!partner)
  const [mode, setMode] = useState('')
  const orderedPlans = [...(plans.data ?? [])].sort(
    (a, b) => PARTNER_PLAN_ORDER.indexOf(a.mode) - PARTNER_PLAN_ORDER.indexOf(b.mode)
  )
  const selectedMode = mode || orderedPlans[0]?.mode || 'quality_first_funding'
  const selectedCard = orderedPlans.find(
    (plan) => plan.mode === (application?.status === 'pending' ? application.mode : selectedMode)
  )
  const rules = partner
    ? parsePlanRules(summary?.plan?.rules_json) ?? parsePlanRules(selectedCard?.rules_json)
    : parsePlanRules(selectedCard?.rules_json)
  const summaryText = rules ? planSummary(rules, t, i18n.language) : ''
  const shortLine = rules ? planShortLine(rules, t, i18n.language) : ''
  const canApply = Boolean(summary) && !partner && (!application || application.status === 'rejected')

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
            <IconBadge tone='chart-3'>
              <Share2 aria-hidden='true' />
            </IconBadge>
            <h3 className='text-sm font-semibold'>{t('Referral Program')}</h3>
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            {partner ? (
              <Button size='sm' variant='outline' onClick={() => setCommissionsOpen(true)}>
                {t('Commissions')}
              </Button>
            ) : null}
            {available > 0 ? (
              <Button
                size='sm'
                onClick={props.onTransfer}
                disabled={props.complianceConfirmed === false || blocked}
              >
                {t('Transfer to Balance')}
              </Button>
            ) : null}
            {!partner ? (
              <Link
                to='/partner'
                className='text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline'
              >
                {t('Partner Program')}
                <ArrowRight className='size-3.5' aria-hidden />
              </Link>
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
                <dt className='text-muted-foreground text-xs'>{label}</dt>
                <dd className='mt-1 text-sm font-semibold break-words tabular-nums'>{value}</dd>
              </div>
            ))}
          </div>
        ) : null}

        {partner ? (
          <p className='text-muted-foreground text-sm'>
            {t('Current plan')}: {summary?.plan?.mode ? partnerPlanName(summary.plan.mode, t) : '—'}
          </p>
        ) : null}
        {partner && summaryText ? (
          <p className='text-muted-foreground text-xs leading-relaxed'>{summaryText}</p>
        ) : null}
        {partner && partner.status !== 'active' ? (
          <p role='alert' className='text-destructive text-sm'>
            {t('Status')}: {t(partner.status === 'paused' || partner.status === 'stopped' ? 'Paused' : 'Terminated')}
          </p>
        ) : null}

        {!partner && application?.status === 'pending' ? (
          <div className='bg-background/60 grid gap-1.5 rounded-lg border p-3'>
            <p className='text-sm font-medium'>
              {t('Application pending')}: {partnerPlanName(application.mode, t)}
            </p>
            {summaryText ? (
              <p className='text-muted-foreground text-xs leading-relaxed'>{summaryText}</p>
            ) : null}
          </div>
        ) : null}
        {!partner && application?.status === 'rejected' ? (
          <p role='alert' className='text-destructive text-sm'>
            {t('Application rejected')}: {application.reason}
          </p>
        ) : null}

        {canApply ? (
          <div className='bg-background/60 grid gap-3 rounded-lg border p-3'>
            <div className='grid gap-0.5'>
              <p className='text-sm font-medium'>
                {t('Apply to be a StarBridge referral partner')}
              </p>
              <p className='text-muted-foreground text-xs'>
                {t('Pick one plan and submit. The site owner reviews it, then your referral link shows up here.')}
              </p>
            </div>

            <div
              role='radiogroup'
              aria-label={t('Choose a plan')}
              className='bg-muted inline-flex w-fit max-w-full flex-wrap gap-1 rounded-full p-1'
            >
              {orderedPlans.map((plan) => {
                const checked = selectedMode === plan.mode
                const planRules = parsePlanRules(plan.rules_json)
                return (
                  <button
                    key={plan.mode}
                    type='button'
                    role='radio'
                    aria-checked={checked}
                    onClick={() => setMode(plan.mode)}
                    className={cn(
                      'inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm transition-colors',
                      checked
                        ? 'bg-background font-medium shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {partnerPlanName(plan.mode, t)}
                    <span
                      className={cn(
                        'text-xs tabular-nums',
                        checked ? 'text-primary' : 'opacity-70'
                      )}
                    >
                      {planRules ? planHeadlineRate(planRules) : '—'}
                    </span>
                  </button>
                )
              })}
            </div>

            {shortLine ? (
              <p className='text-muted-foreground text-xs leading-relaxed'>{shortLine}</p>
            ) : null}

            <div className='flex flex-wrap items-center gap-2'>
              <Button
                size='sm'
                disabled={apply.isPending || !orderedPlans.length}
                onClick={() => apply.mutate(selectedMode)}
              >
                {t('Submit application')}
              </Button>
              <Link
                to='/partner'
                className='text-muted-foreground hover:text-foreground text-xs underline-offset-4 hover:underline'
              >
                {t('Full rules and posters')}
              </Link>
            </div>
            {apply.error ? (
              <p role='alert' className='text-destructive text-xs'>
                {getServerErrorMessage(apply.error, t('Unable to apply'))}
              </p>
            ) : null}
          </div>
        ) : null}

        {partner ? (
          <div className='flex min-w-0 items-center gap-2'>
            <Input
              aria-label={t('Referral link')}
              value={props.affiliateLink}
              readOnly
              className='bg-background/70 h-9 min-w-0 flex-1 font-mono text-xs'
            />
            <CopyButton
              value={props.affiliateLink}
              variant='outline'
              className='bg-background size-9'
              iconClassName='size-4'
              tooltip={t('Copy referral link')}
              aria-label={t('Copy referral link')}
            />
            <Button
              size='sm'
              variant='outline'
              className='bg-background h-9 gap-1.5'
              onClick={() => setShareOpen(true)}
            >
              <Share2 className='size-3.5' aria-hidden />
              {t('Share link')}
            </Button>
          </div>
        ) : null}

        {!partner ? (
          <div className='flex flex-wrap items-center gap-2'>
            {PARTNER_POSTERS.slice(0, 3).map((poster) => (
              <Link key={poster.id} to='/partner' hash='posters' className='block'>
                <img
                  src={poster.src}
                  alt=''
                  loading='lazy'
                  className='h-16 w-12 rounded-md border object-cover'
                />
              </Link>
            ))}
            <Link
              to='/partner'
              hash='posters'
              className='text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline'
            >
              {t('View all 5 posters')}
              <ArrowRight className='size-3.5' aria-hidden />
            </Link>
          </div>
        ) : null}

        {props.error ? (
          <div role='alert' className='flex flex-wrap items-center gap-2 text-sm'>
            <span>{t('Unable to load affiliate rewards')}</span>
            <Button size='sm' variant='outline' onClick={props.onRetry}>
              {t('Retry')}
            </Button>
          </div>
        ) : null}
        {blocked ? (
          <p role='alert' className='text-destructive text-sm'>
            {summary?.blocked_reason ? t(summary.blocked_reason) : t('Reward transfers are paused while a receivable is unresolved.')}
          </p>
        ) : null}
        {props.complianceConfirmed === false ? (
          <p className='text-muted-foreground text-xs'>
            {t('Referral reward transfer is disabled until the administrator confirms compliance terms.')}
          </p>
        ) : null}
      </CardContent>
      {commissionsOpen ? <AffiliateCommissionsDialog open onOpenChange={setCommissionsOpen} /> : null}
      {shareOpen ? (
        <AffiliateShareDialog
          open
          onOpenChange={setShareOpen}
          link={props.affiliateLink}
        />
      ) : null}
    </Card>
  )
}
