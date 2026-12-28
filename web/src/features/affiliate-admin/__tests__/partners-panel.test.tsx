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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { PartnersPanel } from '../components/partners-panel'

const response = (data: unknown) => ({ data: { success: true, data } })

afterEach(() => vi.restoreAllMocks())

it('shows partner and applicant username and email next to the user id', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/applications')) {
      return response({
        items: [
          {
            id: 1,
            user_id: 6,
            username: 'token吞噬者',
            email: '2920895675@qq.com',
            mode: 'quality_first_funding',
            status: 'pending',
            version: 2,
            budget_fen: 100000,
            reason: '',
            created_at: 1,
          },
        ],
        total: 1,
      })
    }
    if (url.endsWith('/partners')) {
      return response({
        items: [
          {
            id: 1,
            user_id: 6,
            username: 'token吞噬者',
            email: '2920895675@qq.com',
            version: 2,
            allowed_plan_version_ids: [4],
            current_plan_version_id: 4,
            status: 'active',
            starts_at: 0,
            ends_at: null,
            monthly_budget_fen: 100000,
            used_fen: 0,
          },
        ],
        total: 1,
      })
    }
    return response({ items: [] })
  })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <PartnersPanel />
    </QueryClientProvider>
  )
  expect(await screen.findAllByText('#6 token吞噬者')).toHaveLength(2)
  expect(screen.getAllByText(/2920895675@qq\.com/)).toHaveLength(2)
})
