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
import { parsePlanRules, planSummary } from '../lib/plan-summary'
import type { PlanCard, Rules } from '../types'

function readCardRules(card: PlanCard): Rules | undefined {
  const rules = parsePlanRules(card.rules_json)
  return rules?.mode === card.mode ? rules : undefined
}

function money(value: number): string {
  return (value / 100).toFixed(2)
}

function rate(value: number): string {
  return (value / 100).toFixed(2)
}

function PlanCardEditor(props: { card: PlanCard }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const rules = readCardRules(props.card)
  const thresholdLabel = props.card.mode === 'consumption_window' ? t('Activation top-up (CNY)') : t('Qualifying top-up (CNY)')
  let rateLabel = t('Commission rate (%)')
  if (props.card.mode === 'quality_first_funding') rateLabel = t('Base commission rate (%)')
  else if (props.card.mode === 'consumption_window') rateLabel = t('Consumption rebate rate (%)')
  const capLabel = t('Reward cap per invitee (CNY)')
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
        {rules ? <p className='text-xs leading-relaxed text-muted-foreground'>{planSummary(rules, t, i18n.language)}</p> : null}
        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='grid gap-1'><Label>{thresholdLabel}</Label><Input aria-label={thresholdLabel} inputMode='decimal' value={values.minimum} onChange={(e) => change('minimum', e.target.value)} /></div>
          <div className='grid gap-1'><Label>{rateLabel}</Label><Input aria-label={rateLabel} inputMode='decimal' value={values.rate} onChange={(e) => change('rate', e.target.value)} /></div>
          {props.card.mode === 'quality_first_funding' ? <>
            <div className='grid gap-1'><Label>{t('Higher tier threshold (CNY)')}</Label><Input aria-label={t('Higher tier threshold (CNY)')} inputMode='decimal' value={values.upper} onChange={(e) => change('upper', e.target.value)} /></div>
            <div className='grid gap-1'><Label>{t('Higher tier rate (%)')}</Label><Input aria-label={t('Higher tier rate (%)')} inputMode='decimal' value={values.upperRate} onChange={(e) => change('upperRate', e.target.value)} /></div>
          </> : null}
          <div className='grid gap-1'><Label>{capLabel}</Label><Input aria-label={capLabel} inputMode='decimal' value={values.cap} onChange={(e) => change('cap', e.target.value)} /></div>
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
