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
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { usePaymentRefresh } from '../hooks/use-payment-refresh'

function billingHistoryResponse(status: 'pending' | 'success') {
  return {
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            id: 1,
            user_id: 6,
            amount: 10,
            money: 10,
            trade_no: 'order-1',
            payment_method: 'alipay',
            create_time: 1,
            status,
          },
        ],
      },
    },
  }
}

describe('usePaymentRefresh', () => {
  beforeEach(() => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('refreshes the user silently when the page regains focus', () => {
    const refreshUser = vi.fn()

    renderHook(() => usePaymentRefresh(null, refreshUser, vi.fn()))

    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    expect(refreshUser).toHaveBeenCalledWith(true)
  })

  it('polls the pending order and reports success once', async () => {
    vi.useFakeTimers()
    const refreshUser = vi.fn()
    const onTopupSucceeded = vi.fn()
    const getSpy = vi.spyOn(api, 'get')
    getSpy
      .mockResolvedValueOnce(billingHistoryResponse('pending'))
      .mockResolvedValueOnce(billingHistoryResponse('success'))

    const { rerender } = renderHook(
      ({ tradeNo }) =>
        usePaymentRefresh(tradeNo, refreshUser, onTopupSucceeded),
      { initialProps: { tradeNo: null as string | null } }
    )

    rerender({ tradeNo: 'order-1' })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(onTopupSucceeded).not.toHaveBeenCalled()

    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(onTopupSucceeded).toHaveBeenCalledTimes(1)

    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(onTopupSucceeded).toHaveBeenCalledTimes(1)
    expect(getSpy).toHaveBeenCalledTimes(2)
  })
})
