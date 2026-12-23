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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { nanoid } from 'nanoid'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { getSelf } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { getServerMessage, requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  getAffiliateCode,
  getAffiliatePlans,
  getAffiliateSummary,
  selectAffiliatePlan,
  transferAffiliateQuota,
} from '../api'
import { generateAffiliateLink } from '../lib'
import type { AffiliateSelectionRequest, AffiliateSummary } from '../types'

export function useAffiliate() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const transferAction = useRef<{ userId?: number; quota: number; key: string } | undefined>(undefined)
  const inFlight = useRef(false)
  const code = useQuery({
    queryKey: ['affiliate-code', userId],
    queryFn: async () => requireServerSuccess(await getAffiliateCode()).data ?? '',
  })
  const summary = useQuery({
    queryKey: ['affiliate', 'self', userId],
    queryFn: async () => requireServerSuccess(await getAffiliateSummary()).data,
    retry: false,
    meta: { errorToast: false },
  })
  const affiliateLink = generateAffiliateLink(code.data ?? '')
  const { copyToClipboard } = useCopyToClipboard()
  const transfer = useMutation({
    mutationFn: async (quota: number) => {
      if (!Number.isSafeInteger(quota) || quota <= 0) throw new Error(t('Invalid amount'))
      if (!transferAction.current || transferAction.current.userId !== userId || transferAction.current.quota !== quota) {
        transferAction.current = { userId, quota, key: nanoid() }
      }
      return requireServerSuccess(await transferAffiliateQuota({ quota, idempotency_key: transferAction.current.key }))
    },
    retry: false,
    meta: { errorToast: false },
  })

  const transferQuota = async (quota: number): Promise<boolean> => {
    if (inFlight.current) return false
    inFlight.current = true
    try {
      const response = await transfer.mutateAsync(quota)
      transferAction.current = undefined
      toast.success(getServerMessage(response) || t('Transfer successful'))
      // A refresh failure must never turn an acknowledged transfer into a retry.
      await Promise.allSettled([
        getSelf(),
        client.invalidateQueries({ queryKey: ['affiliate', 'self'] }),
        client.invalidateQueries({ queryKey: ['user'] }),
      ])
      return true
    } catch (error) {
      handleServerError(error, t('Transfer failed'))
      return false
    } finally {
      inFlight.current = false
    }
  }

  return {
    affiliateCode: code.data ?? '',
    affiliateLink,
    loading: code.isPending || summary.isPending,
    transferring: transfer.isPending,
    copyAffiliateLink: () => copyToClipboard(affiliateLink),
    transferQuota,
    refetch: code.refetch,
    summary: summary.data,
    affiliateError: summary.error,
    retryAffiliate: summary.refetch,
  }
}

export function useAffiliateSelection(summary: AffiliateSummary) {
  const client = useQueryClient()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const plans = useQuery({
    queryKey: ['affiliate', 'self', userId, 'plans'],
    queryFn: async () => requireServerSuccess(await getAffiliatePlans()).data?.items ?? [],
    enabled: Boolean(summary.partner),
    meta: { errorToast: false },
  })
  const selection = useMutation({
    mutationFn: async (input: AffiliateSelectionRequest) => requireServerSuccess(await selectAffiliatePlan(input)),
    retry: false,
    meta: { errorToast: false },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ['affiliate', 'self'] })
    },
  })
  return { plans, selection }
}
