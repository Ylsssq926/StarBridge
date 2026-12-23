import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Form, FormField, FormItem, FormLabel, FormControl } from '@/components/ui/form'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { handleServerError } from '@/lib/handle-server-error'
import { changePlan, confirmRelease, plansQuery, saveDraft } from '../api'
import { defaultAffiliateDrafts, defaultAffiliateReleaseKey, draftValues, evidenceSchema, modeName, planSchema, readRules, shanghaiDate, type Evidence, type PlanInput } from '../lib/plan-form'
import { modes, type AffiliatePlanVersion, type Mode } from '../types'
import { AffiliateField, PeriodFields } from './form-fields'
import { PlanTerms } from './plan-terms'

function DraftDialog(props:{plan?:AffiliatePlanVersion;onClose:()=>void}){
 const {t}=useTranslation()
 const client=useQueryClient()
 const plan=props.plan
 const form=useForm<PlanInput>({resolver:zodResolver(planSchema,undefined,{raw:true}),defaultValues:draftValues(plan?.mode??modes[0],plan)})
 const values=useWatch({control:form.control})
 const preview=planSchema.safeParse({...values,release_key:values.release_key||'preview'})
 const save=useMutation({mutationFn:saveDraft,onSuccess:async()=>{
 await client.invalidateQueries({queryKey:plansQuery.queryKey})
 props.onClose()
 }})
 return <Dialog open onOpenChange={open=>{if(!open&&!save.isPending)props.onClose()}} title={plan?t('Edit draft'):t('New draft')} footer={<Button form='affiliate-draft' type='submit' disabled={save.isPending}>{t('Save draft')}</Button>}>
 <Form {...form}>
 <form id='affiliate-draft' className='grid gap-3 sm:grid-cols-2' onSubmit={form.handleSubmit(draft=>save.mutate({...planSchema.parse(draft),id:plan?.id,expected_revision:plan?.revision??0}))}>
 <FormField control={form.control} name='mode' render={({field})=><FormItem><FormLabel>{t('Mode')}</FormLabel><FormControl><NativeSelect {...field} className='w-full' disabled={!!plan} onChange={e=>{
 const current=form.getValues()
 const next=draftValues(e.target.value as Mode)
 form.reset({...next,release_key:current.release_key,starts_at:current.starts_at,ends_at:current.ends_at,version:current.version})
 }}>{modes.map(mode=><NativeSelectOption key={mode} value={mode}>{modeName(mode,t)}</NativeSelectOption>)}</NativeSelect></FormControl></FormItem>}/>
 <AffiliateField name='release_key' label={t('Release key')}/>
 <AffiliateField name='plan_key' label={t('Plan key')}/>
 <AffiliateField name='version' label={t('Version')} type='numeric'/>
 <AffiliateField name='minimum' label={t('Minimum top-up (CNY)')} type='decimal'/>
 <AffiliateField name='rate' label={t('Rate (%)')} type='decimal'/>
 {values.mode==='quality_first_funding'&&<>
 <AffiliateField name='upper' label={t('Upper tier starts at (CNY)')} type='decimal'/>
 <AffiliateField name='upperRate' label={t('Upper rate (%)')} type='decimal'/></>}
 <AffiliateField name='cap' label={t('Cap per invitee (CNY)')} type='decimal'/>
 <AffiliateField name='days' label={values.mode==='consumption_window'?t('Days after activation'):t('Days after registration')} type='numeric'/>
 <PeriodFields/>
 {preview.success&&<div className='col-span-full rounded-lg bg-muted/40 p-3'><PlanTerms rules={preview.data.rules}/></div>}
 </form></Form></Dialog>
}

function EvidenceDialog(props:{releaseKey:string;onClose:()=>void;onConfirmed:()=>void}){
 const {t}=useTranslation()
 const form=useForm<Evidence>({mode:'onChange',resolver:zodResolver(evidenceSchema)})
 const confirmation=useMutation({mutationFn:(evidence:Evidence)=>confirmRelease(props.releaseKey,evidence),onSuccess:props.onConfirmed})
 const labels={quality:modeName(modes[0],t),volume:modeName(modes[1],t),consumption:modeName(modes[2],t),database:t('Database matrix'),browser:t('Browser tests')}
 return <Dialog open title={<span className='break-all'>{t('Review evidence')} · {props.releaseKey}</span>} description={t('Confirm that all five checks passed. This record is permanent. Publish each plan separately.')} onOpenChange={open=>{if(!open&&!confirmation.isPending)props.onClose()}} footer={<Button type='submit' form='affiliate-evidence' disabled={!form.formState.isValid||confirmation.isPending}>{t('Confirm acceptance')}</Button>}>
 <Form {...form}><form className='grid gap-3' id='affiliate-evidence' onSubmit={form.handleSubmit(evidence=>confirmation.mutate(evidence))}>
 <p className='col-span-full text-xs text-muted-foreground'>{t('For each check, enter where the acceptance record is stored (Reference) and a short digest or version (Digest). This confirmation is permanent and unlocks every plan with the same release key.')}</p>
 {Object.entries(labels).map(([key,label])=><fieldset key={key} className='grid min-w-0 grid-cols-2 gap-2'><legend className='mb-1 text-sm font-semibold'>{label}</legend>
 <AffiliateField name={`${key}.reference`} label={t('Reference')}/><AffiliateField name={`${key}.digest`} label={t('Digest')}/></fieldset>)}
 <AffiliateField name='matrix_version' label={t('Matrix version')}/>
 <AffiliateField name='evidence_summary' type='multiline' label={t('Evidence summary')}/>
 </form></Form></Dialog>
}

export function PlansPanel(){
 const {t}=useTranslation()
 const plans=useQuery(plansQuery)
 const client=useQueryClient()
 const [editing,setEditing]=useState<AffiliatePlanVersion|'new'>()
 const [release,setRelease]=useState<string>()
 const [action,setAction]=useState<AffiliatePlanVersion>()
 const change=useMutation({mutationFn:changePlan,onSuccess:async()=>{
 await client.invalidateQueries({queryKey:['affiliate']})
 setAction(undefined)
 }})
 const createDefaults=useMutation({
 mutationFn:async()=>{
  for(const draft of defaultAffiliateDrafts(defaultAffiliateReleaseKey)) await saveDraft(draft)
 },
 onSuccess:async()=>{
  await client.invalidateQueries({queryKey:plansQuery.queryKey})
  toast.success(t('Default plans created'))
 },
 onError:error=>handleServerError(error),
 })
 if(plans.isError)return <ErrorState onRetry={()=>void plans.refetch()}/>
 if(!plans.data)return <LoadingState/>
 const releases=new Set(plans.data.map(p=>p.release_key).filter((key):key is string=>!!key))
 const accepted=new Set(plans.data.filter(plan=>plan.release_ready===true).map(plan=>plan.release_key))
 function actionLabel(plan:AffiliatePlanVersion){
 if(plan.status==='draft')return t('Publish')
 return plan.open_for_selection?t('Close selection'):t('Open selection')
 }
 return <div className='grid gap-4'>
 <div className='flex flex-wrap items-center justify-between gap-2'>
 <p className='text-muted-foreground text-sm'>{t('Changes apply only to new registrations. Existing referrals keep their plan.')}</p>
 <Button size='sm' onClick={()=>setEditing('new')}>{t('New draft')}</Button></div>
 {plans.data.length===0?<div className='flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-4'>
 <div className='grid gap-1'>
 <p className='text-sm font-medium'>{t('No plans yet')}</p>
 <p className='text-sm text-muted-foreground'>{t('Create the three default plans with one shared release key, confirm the release evidence once, then publish them.')}</p>
 </div>
 <Button size='sm' disabled={createDefaults.isPending} onClick={()=>createDefaults.mutate()}>{t('Create default plans')}</Button>
 </div>:null}
 {plans.data.length>0?<p className='text-muted-foreground text-xs'>{t('Plans sharing one release key become publishable after one evidence confirmation.')}</p>:null}
 {Array.from(releases,key=><div key={key} className='flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm'><span className='break-all'>{t('Release key')} · {key}</span>
 {accepted.has(key)?<Badge>{t('Confirmed')}</Badge>:<><Badge variant='secondary'>{t('Pending')}</Badge><Button size='sm' variant='outline' onClick={()=>setRelease(key)}>{t('Review evidence')}</Button></>}
 </div>)}
 <div className='grid gap-3 md:grid-cols-2 xl:grid-cols-3'>{plans.data.map(plan=>{
 const rules=readRules(plan)
 const draft=plan.status==='draft'
 const ready=plan.release_key&&accepted.has(plan.release_key)
 return <Card key={plan.id} className='min-w-0 py-4'><CardContent className='flex h-full flex-col gap-3 px-4'>
 <div className='flex flex-wrap items-center justify-between gap-2'><h3 className='font-semibold'>{modeName(plan.mode,t)}</h3><Badge variant='secondary'>{draft?t('Draft'):t('Published')}</Badge></div>
 <div className='break-all text-xs text-muted-foreground'>{plan.plan_key} v{plan.version} · #{plan.id} · {plan.release_key}</div>
 {rules?<PlanTerms rules={rules}/>:<p role='alert'>{t('Invalid rules')}</p>}
 <p className='text-xs text-muted-foreground'>{shanghaiDate(plan.starts_at).replace('T',' ')||t('Immediately')} – {shanghaiDate(plan.ends_at).replace('T',' ')||t('No expiration')} · UTC+8</p>
 {draft&&!ready&&rules?<p className='text-xs text-muted-foreground'>{t('Confirm the release evidence before publishing.')}</p>:null}
 <div className='mt-auto flex flex-wrap gap-2'>
 {draft&&<Button variant='outline' size='sm' disabled={!rules} onClick={()=>setEditing(plan)}>{t('Edit')}</Button>}
 <Button size='sm' disabled={(!ready||!rules)&&(draft||!plan.open_for_selection)} onClick={()=>setAction(plan)}>{actionLabel(plan)}</Button>
 </div></CardContent></Card>
 })}</div>
 {editing&&<DraftDialog plan={editing==='new'?undefined:editing} onClose={()=>setEditing(undefined)}/>}
 {release&&<EvidenceDialog releaseKey={release} onClose={()=>setRelease(undefined)} onConfirmed={()=>{
 setRelease(undefined);toast.success(t('Confirmed'));void plans.refetch()
 }}/>}
 {action&&<ConfirmDialog open title={`${actionLabel(action)} · ${action.plan_key} v${action.version}`} desc={action.status==='draft'?t('Published rules cannot be edited.'):t('Changes apply only to new registrations. Existing referrals keep their plan.')} confirmText={actionLabel(action)} isLoading={change.isPending} handleConfirm={()=>change.mutate(action)} onOpenChange={open=>{if(!open)setAction(undefined)}}/>}
 </div>
}
