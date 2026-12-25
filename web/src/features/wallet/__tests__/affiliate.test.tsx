import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { AffiliateRewardsCard } from '../components/affiliate-rewards-card'
import type { AffiliateSummary } from '../types'

const response = (data: unknown) => ({ data: { success: true, data } })
const wrap = (children: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>{children}</QueryClientProvider>)
const props = { user: null, affiliateLink: 'https://example.com/sign-up?aff=123', onTransfer: vi.fn() }
const plans = [{ mode: 'quality_first_funding', plan_key: 'quality_first_funding', version: 1, revision: 1, enabled: true, plan_version_id: 1, rules_json: '{}' }, { mode: 'volume_first_funding', plan_key: 'volume_first_funding', version: 1, revision: 1, enabled: true, plan_version_id: 2, rules_json: '{}' }]

afterEach(() => vi.restoreAllMocks())

it('applies with the selected plan instead of self-switching later', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response({ items: plans }))
  const post = vi.spyOn(api, 'post').mockResolvedValue(response({}))
  const summary: AffiliateSummary = { partner: null, application: null, selection_version: 0, plan: null, invites: 0, pending_fen: 0, available_quota: 0, net_reward_fen: 0, receivable_quota: 0, blocked_reason: '' }
  wrap(<AffiliateRewardsCard {...props} summary={summary} />)
  const user = userEvent.setup()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled())
  await user.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(post).toHaveBeenCalledWith('/api/affiliate/self/applications', { mode: 'quality_first_funding' }))
})

it('shows the bound plan and does not offer self-selection to an active partner', () => {
  const rules = JSON.stringify({ mode: 'quality_first_funding', quality: { minimum_fen: 2000, base_rate_bps: 800, upper_tier_minimum_fen: 20000, upper_rate_bps: 1000, per_invitee_cap_fen: 5000, window_seconds: 2592000 } })
  const summary: AffiliateSummary = { partner: { id: 1, user_id: 2, status: 'active', allowed_plan_version_ids: '[1]', current_plan_version_id: 1, starts_at: 0, ends_at: null }, application: null, selection_version: 1, plan: { id: 1, plan_key: 'quality_first_funding', version: 1, mode: 'quality_first_funding', rules_json: rules }, invites: 0, pending_fen: 0, available_quota: 0, net_reward_fen: 0, receivable_quota: 0, blocked_reason: '' }
  wrap(<AffiliateRewardsCard {...props} summary={summary} />)
  expect(screen.getByText(/Tiered first top-up/)).toBeVisible()
  expect(screen.getByText(/Within 30 days of registration/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
})
