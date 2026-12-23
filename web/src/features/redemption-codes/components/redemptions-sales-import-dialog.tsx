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
import { toast } from 'sonner'
import { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'
import { cny } from '@/features/affiliate-admin/lib/plan-form'

import {
  confirmAffiliateSaleProofs,
  previewAffiliateSaleProofs,
  type AffiliateSaleProofItem,
} from '../api'

interface PreviewResult {
  items: Array<{
    redemption_id: number
    status: string
    reason?: string
    face_value_fen: number
    face_value_quota: number
  }>
  created: number
  existing: number
  rejected: number
  snapshot?: { price: string; quota_per_unit: string }
}

const fen = z
  .string()
  .trim()
  .regex(/^\d+(?:[.,]\d{1,2})?$/)
  .transform((value) => {
    const [whole, fraction = ''] = value.split(/[.,]/)
    return Number(whole + fraction.padEnd(2, '0'))
  })
  .pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER))
const quota = z
  .string()
  .trim()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER))

function parseLines(
  input: string,
  face_value_fen: number,
  face_value_quota: number,
  batch_reference: string
): AffiliateSaleProofItem[] {
  const rows = input.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (rows.length === 0 || rows.length > 500) {
    throw new Error('Enter between 1 and 500 codes or IDs')
  }
  if (rows.some((line) => line.length > 512)) {
    throw new Error('A code or ID is too long')
  }
  const unique = new Set<string>()
  return rows.map((value) => {
    const id = /^\d+$/.test(value) ? Number(value) : undefined
    if (id != null && (!Number.isSafeInteger(id) || id <= 0)) {
      throw new Error('Invalid redemption ID')
    }
    const identity = id == null ? `code:${value}` : `id:${id}`
    if (unique.has(identity)) throw new Error('Remove duplicate codes or IDs before preview')
    unique.add(identity)
    return {
      ...(id == null ? { code: value } : { redemption_id: id }),
      face_value_fen,
      face_value_quota,
      batch_reference,
    }
  })
}

const labels: Record<string, string> = {
  matched: 'Matched',
  duplicate: 'Duplicate',
  existing: 'Already imported',
  unknown: 'Unknown code',
  conflict: 'Conflict',
  redeemed: 'Redeemed',
  rejected: 'Rejected',
}

export function RedemptionsSalesImportDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirmed: () => void
}) {
  const { t, i18n } = useTranslation()
  const [codes, setCodes] = useState('')
  const [batch, setBatch] = useState('')
  const [face, setFace] = useState('')
  const [faceQuota, setFaceQuota] = useState('')
  const [preview, setPreview] = useState<PreviewResult>()
  const [confirming, setConfirming] = useState(false)
  const [sending, setSending] = useState(false)
  const reset = () => {
    setCodes('')
    setBatch('')
    setFace('')
    setFaceQuota('')
    setPreview(undefined)
    setConfirming(false)
  }
  const close = () => {
    if (!sending) {
      props.onOpenChange(false)
      reset()
    }
  }
  const invalidatePreview = () => {
    setPreview(undefined)
    setConfirming(false)
  }
  const readItems = (): AffiliateSaleProofItem[] | undefined => {
    const checkedFen = fen.safeParse(face)
    const checkedQuota = quota.safeParse(faceQuota)
    if (!checkedFen.success) {
      toast.error(t('Enter a valid face value in CNY'))
      return undefined
    }
    if (!checkedQuota.success) {
      toast.error(t('Enter a valid face value in quota units'))
      return undefined
    }
    if (!batch.trim() || batch.trim().length > 191) {
      toast.error(t('Enter a valid batch reference'))
      return undefined
    }
    try {
      return parseLines(codes, checkedFen.data, checkedQuota.data, batch.trim())
    } catch (error) {
      toast.error(t((error as Error).message))
      return undefined
    }
  }
  const loadPreview = async () => {
    const items = readItems()
    if (!items) return
    setSending(true)
    try {
      const result = await previewAffiliateSaleProofs({ items })
      if (result.success && result.data) {
        setPreview(result.data)
        setConfirming(false)
      } else {
        handleServerError(result, t('Preview failed'))
      }
    } catch (error) {
      handleServerError(error, t('Preview failed'))
    } finally {
      setSending(false)
    }
  }
  const confirm = async () => {
    if (!preview) return
    const items = readItems()
    if (!items) return
    setSending(true)
    try {
      const result = await confirmAffiliateSaleProofs({
        items,
        snapshot: preview.snapshot,
      })
      if (result.success && result.data) {
        setPreview({ ...preview, ...result.data, snapshot:result.data.snapshot??preview.snapshot })
        setConfirming(true)
        props.onConfirmed()
        toast.success(t('Sales list confirmed. Review any changed results.'))
      } else {
        handleServerError(result, t('Confirmation failed'))
      }
    } catch (error) {
      handleServerError(error, t('Confirmation failed'))
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => open ? props.onOpenChange(true) : close()}
      title={t('Import sold codes')}
      description={t('This list must contain sold paid codes. Code face value may differ from its selling price. Import preview and final confirmation are required.')}
      contentClassName='sm:max-w-2xl'
      footer={
        confirming ? (
          <Button variant='outline' onClick={close}>{t('Done')}</Button>
        ) : (
          <>
            <Button variant='outline' disabled={sending} onClick={() => void loadPreview()}>{t('Preview')}</Button>
            <Button disabled={sending || !preview} onClick={() => void confirm()}>{t('Confirm paid sales')}</Button>
          </>
        )
      }
    >
      {!preview&&<div className='grid gap-3 sm:grid-cols-2'>
        <div className='grid gap-1.5'><Label htmlFor='affiliate-sale-batch'>{t('Batch reference')}</Label><Input id='affiliate-sale-batch' value={batch} maxLength={191} onChange={(event) => { setBatch(event.target.value); invalidatePreview() }} /></div>
        <div className='grid gap-1.5'><Label htmlFor='affiliate-sale-face'>{t('Face value (CNY)')}</Label><Input id='affiliate-sale-face' value={face} inputMode='decimal' onChange={(event) => { setFace(event.target.value); invalidatePreview() }} /></div>
        <div className='grid gap-1.5'><Label htmlFor='affiliate-sale-quota'>{t('Face value (quota)')}</Label><Input id='affiliate-sale-quota' value={faceQuota} inputMode='numeric' onChange={(event) => { setFaceQuota(event.target.value); invalidatePreview() }} /></div>
        <div className='grid gap-1.5 sm:col-span-2'><Label htmlFor='affiliate-sale-codes'>{t('Codes or IDs')}</Label><Textarea id='affiliate-sale-codes' value={codes} maxLength={250000} rows={6} autoComplete='off' spellCheck={false} onChange={(event) => { setCodes(event.target.value); invalidatePreview() }} /><p className='text-xs text-muted-foreground'>{t('Enter one redemption code or internal ID per line. Codes are used to locate records and are not included in financial reports.')}</p></div>
      </div>}
      {preview ? <section aria-label={t('Preview results')} className='mt-4 grid gap-3 rounded-lg border p-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap gap-2'>{Object.entries(preview.items.reduce<Record<string,number>>((totals,item)=>{totals[item.status]=(totals[item.status]??0)+1;return totals},{})).map(([status,count])=><Badge variant='secondary' key={status}>{t(labels[status]??status)} · {count}</Badge>)}</div>
          {!confirming ? <Button size='sm' variant='outline' disabled={sending} onClick={() => setPreview(undefined)}>{t('Edit list')}</Button> : null}
        </div>
        <ul className='grid max-h-56 gap-2 overflow-auto'>{preview.items.map(item=><li className='flex min-w-0 items-start justify-between gap-2 border-t pt-2 text-sm' key={item.redemption_id}><span className='min-w-0'><strong>#{item.redemption_id}</strong> <Badge variant='outline'>{t(labels[item.status]??item.status)}</Badge>{item.reason&&<span className='mt-1 block text-xs text-muted-foreground'>{t(item.reason)}</span>}</span><span className='shrink-0 text-end tabular-nums'>{cny(item.face_value_fen,i18n.language)}</span></li>)}</ul>
        {!confirming ? <p className='text-xs text-muted-foreground'>{t('Confirmation reloads each record. Results may change if codes were edited or redeemed after preview.')}</p>:null}
      </section> : null}
    </Dialog>
  )
}
