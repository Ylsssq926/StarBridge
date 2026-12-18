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
import { useEffect, useRef } from 'react'

import { getUserBillingHistory } from '../api'

const PAYMENT_POLL_INTERVAL_MS = 5000
const PAYMENT_POLL_TIMEOUT_MS = 5 * 60 * 1000

export function usePaymentRefresh(
  tradeNo: string | null,
  refreshUser: (silent?: boolean) => void | Promise<void>,
  onTopupSucceeded: () => void
) {
  const onTopupSucceededRef = useRef(onTopupSucceeded)
  useEffect(() => {
    onTopupSucceededRef.current = onTopupSucceeded
  }, [onTopupSucceeded])

  useEffect(() => {
    const handleReturn = () => {
      if (document.visibilityState === 'visible') {
        void refreshUser(true)
      }
    }
    window.addEventListener('focus', handleReturn)
    document.addEventListener('visibilitychange', handleReturn)
    return () => {
      window.removeEventListener('focus', handleReturn)
      document.removeEventListener('visibilitychange', handleReturn)
    }
  }, [refreshUser])

  useEffect(() => {
    if (!tradeNo) return
    let cancelled = false
    let completed = false

    const checkTrade = async () => {
      if (cancelled || completed) return
      try {
        const response = await getUserBillingHistory(1, 10)
        if (cancelled || completed) return
        if (!response.success || !response.data) return
        const record = response.data.items.find(
          (item) => item.trade_no === tradeNo
        )
        if (record?.status === 'success') {
          completed = true
          onTopupSucceededRef.current()
        }
      } catch {
        // Best effort: focus refresh still updates the balance after returning
      }
    }

    const handleVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkTrade()
      }
    }
    const interval = window.setInterval(handleVisible, PAYMENT_POLL_INTERVAL_MS)
    const timeout = window.setTimeout(() => {
      cancelled = true
    }, PAYMENT_POLL_TIMEOUT_MS)
    window.addEventListener('focus', handleVisible)
    document.addEventListener('visibilitychange', handleVisible)
    return () => {
      cancelled = true
      window.clearInterval(interval)
      window.clearTimeout(timeout)
      window.removeEventListener('focus', handleVisible)
      document.removeEventListener('visibilitychange', handleVisible)
    }
  }, [tradeNo])
}
