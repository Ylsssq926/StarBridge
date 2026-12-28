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
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ModelCard } from '../components/model-card'
import { ModelDetailsContent } from '../components/model-details'
import { ModelPriceCell } from '../components/model-price-cell'
import type { BillingUsageSchema, PricingModel } from '../types'

vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))

const videoSchema: BillingUsageSchema = {
  resolution: {
    enum: ['480p', '720p', '1080p', '4k'],
    description: { en: 'Output video resolution', zh: '输出视频分辨率' },
  },
  seconds: {
    type: 'number',
    unit: 'second',
    description: { en: 'Video generation unit price', zh: '视频生成单价' },
  },
}

const videoExamples = [
  { label: '480p · 5s', facts: { resolution: '480p', seconds: 5 } },
  { label: '720p · 5s', facts: { resolution: '720p', seconds: 5 } },
  { label: '1080p · 5s', facts: { resolution: '1080p', seconds: 5 } },
  { label: '4k · 5s', facts: { resolution: '4k', seconds: 5 } },
]

const videoExpr =
  'u("resolution") == "480p" ? tier("480p", u("seconds") * 0.49) : u("resolution") == "720p" ? tier("720p", u("seconds") * 0.67) : u("resolution") == "1080p" ? tier("1080p", u("seconds") * 2) : tier("4k", u("seconds") * 4.6)'

// The server marks task-only models (video) as ordinary_pricing because the
// plugin relays them, but their model_ratio is the 37.5 fallback, not a price.
const seedance: PricingModel = {
  id: 11,
  model_name: 'Seedance2.5-按秒-B2',
  quota_type: 0,
  model_ratio: 37.5,
  completion_ratio: 1,
  model_price: 0,
  enable_groups: ['视频-Seedance'],
  group_ratio: { '视频-Seedance': 1.8 },
  billing_usage_schema: videoSchema,
  billing_usage_examples: videoExamples,
  ordinary_pricing: true,
  billing_plugin_variants: [
    {
      plugin_key: 'apovideo',
      plugin_name: 'ApoVideo',
      billing_mode: 'tiered_expr',
      billing_expr: videoExpr,
      billing_usage_schema: videoSchema,
      billing_usage_examples: videoExamples,
    },
  ],
}

const requestModel: PricingModel = {
  id: 12,
  model_name: 'gpt-image-2',
  quota_type: 1,
  model_ratio: 0,
  completion_ratio: 0,
  model_price: 0.14,
  enable_groups: ['图片-特价'],
  group_ratio: { '图片-特价': 0.9 },
}

const clients: QueryClient[] = []

function renderDetails(target: PricingModel) {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { data: { groups: [] } } })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  return render(
    <QueryClientProvider client={client}>
      <ModelDetailsContent
        model={target}
        groupRatio={target.group_ratio ?? {}}
        usableGroup={Object.fromEntries(
          (target.enable_groups ?? []).map((group) => [
            group,
            { desc: '', ratio: target.group_ratio?.[group] ?? 1 },
          ])
        )}
        endpointMap={{}}
        autoGroups={[]}
        priceRate={1}
        usdExchangeRate={1}
        tokenUnit='M'
      />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  clients.forEach((client) => client.clear())
  clients.length = 0
  vi.restoreAllMocks()
})

describe('plugin task pricing display', () => {
  it('summarises a task-only video model by its per-second plugin price', () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)
    const view = render(
      <QueryClientProvider client={client}>
        <ModelCard model={seedance} onClick={vi.fn()} />
        <ModelPriceCell model={seedance} />
      </QueryClientProvider>
    )

    expect(screen.getByText('Task billing')).toBeVisible()
    // 0.49–4.6 USD/s times the 1.8 group ratio, listed per resolution tier
    // instead of one unexplained range.
    expect(view.container).toHaveTextContent(/480P\s*\$0\.882/)
    expect(view.container).toHaveTextContent(/720P\s*\$1\.206/)
    expect(view.container).toHaveTextContent(/4K\s*\$8\.28/)
    expect(view.container).toHaveTextContent(
      'USD · 4 tiers · 480P · 720P · 1080P · 4K'
    )
    expect(screen.queryByText('$0.882 – $8.28')).not.toBeInTheDocument()
    expect(view.container).toHaveTextContent('480P · 5s ≈ $4.41')
    // Structured specs replace the prose description for known video models.
    expect(view.container).toHaveTextContent('480P / 720P / 1080P / 4K')
    expect(view.container).toHaveTextContent('5–30 s')
    expect(view.container).toHaveTextContent('First/last frame not supported')
    expect(screen.queryByText('Input')).not.toBeInTheDocument()
    expect(view.container).not.toHaveTextContent('75')
    expect(view.container).not.toHaveTextContent('1M')
  })

  it('opens the plugin pricing tab without a fallback default price or ratio', () => {
    renderDetails(seedance)

    expect(screen.queryByRole('tab', { name: 'Default price' })).toBeNull()
    expect(screen.getByRole('tab', { name: /ApoVideo/ })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(
      screen.getAllByText('Video generation unit price').length
    ).toBeGreaterThan(0)
    expect(screen.queryByText('1.8x')).not.toBeInTheDocument()
    expect(screen.queryByText(/1M tokens/)).not.toBeInTheDocument()
    // The details view shows the same structured parameters as a table.
    expect(screen.getByText('Parameters')).toBeVisible()
    expect(screen.getByText('Per second')).toBeVisible()
    expect(screen.getByText('480P / 720P / 1080P / 4K')).toBeVisible()
    expect(screen.getByText('5–30 s')).toBeVisible()
    expect(screen.getByText('First/last frame not supported')).toBeVisible()
  })

  it('shows an absolute per-request price without a ratio column', () => {
    renderDetails(requestModel)

    expect(screen.queryByText('Ratio')).not.toBeInTheDocument()
    expect(screen.queryByText('0.9x')).not.toBeInTheDocument()
    expect(screen.getByText('$0.126')).toBeVisible()
  })
})
