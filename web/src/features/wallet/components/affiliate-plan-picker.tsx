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

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { PlanTerms } from '@/features/affiliate-admin/components/plan-terms'
import { allowedPlans, inPeriod, modeName, readRules, selectable, shanghaiDate } from '@/features/affiliate-admin/lib/plan-form'
import { modes } from '@/features/affiliate-admin/types'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { useAffiliateSelection } from '../hooks/use-affiliate'
import type { AffiliatePlan, AffiliateSummary } from '../types'

export function AffiliatePlanPicker(props: { summary: AffiliateSummary }) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<AffiliatePlan>()
  const [now]=useState(()=>Math.floor(Date.now()/1000))
  const { plans, selection } = useAffiliateSelection(props.summary)
  const partner = props.summary.partner
  if (!partner) return null
  if (plans.isPending) return <LoadingState inline message={t('Loading plans')} />
  if (plans.isError) return <ErrorState className='min-h-0 p-3' title={t('Unable to load plans')} onRetry={() => void plans.refetch()} />

  const allow = allowedPlans(partner) ?? []
  const partnerActive = partner.status === 'active' && inPeriod(partner, now)

  return (
    <section aria-labelledby='affiliate-plan-title' className='grid min-w-0 gap-3 border-t pt-4'>
      <div>
        <h3 id='affiliate-plan-title' className='font-semibold'>{t('Choose a referral plan')}</h3>
        <p className='mt-1 text-sm text-muted-foreground'>{t('Changes apply only to new registrations. Existing referrals keep their plan.')}</p>
        <p className='mt-1 text-xs text-muted-foreground'>{t('Small top-ups do not accumulate or use eligibility. All plans share the partner monthly budget.')}</p>
      </div>
      {props.summary.plan ? <p className='text-sm'>{t('Current plan')} · {props.summary.plan.plan_key} v{props.summary.plan.version}</p> : null}
      {!partnerActive ? <p className='text-sm text-muted-foreground'>{t('Your partner account is not currently open to new referrals.')}</p> : null}
      <div className='grid gap-3 md:grid-cols-3'>
        {modes.map((mode) => {
          const versions = plans.data.filter((plan) => plan.mode === mode)
          const plan = versions.find((value) => allow.includes(value.id) && selectable(value, now)) ?? versions[0]
          const rules = plan && readRules(plan)
          const available = plan && partnerActive && allow.includes(plan.id) && selectable(plan, now)
          const current = plan?.id === partner.current_plan_version_id
          return (
            <Card key={mode} className='min-w-0 py-3'>
              <CardContent className='flex h-full flex-col gap-3 px-3'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <h4 className='font-medium'>{modeName(mode, t)}</h4>
                  {plan ? <Badge variant='outline'>v{plan.version}</Badge> : null}
                </div>
                {rules ? <PlanTerms rules={rules} /> : <p className='text-sm text-muted-foreground'>{t('No published plan available')}</p>}
                {plan?.ends_at ? <p className='text-xs text-muted-foreground'>{t('End time')} · {shanghaiDate(plan.ends_at).replace('T', ' ')} UTC+8</p> : null}
                <div className='mt-auto pt-1'>
                  {available ? (
                    <Button className='w-full' variant={current ? 'outline' : 'default'} disabled={current || selection.isPending} onClick={() => setChosen(plan)}>
                      {current ? t('Selected') : t('Select plan')}
                    </Button>
                  ) : <p className='text-xs text-muted-foreground'>{t('Unavailable')}</p>}
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>
      {selection.error ? <p role='alert' className='text-sm text-destructive'>{getServerErrorMessage(selection.error, t('Unable to select plan'))}</p> : null}
      {chosen ? (
        <ConfirmDialog open title={`${modeName(chosen.mode, t)} v${chosen.version}`}
          desc={t('This changes the plan only for new registrations. Existing referrals keep their saved plan. The existing invitation link stays the same.')}
          confirmText={t('Confirm')} isLoading={selection.isPending}
          handleConfirm={() => {
            void selection.mutateAsync({ plan_version_id: chosen.id, expected_version: props.summary.selection_version }).then(
              () => setChosen(undefined),
              () => setChosen(undefined)
            )
          }}
          onOpenChange={(open) => { if (!open && !selection.isPending) setChosen(undefined) }} />
      ) : null}
    </section>
  )
}
