import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { AffiliateRewardsCard } from '../components/affiliate-rewards-card'
import type { AffiliateSummary } from '../types'

vi.mock('@tanstack/react-router', () => ({
  Link: (props: { children?: ReactNode; className?: string; to?: string; hash?: string }) => (
    <a href={`${props.to ?? ''}${props.hash ? `#${props.hash}` : ''}`} className={props.className}>
      {props.children}
    </a>
  ),
}))

const response = (data: unknown) => ({ data: { success: true, data } })
const wrap = (children: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      {children}
    </QueryClientProvider>
  )
const props = { user: null, affiliateLink: 'https://example.com/sign-up?aff=123', onTransfer: vi.fn() }
const plans = [
  {
    mode: 'volume_first_funding',
    plan_key: 'volume_first_funding',
    version: 1,
    revision: 1,
    enabled: true,
    plan_version_id: 2,
    rules_json: JSON.stringify({
      mode: 'volume_first_funding',
      volume: { minimum_fen: 2000, rate_bps: 1500, per_invitee_cap_fen: 1000, window_seconds: 2592000 },
    }),
  },
  {
    mode: 'quality_first_funding',
    plan_key: 'quality_first_funding',
    version: 1,
    revision: 1,
    enabled: true,
    plan_version_id: 1,
    rules_json: JSON.stringify({
      mode: 'quality_first_funding',
      quality: { minimum_fen: 2000, base_rate_bps: 800, upper_tier_minimum_fen: 20000, upper_rate_bps: 1000, per_invitee_cap_fen: 5000, window_seconds: 2592000 },
    }),
  },
]
const emptySummary: AffiliateSummary = {
  partner: null,
  application: null,
  selection_version: 0,
  plan: null,
  invites: 0,
  pending_fen: 0,
  available_quota: 0,
  net_reward_fen: 0,
  receivable_quota: 0,
  blocked_reason: '',
}

afterEach(() => vi.restoreAllMocks())

it('applies with the selected plan instead of self-switching later', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response({ items: plans }))
  const post = vi.spyOn(api, 'post').mockResolvedValue(response({}))
  wrap(<AffiliateRewardsCard {...props} summary={emptySummary} />)
  const user = userEvent.setup()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Submit application' })).toBeEnabled())
  // Plans are listed in the public order (big top-up first) even if the API returns them unsorted.
  const radios = screen.getAllByRole('radio')
  expect(radios[0]).toHaveAccessibleName(/Big first top-up/)
  expect(radios[0]).toHaveAttribute('aria-checked', 'true')
  await user.click(screen.getByRole('radio', { name: /New-customer first top-up/ }))
  expect(screen.getByRole('radio', { name: /New-customer first top-up/ })).toHaveAttribute('aria-checked', 'true')
  await user.click(screen.getByRole('button', { name: 'Submit application' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/affiliate/self/applications', { mode: 'volume_first_funding' })
  )
})

it('preselects the plan passed from the partner page', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response({ items: plans }))
  wrap(
    <AffiliateRewardsCard
      {...props}
      summary={emptySummary}
      initialAffiliatePlan='volume_first_funding'
    />
  )
  await waitFor(() => expect(screen.getAllByRole('radio')).toHaveLength(2))
  expect(screen.getByRole('radio', { name: /New-customer first top-up/ })).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByText(/first single top-up of ¥20.00 earns 15%/)).toBeVisible()
})

it('explains the selected plan and shows enlargeable posters without sending applicants to /partner', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response({ items: plans }))
  wrap(<AffiliateRewardsCard {...props} summary={emptySummary} />)
  const user = userEvent.setup()
  await waitFor(() => expect(screen.getAllByRole('radio')).toHaveLength(2))

  // Selected plan shows its full rules inline (not a one-liner or a link away).
  expect(screen.getByText(/earns 8%/)).toBeVisible()
  expect(screen.getByText(/earns 10%/)).toBeVisible()
  await user.click(screen.getByRole('radio', { name: /New-customer first top-up/ }))
  expect(screen.getByText(/first single top-up of ¥20.00 earns 15%/)).toBeVisible()

  // No detour links; the five recruitment posters are shown here and enlarge in place.
  expect(screen.queryByRole('link', { name: /Partner Program/ })).toBeNull()
  expect(screen.queryByRole('link', { name: /Full rules and posters/ })).toBeNull()
  expect(screen.queryByRole('link', { name: /View all 5 posters/ })).toBeNull()
  const posterButtons = screen
    .getAllByRole('button')
    .filter((button) => button.querySelector('img[src*="/brand/partner/"]'))
  expect(posterButtons).toHaveLength(5)
  await user.click(posterButtons[0])
  const viewer = await screen.findByRole('dialog', { name: 'Recruitment cover' })
  expect(within(viewer).getByText('Poster 1 of 5')).toBeVisible()
  expect(within(viewer).getByRole('link', { name: /Save picture/ })).toHaveAttribute(
    'href',
    '/brand/partner/01-cover.webp'
  )
})

it('shows the bound plan and does not offer self-selection to an active partner', () => {
  const rules = JSON.stringify({
    mode: 'quality_first_funding',
    quality: { minimum_fen: 2000, base_rate_bps: 800, upper_tier_minimum_fen: 20000, upper_rate_bps: 1000, per_invitee_cap_fen: 5000, window_seconds: 2592000 },
  })
  const summary: AffiliateSummary = {
    partner: { id: 1, user_id: 2, status: 'active', allowed_plan_version_ids: '[1]', current_plan_version_id: 1, starts_at: 0, ends_at: null },
    application: null,
    selection_version: 1,
    plan: { id: 1, plan_key: 'quality_first_funding', version: 1, mode: 'quality_first_funding', rules_json: rules },
    invites: 0,
    pending_fen: 0,
    available_quota: 0,
    net_reward_fen: 0,
    receivable_quota: 0,
    blocked_reason: '',
  }
  wrap(<AffiliateRewardsCard {...props} summary={summary} />)
  expect(screen.getByText(/Big first top-up/)).toBeVisible()
  expect(screen.getByText(/Within 30 days of registration/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Submit application' })).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.queryByRole('link', { name: /View all 5 posters/ })).toBeNull()
})

it('opens the share dialog with the link and three enlargeable user-facing pictures', async () => {
  const summary: AffiliateSummary = {
    partner: { id: 1, user_id: 2, status: 'active', allowed_plan_version_ids: '[1]', current_plan_version_id: 1, starts_at: 0, ends_at: null },
    application: null,
    selection_version: 1,
    plan: { id: 1, plan_key: 'volume_first_funding', version: 1, mode: 'volume_first_funding', rules_json: '{}' },
    invites: 2,
    pending_fen: 0,
    available_quota: 0,
    net_reward_fen: 0,
    receivable_quota: 0,
    blocked_reason: '',
  }
  wrap(<AffiliateRewardsCard {...props} summary={summary} />)
  const user = userEvent.setup()
  expect(screen.queryByRole('dialog')).toBeNull()

  await user.click(screen.getByRole('button', { name: 'Share link' }))
  const shareDialog = await screen.findByRole('dialog')
  expect(within(shareDialog).getByText('Share with friends')).toBeVisible()
  expect(within(shareDialog).getByDisplayValue(props.affiliateLink)).toBeVisible()
  const pictures = within(shareDialog).getAllByRole('img')
  expect(pictures).toHaveLength(3)
  expect(pictures[0]).toHaveAttribute('src', '/brand/share/01-multimodal.webp')
  expect(pictures[1]).toHaveAttribute('src', '/brand/share/02-tools.webp')
  expect(pictures[2]).toHaveAttribute('src', '/brand/share/03-billing.webp')

  // The pictures are the user-facing kit, not the five recruitment posters.
  expect(pictures[0]).toHaveAccessibleName(/one Key/i)
  expect(within(shareDialog).queryByText(/agent|partner program|commission/i)).toBeNull()

  // Tapping a picture opens the larger view with prev/next and a save link.
  await user.click(pictures[0])
  const zoomDialog = await screen.findByRole('dialog', { name: 'One Key, every modality' })
  expect(within(zoomDialog).getByText('Poster 1 of 3')).toBeVisible()
  const save = within(zoomDialog).getByRole('link', { name: /Save picture/ })
  expect(save).toHaveAttribute('href', '/brand/share/01-multimodal.webp')
  expect(save).toHaveAttribute('download')

  await user.click(within(zoomDialog).getByRole('button', { name: /Next poster/ }))
  expect(await screen.findByRole('dialog', { name: 'Plug in the tools you already use' })).toBeVisible()
})

it('shows the pending application without the application form', () => {
  const summary: AffiliateSummary = {
    ...emptySummary,
    application: { id: 3, mode: 'consumption_window', status: 'pending', reason: '', created_at: 0 },
  }
  wrap(<AffiliateRewardsCard {...props} summary={summary} />)
  expect(screen.getByText(/Application pending/)).toHaveTextContent('Spending rebate')
  expect(screen.queryByRole('button', { name: 'Submit application' })).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
})
