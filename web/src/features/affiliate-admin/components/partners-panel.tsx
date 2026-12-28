import type { TFunction } from 'i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PaginationState } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { handleServerError } from '@/lib/handle-server-error'
import { cny, modeName } from '../lib/plan-form'
import { approveApplication, changePartnerStatus, createPartnerDirect, getApplications, getPartners, planCardsQuery, rebindPartnerPlan, rejectApplication, updatePartnerBudget } from '../api'
import type { AffiliatePartner, Application, Mode, PlanCard } from '../types'

function modeOf(value: string): Mode {
  return value as Mode
}

function userLabel(id: number, username?: string): string {
  return username ? `#${id} ${username}` : `#${id}`
}

function useAffiliateAdminData() {
  const [page] = useState<PaginationState>({ pageIndex: 0, pageSize: 50 })
  const applications = useQuery({
    queryKey: ['affiliate', 'admin', 'applications'],
    queryFn: () => getApplications({ p: page.pageIndex + 1, page_size: page.pageSize }),
  })
  const partners = useQuery({
    queryKey: ['affiliate', 'admin', 'partners', page.pageIndex, page.pageSize],
    queryFn: () => getPartners({ p: page.pageIndex + 1, page_size: page.pageSize }),
  })
  const cards = useQuery(planCardsQuery)
  return { applications, partners, cards }
}

function planLabel(cards: PlanCard[] | undefined, planVersionID: number | null | undefined, t: TFunction): string {
  const card = cards?.find((item) => item.plan_version_id === planVersionID)
  return card ? modeName(card.mode, t) : t('Not selected yet')
}

export function PartnersPanel() {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const { applications, partners, cards } = useAffiliateAdminData()
  const [approve, setApprove] = useState<Application>()
  const [reject, setReject] = useState<Application>()
  const [addOpen, setAddOpen] = useState(false)
  const [budget, setBudget] = useState<{ partner: AffiliatePartner; value: string }>()
  const [rebind, setRebind] = useState<{ partner: AffiliatePartner; mode: Mode }>()
  const [status, setStatus] = useState<{ partner: AffiliatePartner; status: string; reason: string }>()
  const refresh = () => client.invalidateQueries({ queryKey: ['affiliate'] })
  const error = (e: unknown) => handleServerError(e)
  const readBudget = (id: string, positive: boolean): number | null => {
    const raw = (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? ''
    if (!raw) return null
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0 || (positive && value === 0)) return null
    return Math.round(value * 100)
  }
  const readText = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? ''

  const approveMutation = useMutation({ mutationFn: async (input: { app: Application; budgetFen: number }) => approveApplication(input.app.id, input.budgetFen, input.app.version), onSuccess: async () => { await refresh(); setApprove(undefined); toast.success(t('Saved')) }, onError: error })
  const rejectMutation = useMutation({ mutationFn: async (input: { app: Application; reason: string }) => rejectApplication(input.app.id, input.reason, input.app.version), onSuccess: async () => { await refresh(); setReject(undefined); toast.success(t('Saved')) }, onError: error })
  const addMutation = useMutation({ mutationFn: async (input: { userID: number; mode: Mode; budgetFen: number }) => createPartnerDirect(input.userID, input.mode, input.budgetFen), onSuccess: async () => { await refresh(); setAddOpen(false); toast.success(t('Saved')) }, onError: error })
  const budgetMutation = useMutation({ mutationFn: async (input: { partner: AffiliatePartner; budgetFen: number }) => updatePartnerBudget(input.partner.id, input.budgetFen, input.partner.version), onSuccess: async () => { await refresh(); setBudget(undefined); toast.success(t('Saved')) }, onError: error })
  const rebindMutation = useMutation({ mutationFn: async (input: { partner: AffiliatePartner; mode: Mode }) => rebindPartnerPlan(input.partner.id, input.mode, input.partner.version), onSuccess: async () => { await refresh(); setRebind(undefined); toast.success(t('Saved')) }, onError: error })
  const statusMutation = useMutation({ mutationFn: async (input: { partner: AffiliatePartner; status: string; reason: string }) => changePartnerStatus(input.partner.id, input.status, input.reason, input.partner.version), onSuccess: async () => { await refresh(); setStatus(undefined); toast.success(t('Saved')) }, onError: error })

  if (applications.isPending || partners.isPending || cards.isPending) return <p className='text-sm text-muted-foreground'>{t('Loading')}</p>
  if (applications.isError || partners.isError || cards.isError) return <p className='text-sm text-destructive'>{t('Unable to load partners')}</p>
  const planCards = cards.data ?? []
  return <div className='grid gap-4'>
    <section className='grid gap-2'>
      <div className='flex items-center justify-between gap-2'><h3 className='font-semibold'>{t('Applications')}</h3><Button size='sm' onClick={() => setAddOpen(true)}>{t('Add partner')}</Button></div>
      {(applications.data?.items ?? []).length === 0 ? <p className='text-sm text-muted-foreground'>{t('No pending applications')}</p> : <div className='grid gap-2'>{(applications.data?.items ?? []).map((app) => <div key={app.id} className='flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm'><span className='min-w-0'><span className='font-medium'>{userLabel(app.user_id, app.username)}</span>{app.email ? <span className='text-muted-foreground'> · {app.email}</span> : null}<span className='text-muted-foreground'> · {modeName(app.mode, t)}</span></span><div className='flex gap-2'><Button size='sm' onClick={() => setApprove(app)}>{t('Approve')}</Button><Button size='sm' variant='outline' onClick={() => setReject(app)}>{t('Reject')}</Button></div></div>)}</div>}
    </section>
    <section className='grid gap-2'>
      <h3 className='font-semibold'>{t('Partners')}</h3>
      {(partners.data?.items ?? []).length === 0 ? <p className='text-sm text-muted-foreground'>{t('No partners yet')}</p> : <div className='grid gap-2'>{(partners.data?.items ?? []).map((partner) => <div key={partner.id} className='grid gap-2 rounded-lg border p-3 text-sm'>
        <div className='flex flex-wrap items-center justify-between gap-2'><div className='flex flex-wrap items-baseline gap-x-2'><span className='font-medium'>{userLabel(partner.user_id, partner.username)}</span>{partner.email ? <span className='text-xs text-muted-foreground'>{partner.email}</span> : null}</div><Badge variant='secondary'>{t(partner.status)}</Badge></div>
        <div className='text-muted-foreground'>{t('Plan')}: {planLabel(planCards, partner.current_plan_version_id, t)} · {t('Monthly budget')}: {cny(partner.monthly_budget_fen, i18n.language)} · {t('Used')}: {cny(partner.used_fen ?? 0, i18n.language)}</div>
        <div className='flex flex-wrap gap-2'>
          <Button size='sm' variant='outline' onClick={() => setBudget({ partner, value: (partner.monthly_budget_fen / 100).toFixed(2) })}>{t('Budget')}</Button>
          {partner.status === 'active' ? <Button size='sm' variant='outline' onClick={() => setRebind({ partner, mode: planCards[0]?.mode ?? 'quality_first_funding' })}>{t('Change plan')}</Button> : null}
          {partner.status === 'active' ? <Button size='sm' variant='outline' onClick={() => setStatus({ partner, status: 'paused', reason: '' })}>{t('Pause')}</Button> : null}
          {partner.status === 'paused' ? <Button size='sm' variant='outline' onClick={() => setStatus({ partner, status: 'active', reason: '' })}>{t('Resume')}</Button> : null}
          {partner.status !== 'terminated' ? <Button size='sm' variant='destructive' onClick={() => setStatus({ partner, status: 'terminated', reason: '' })}>{t('Terminate')}</Button> : null}
        </div>
      </div>)}</div>}
    </section>

    {addOpen ? <AddPartnerDialog cards={planCards} onClose={() => setAddOpen(false)} onSave={(userID, mode, budgetFen) => addMutation.mutate({ userID, mode, budgetFen })} pending={addMutation.isPending} /> : null}
    {approve ? <Dialog open title={`${t('Approve')} · ${userLabel(approve.user_id, approve.username)}`} footer={<><Button variant='outline' onClick={() => setApprove(undefined)}>{t('Cancel')}</Button><Button onClick={() => { const budgetFen = readBudget('approve-budget', true); if (budgetFen === null) { toast.error(t('Invalid amount')); return } approveMutation.mutate({ app: approve, budgetFen }) }} disabled={approveMutation.isPending}>{t('Save')}</Button></>} onOpenChange={(open) => { if (!open) setApprove(undefined) }}><div className='grid gap-2'><Label>{t('Monthly budget (CNY)')}</Label><Input id='approve-budget' inputMode='decimal' defaultValue='1000' /></div></Dialog> : null}
    {reject ? <Dialog open title={`${t('Reject')} · ${userLabel(reject.user_id, reject.username)}`} footer={<><Button variant='outline' onClick={() => setReject(undefined)}>{t('Cancel')}</Button><Button onClick={() => { const reason = readText('reject-reason'); if (!reason) { toast.error(t('Required')); return } rejectMutation.mutate({ app: reject, reason }) }} disabled={rejectMutation.isPending}>{t('Save')}</Button></>} onOpenChange={(open) => { if (!open) setReject(undefined) }}><div className='grid gap-2'><Label>{t('Reason')}</Label><Input id='reject-reason' /></div></Dialog> : null}
    {budget ? <Dialog open title={`${t('Budget')} · ${userLabel(budget.partner.user_id, budget.partner.username)}`} footer={<><Button variant='outline' onClick={() => setBudget(undefined)}>{t('Cancel')}</Button><Button onClick={() => { const budgetFen = readBudget('budget-value', false); if (budgetFen === null) { toast.error(t('Invalid amount')); return } budgetMutation.mutate({ partner: budget.partner, budgetFen }) }} disabled={budgetMutation.isPending}>{t('Save')}</Button></>} onOpenChange={(open) => { if (!open) setBudget(undefined) }}><div className='grid gap-2'><Label>{t('Monthly budget (CNY)')}</Label><Input id='budget-value' inputMode='decimal' defaultValue={budget.value} /></div></Dialog> : null}
    {rebind ? <Dialog open title={`${t('Change plan')} · ${userLabel(rebind.partner.user_id, rebind.partner.username)}`} footer={<><Button variant='outline' onClick={() => setRebind(undefined)}>{t('Cancel')}</Button><Button onClick={() => rebindMutation.mutate({ partner: rebind.partner, mode: rebind.mode })} disabled={rebindMutation.isPending}>{t('Save')}</Button></>} onOpenChange={(open) => { if (!open) setRebind(undefined) }}><div className='grid gap-2'><Label>{t('Plan')}</Label><select className='h-9 rounded-md border bg-transparent px-2' value={rebind.mode} onChange={(e) => setRebind({ ...rebind, mode: modeOf(e.target.value) })}>{planCards.map((card) => <option key={card.mode} value={card.mode}>{modeName(card.mode, t)}</option>)}</select></div></Dialog> : null}
    {status ? <Dialog open title={`${t('Status')} · ${userLabel(status.partner.user_id, status.partner.username)}`} footer={<><Button variant='outline' onClick={() => setStatus(undefined)}>{t('Cancel')}</Button><Button onClick={() => { if (status.status === 'terminated' && !status.reason.trim()) { toast.error(t('Required')); return } statusMutation.mutate(status) }} disabled={statusMutation.isPending}>{t('Save')}</Button></>} onOpenChange={(open) => { if (!open) setStatus(undefined) }}><div className='grid gap-2'><Label>{t('Status')}</Label><select className='h-9 rounded-md border bg-transparent px-2' value={status.status} onChange={(e) => setStatus({ ...status, status: e.target.value })}><option value='active'>{t('Active')}</option><option value='paused'>{t('Paused')}</option><option value='terminated'>{t('Terminated')}</option></select><Label>{t('Reason')}</Label><Input value={status.reason} onChange={(e) => setStatus({ ...status, reason: e.target.value })} /></div></Dialog> : null}
  </div>
}

function AddPartnerDialog(props: { cards: PlanCard[]; onClose: () => void; onSave: (userID: number, mode: Mode, budgetFen: number) => void; pending: boolean }) {
  const { t } = useTranslation()
  const [userID, setUserID] = useState('')
  const [mode, setMode] = useState<Mode>(props.cards[0]?.mode ?? 'quality_first_funding')
  const [budget, setBudget] = useState('1000')
  return <Dialog open title={t('Add partner')} footer={<><Button variant='outline' onClick={props.onClose}>{t('Cancel')}</Button><Button disabled={props.pending || !userID || !budget} onClick={() => props.onSave(Number(userID), mode, Math.round(Number(budget) * 100))}>{t('Save')}</Button></>} onOpenChange={(open) => { if (!open) props.onClose() }}><div className='grid gap-3'><div className='grid gap-1'><Label>{t('User ID')}</Label><Input inputMode='numeric' value={userID} onChange={(e) => setUserID(e.target.value)} /></div><div className='grid gap-1'><Label>{t('Plan')}</Label><select className='h-9 rounded-md border bg-transparent px-2' value={mode} onChange={(e) => setMode(modeOf(e.target.value))}>{props.cards.map((card) => <option key={card.mode} value={card.mode}>{modeName(card.mode, t)}</option>)}</select></div><div className='grid gap-1'><Label>{t('Monthly budget (CNY)')}</Label><Input inputMode='decimal' value={budget} onChange={(e) => setBudget(e.target.value)} /></div></div></Dialog>
}
