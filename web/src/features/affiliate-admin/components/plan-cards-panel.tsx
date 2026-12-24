import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { handleServerError } from '@/lib/handle-server-error'
import { planCardsQuery, savePlanCard } from '../api'
import { modeName } from '../lib/plan-form'
import { rulesSchema, type PlanCard, type Rules } from '../types'

function readCardRules(card: PlanCard): Rules | undefined {
  try {
    const parsed = rulesSchema.safeParse(JSON.parse(card.rules_json))
    return parsed.success && parsed.data.mode === card.mode ? parsed.data : undefined
  } catch {
    return undefined
  }
}

function money(value: number): string {
  return (value / 100).toFixed(2)
}

function rate(value: number): string {
  return (value / 100).toFixed(2)
}

function PlanCardEditor(props: { card: PlanCard }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const rules = readCardRules(props.card)
  const [values, setValues] = useState(() => {
    if (rules?.mode === 'quality_first_funding') return { minimum: money(rules.quality.minimum_fen), rate: rate(rules.quality.base_rate_bps), upper: money(rules.quality.upper_tier_minimum_fen), upperRate: rate(rules.quality.upper_rate_bps), cap: money(rules.quality.per_invitee_cap_fen) }
    if (rules?.mode === 'volume_first_funding') return { minimum: money(rules.volume.minimum_fen), rate: rate(rules.volume.rate_bps), upper: '', upperRate: '', cap: money(rules.volume.per_invitee_cap_fen) }
    if (rules?.mode === 'consumption_window') return { minimum: money(rules.consumption.activation_minimum_fen), rate: rate(rules.consumption.rate_bps), upper: '', upperRate: '', cap: money(rules.consumption.per_invitee_cap_fen) }
    return { minimum: '', rate: '', upper: '', upperRate: '', cap: '' }
  })
  const save = useMutation({
    mutationFn: async () => {
      const minimum = Math.round(Number(values.minimum) * 100)
      const baseRate = Math.round(Number(values.rate) * 100)
      const cap = Math.round(Number(values.cap) * 100)
      const shared = { per_invitee_cap_fen: cap, window_seconds: 30 * 86400 }
      let next: Rules
      if (props.card.mode === 'quality_first_funding') {
        next = { mode: props.card.mode, quality: { ...shared, minimum_fen: minimum, base_rate_bps: baseRate, upper_tier_minimum_fen: Math.round(Number(values.upper) * 100), upper_rate_bps: Math.round(Number(values.upperRate) * 100) } }
      } else if (props.card.mode === 'volume_first_funding') {
        next = { mode: props.card.mode, volume: { ...shared, minimum_fen: minimum, rate_bps: baseRate } }
      } else {
        next = { mode: props.card.mode, consumption: { ...shared, activation_minimum_fen: minimum, rate_bps: baseRate } }
      }
      if (minimum <= 0 || baseRate < 0 || cap < 0) throw new Error(t('Invalid amount'))
      await savePlanCard(props.card.mode, next, props.card.revision)
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: planCardsQuery.queryKey })
      toast.success(t('Saved'))
    },
    onError: (error) => handleServerError(error),
  })
  const change = (key: keyof typeof values, value: string) => setValues((current) => ({ ...current, [key]: value }))
  return (
    <Card className='min-w-0'>
      <CardContent className='grid gap-3 p-4'>
        <div className='flex items-center justify-between gap-2'>
          <h3 className='font-semibold'>{modeName(props.card.mode, t)}</h3>
          <span className='text-xs text-muted-foreground'>{t('30 days')}</span>
        </div>
        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='grid gap-1'><Label>{props.card.mode === 'consumption_window' ? t('Activation top-up (CNY)') : t('Minimum top-up (CNY)')}</Label><Input aria-label={props.card.mode === 'consumption_window' ? t('Activation top-up (CNY)') : t('Minimum top-up (CNY)')} inputMode='decimal' value={values.minimum} onChange={(e) => change('minimum', e.target.value)} /></div>
          <div className='grid gap-1'><Label>{t('Rate (%)')}</Label><Input aria-label={t('Rate (%)')} inputMode='decimal' value={values.rate} onChange={(e) => change('rate', e.target.value)} /></div>
          {props.card.mode === 'quality_first_funding' ? <>
            <div className='grid gap-1'><Label>{t('Upper tier starts at (CNY)')}</Label><Input aria-label={t('Upper tier starts at (CNY)')} inputMode='decimal' value={values.upper} onChange={(e) => change('upper', e.target.value)} /></div>
            <div className='grid gap-1'><Label>{t('Upper rate (%)')}</Label><Input aria-label={t('Upper rate (%)')} inputMode='decimal' value={values.upperRate} onChange={(e) => change('upperRate', e.target.value)} /></div>
          </> : null}
          <div className='grid gap-1'><Label>{t('Cap per invitee (CNY)')}</Label><Input aria-label={t('Cap per invitee (CNY)')} inputMode='decimal' value={values.cap} onChange={(e) => change('cap', e.target.value)} /></div>
        </div>
        <div className='flex justify-end'><Button size='sm' disabled={save.isPending} onClick={() => save.mutate()}>{t('Save')}</Button></div>
      </CardContent>
    </Card>
  )
}

export function PlanCardsPanel() {
  const { t } = useTranslation()
  const cards = useQuery(planCardsQuery)
  if (cards.isPending) return <p className='text-sm text-muted-foreground'>{t('Loading')}</p>
  if (cards.isError) return <p className='text-sm text-destructive'>{t('Unable to load plans')}</p>
  return <div className='grid gap-3 md:grid-cols-2 xl:grid-cols-3'>{(cards.data ?? []).map((card) => <PlanCardEditor key={card.mode} card={card} />)}</div>
}
