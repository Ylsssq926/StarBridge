import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { PlanCardsPanel } from '../components/plan-cards-panel'

const response = (data: unknown) => ({ data: { success: true, data } })
const cards = [
  { mode: 'quality_first_funding', plan_key: 'quality_first_funding', version: 1, revision: 1, enabled: true, plan_version_id: 1, rules_json: JSON.stringify({ mode: 'quality_first_funding', quality: { minimum_fen: 2000, base_rate_bps: 800, upper_tier_minimum_fen: 20000, upper_rate_bps: 1000, per_invitee_cap_fen: 5000, window_seconds: 2592000 } }) },
  { mode: 'volume_first_funding', plan_key: 'volume_first_funding', version: 1, revision: 1, enabled: true, plan_version_id: 2, rules_json: JSON.stringify({ mode: 'volume_first_funding', volume: { minimum_fen: 2000, rate_bps: 1500, per_invitee_cap_fen: 1000, window_seconds: 2592000 } }) },
  { mode: 'consumption_window', plan_key: 'consumption_window', version: 1, revision: 1, enabled: true, plan_version_id: 3, rules_json: JSON.stringify({ mode: 'consumption_window', consumption: { activation_minimum_fen: 2000, rate_bps: 500, per_invitee_cap_fen: 5000, window_seconds: 2592000 } }) },
]

afterEach(() => vi.restoreAllMocks())

it('saves a plan card without release or date fields', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response({ items: cards }))
  const put = vi.spyOn(api, 'put').mockResolvedValue(response({}))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PlanCardsPanel /></QueryClientProvider>)
  const user = userEvent.setup()
  expect(await screen.findByText('Tiered first top-up')).toBeVisible()
  expect(screen.queryByText('Release key')).toBeNull()
  const rates = screen.getAllByLabelText('Base commission rate (%)')
  fireEvent.change(rates[0], { target: { value: '9' } })
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() => expect(put).toHaveBeenCalledWith('/api/affiliate/admin/plan-cards/quality_first_funding', expect.objectContaining({ expected_revision: 1, rules: expect.objectContaining({ mode: 'quality_first_funding', quality: expect.objectContaining({ base_rate_bps: 900 }) }) })))
})
