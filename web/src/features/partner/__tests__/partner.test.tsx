import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { Partner } from '../index'

vi.mock('@tanstack/react-router', () => ({
  Link: (props: {
    children?: ReactNode
    className?: string
    to?: string
    hash?: string
    search?: Record<string, string>
  }) => (
    <a
      href={`${props.to ?? ''}${
        props.search ? `?${new URLSearchParams(props.search).toString()}` : ''
      }${props.hash ? `#${props.hash}` : ''}`}
      className={props.className}
    >
      {props.children}
    </a>
  ),
}))

vi.mock('@/components/layout', () => ({
  PublicLayout: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}))

vi.mock('@/components/layout/components/footer', () => ({
  Footer: () => <footer>Footer</footer>,
}))

const wrap = (children: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
    >
      {children}
    </QueryClientProvider>
  )

const cards = [
  {
    mode: 'quality_first_funding',
    plan_key: 'quality_first_funding',
    version: 2,
    revision: 1,
    enabled: true,
    plan_version_id: 1,
    rules_json: JSON.stringify({
      mode: 'quality_first_funding',
      quality: {
        minimum_fen: 2000,
        base_rate_bps: 800,
        upper_tier_minimum_fen: 20000,
        upper_rate_bps: 1000,
        per_invitee_cap_fen: 5000,
        window_seconds: 2592000,
      },
    }),
  },
  {
    mode: 'volume_first_funding',
    plan_key: 'volume_first_funding',
    version: 2,
    revision: 1,
    enabled: true,
    plan_version_id: 2,
    rules_json: JSON.stringify({
      mode: 'volume_first_funding',
      volume: { minimum_fen: 2000, rate_bps: 1500, per_invitee_cap_fen: 1000, window_seconds: 2592000 },
    }),
  },
  {
    mode: 'consumption_window',
    plan_key: 'consumption_window',
    version: 2,
    revision: 1,
    enabled: true,
    plan_version_id: 3,
    rules_json: JSON.stringify({
      mode: 'consumption_window',
      consumption: { activation_minimum_fen: 2000, rate_bps: 500, per_invitee_cap_fen: 5000, window_seconds: 2592000 },
    }),
  },
]

afterEach(() => vi.restoreAllMocks())

it('renders the slim partner page: header links, plan cards, poster marquee and wallet entry', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: cards, total: cards.length } },
  })
  const { container } = wrap(<Partner />)
  expect(container.querySelector('.pp')).toBeInTheDocument()
  expect(container.querySelector('.pp')).not.toHaveAttribute('data-skin')
  expect(screen.getByRole('link', { name: /Become a partner/ })).toHaveAttribute(
    'href',
    '/wallet#affiliate-rewards'
  )
  // The marquee renders the five posters twice (seamless loop).
  expect(container.querySelectorAll('#posters .pp-marquee-track img')).toHaveLength(10)

  const plans = container.querySelector('#plans') as HTMLElement
  await waitFor(() => expect(within(plans).getByText('Big first top-up')).toBeInTheDocument())
  expect(within(plans).getByText('New-customer first top-up')).toBeInTheDocument()
  expect(within(plans).getByText('Spending rebate')).toBeInTheDocument()
  expect(within(plans).getByText('8–10%')).toBeInTheDocument()
  expect(within(plans).getByText('15%')).toBeInTheDocument()
  expect(within(plans).getByText('5%')).toBeInTheDocument()
  // Plans explain themselves in text; the posters live once, in the marquee below.
  expect(within(plans).queryAllByRole('img')).toHaveLength(0)
  // Each plan's apply link carries that plan into the wallet so the right one is preselected.
  const applyLinks = within(plans).getAllByRole('link', { name: /Apply with this plan/ })
  expect(applyLinks.map((link) => link.getAttribute('href'))).toEqual([
    '/wallet?plan=quality_first_funding#affiliate-rewards',
    '/wallet?plan=volume_first_funding#affiliate-rewards',
    '/wallet?plan=consumption_window#affiliate-rewards',
  ])
  // No FAQ repeating the plans/steps.
  expect(screen.queryByRole('button', { name: /Can I pick more than one plan/ })).toBeNull()
  expect(api.get).toHaveBeenCalledWith('/api/affiliate/plans')
})

it('falls back to the built-in plan numbers when the public endpoint fails', async () => {
  vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'))
  const { container } = wrap(<Partner />)
  const plans = container.querySelector('#plans') as HTMLElement
  await waitFor(() => expect(within(plans).getByText('8–10%')).toBeInTheDocument())
  expect(within(plans).getByText('15%')).toBeInTheDocument()
  expect(within(plans).getByText('5%')).toBeInTheDocument()
})
