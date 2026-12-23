import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { z } from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Form, FormField, FormItem, FormLabel, FormControl } from '@/components/ui/form'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { handleServerError } from '@/lib/handle-server-error'
import { savePartner, updatePartnerStatus } from '../api'
import { allowedPlans, cny, decimalInput, modeName, partnerSchema, selectable, shanghaiDate, statusName } from '../lib/plan-form'
import { statuses, type AffiliatePartner, type AffiliatePlanVersion, type Assignment } from '../types'
import { AffiliateField, PeriodFields } from './form-fields'

export function PartnerDialog(props: {
  partner?: AffiliatePartner
  plans: AffiliatePlanVersion[]
  onClose: () => void
}) {
  const { t,i18n } = useTranslation()
  const client = useQueryClient()
  const partner = props.partner
  const [review,setReview]=useState<Assignment>()
  const [now]=useState(()=>Math.floor(Date.now()/1000))
  const previous=partner?allowedPlans(partner)??[]:[]
  const available=props.plans.filter(plan=>selectable(plan,now)||previous.includes(plan.id))
  const budget=partner?.next_monthly_budget_fen??partner?.monthly_budget_fen
  const form = useForm<z.input<typeof partnerSchema>>({
    resolver: zodResolver(partnerSchema,undefined,{raw:true}),
    defaultValues: {
      user_id: partner ? String(partner.user_id) : '',
      monthly_budget_fen: budget==null?'':decimalInput(budget),
      allowed_plan_version_ids: partner?previous:available.map(p=>p.id),
      status: partner?.status ?? 'active',
      starts_at: shanghaiDate(partner?.starts_at),
      ends_at: shanghaiDate(partner?.ends_at),
      reason: '',
    },
  })
  const status = useWatch({ control: form.control, name: 'status' })
  const selectedValue = useWatch({ control: form.control, name: 'allowed_plan_version_ids' })
  const selected = Array.isArray(selectedValue) ? selectedValue : []
  const hasSelectedPlan = selected.length > 0
  const mutation = useMutation({
    mutationFn: (change: Assignment) => {
      if (partner) {
        const nextPlans = [...change.allowed_plan_version_ids].sort((a, b) => a - b)
        const previousPlans = [...previous].sort((a, b) => a - b)
        const samePlans = nextPlans.length === previousPlans.length && nextPlans.every((id, index) => id === previousPlans[index])
        const statusOnly = samePlans &&
          change.monthly_budget_fen === budget &&
          change.starts_at === partner.starts_at &&
          (change.ends_at ?? null) === (partner.ends_at ?? null)
        if (statusOnly) {
          return updatePartnerStatus(partner.user_id, {
            expected_version: partner.version,
            status: change.status,
            reason: change.reason,
          })
        }
      }
      return savePartner(change)
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['affiliate'] })
      props.onClose()
    },
    onError: error=>{setReview(undefined); handleServerError(error);void client.invalidateQueries({queryKey:['affiliate','admin','partners']})},
  })
  const consequences={
    active:t('Changes apply only to new registrations. Existing referrals keep their plan.'),
    paused:t('Pause new referrals, commission releases and transfers.'),
    stopped:t('Stop new referrals. Existing referrals keep earning under their original rules.'),
    terminated:t('Permanently end eligibility now. Earlier qualifying activity and earned rewards are preserved.'),
  }
  return (
    <Dialog open onOpenChange={open=>{if(!open&&!mutation.isPending)props.onClose()}}
      title={partner ? t('Edit partner') : t('Add partner')}
      description={t('All plans share one budget. Budget changes take effect next month.')}
      footer={<Button form='partner-assignment' type='submit' disabled={mutation.isPending || !available.length || !hasSelectedPlan}>{t('Review changes')}</Button>}>
      <Form {...form}>
        <form id='partner-assignment' className='grid gap-3 sm:grid-cols-2' onSubmit={form.handleSubmit(input=>{
          const parsed=partnerSchema.parse(input)
          if(partner){
            if(input.starts_at===shanghaiDate(partner.starts_at))parsed.starts_at=partner.starts_at
            if(input.ends_at===shanghaiDate(partner.ends_at))parsed.ends_at=partner.ends_at
          }
          setReview({...parsed,expected_version:partner?.version??0})
        })}>
          <AffiliateField name='user_id' label={t('User ID')} type='numeric' readOnly={!!partner} />
          <AffiliateField name='monthly_budget_fen' label={t('Monthly budget (CNY)')} type='decimal' />
          <FormField control={form.control} name='status' render={({ field }) => <FormItem>
            <FormLabel>{t('Status')}</FormLabel>
            <FormControl><NativeSelect {...field} className='w-full'>{statuses.map(value => <NativeSelectOption key={value} value={value}>{statusName(value,t)}</NativeSelectOption>)}</NativeSelect></FormControl>
          </FormItem>} />
          <AffiliateField name='reason' label={t('Reason')} />
          <p className='col-span-full text-xs text-muted-foreground'>{consequences[status]}</p>
          <fieldset className='col-span-full space-y-2'>
            <legend className='text-sm font-medium'>{t('Allowed plan versions')}</legend>
            {!available.length&&<p role='alert' className='rounded-md bg-destructive/10 p-2 text-sm text-destructive'>{t('No published plan is available. Publish a plan in the Plans tab first.')}</p>}
            {available.length>0&&!hasSelectedPlan&&<p role='alert' className='text-sm text-destructive'>{t('Select at least one plan')}</p>}
            <div className='grid gap-2 sm:grid-cols-2'>
              {available.map(plan => <label key={plan.id} className='flex min-w-0 items-center gap-2 rounded-md border p-2 text-sm'>
                  <Checkbox checked={selected.includes(plan.id)} onCheckedChange={(checked) => {
                    const next = checked ? [...selected, plan.id] : selected.filter(id => id !== plan.id)
                    form.setValue('allowed_plan_version_ids', next, { shouldValidate: true })
                  }} />
                  <span className='break-words'>{modeName(plan.mode,t)} v{plan.version} · #{plan.id} {!selectable(plan,now)&&t('Unavailable')}</span>
                </label>)}
            </div>
          </fieldset>
          <PeriodFields/>
        </form>
      </Form>
      {review&&<ConfirmDialog open title={`${t('Review changes')} · #${review.user_id}`} desc={consequences[review.status]} destructive={review.status==='terminated'} isLoading={mutation.isPending} confirmText={t('Save')} handleConfirm={()=>mutation.mutate(review)} onOpenChange={open=>{if(!open&&!mutation.isPending)setReview(undefined)}}>
        <dl className='grid gap-2 text-sm'>
        {[
         [t('Status'),partner&&statusName(partner.status,t),statusName(review.status,t)],
         [t('Monthly budget'),cny(budget,i18n.language),cny(review.monthly_budget_fen,i18n.language)],
         [t('Allowed plan versions'),previous.join(', '),review.allowed_plan_version_ids.join(', ')],
         [t('Start time'),shanghaiDate(partner?.starts_at),shanghaiDate(review.starts_at)||t('Immediately')],
         [t('End time'),shanghaiDate(partner?.ends_at),shanghaiDate(review.ends_at)||t('No expiration')],
         [t('Reason'),partner?.status_reason,review.reason],
        ].map(([label,before,after])=><div key={label}><dt className='text-muted-foreground'>{label}</dt><dd className='break-words'>{partner&&before!==after&&<>{before||'—'} → </>}{after||'—'}</dd></div>)}
        </dl>
      </ConfirmDialog>}
    </Dialog>
  )
}
