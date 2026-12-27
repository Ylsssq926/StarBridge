import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildPricingDraft,
  buildUpstreamGroupIndex,
  channelModelNames,
  findUnknownUpstreamModelFields,
  isUpstreamChannel,
  multiplierForGroup,
  planChannelPrune,
  planModelPricing,
  pricingValuesEqual,
  ratioRoundingStep,
  resolveChannelBinding,
  roundUpRatio,
} from './apophiscode-pricing-sync.mjs'

test('roundUpRatio rounds up to the site ratio bands and never drops below the target', () => {
  const cases = [
    // 1.8x default
    [0.5, 1.8, 0.9],
    [0.65, 1.8, 1.2],
    [0.45, 1.8, 0.85],
    [5, 1.8, 9],
    [0.35, 1.8, 0.65],
    [0.3, 1.8, 0.55],
    [0.16, 1.8, 0.3],
    [0.07, 1.8, 0.13],
    [1.2, 1.8, 2.2],
    [0.18, 1.8, 0.35],
    [2.4, 1.8, 4.4],
    [1, 1.8, 1.8],
    [0.23, 1.8, 0.45],
    [6, 1.8, 11],
    // 1.5x budget groups
    [0.06, 1.5, 0.09],
    [0.11, 1.5, 0.17],
    [0.16, 1.5, 0.25],
    [0.13, 1.5, 0.2],
    [0.5, 1.5, 0.75],
    [0.65, 1.5, 1],
    [1.9, 1.5, 2.9],
    [7, 1.5, 11],
    [2, 2, 4],
  ]
  for (const [upstream, multiplier, expected] of cases) {
    const value = roundUpRatio(upstream, multiplier)
    assert.equal(value, expected, `${upstream}x${multiplier}`)
    assert.ok(value >= upstream * multiplier - 1e-12, `${upstream} margin`)
  }
  assert.equal(roundUpRatio(0.16, 2), 0.35)
  assert.throws(() => roundUpRatio(0, 1.5))
  assert.throws(() => roundUpRatio(0.1, 1))
  assert.throws(() => roundUpRatio(0.1, -1))
})

test('ratioRoundingStep switches bands at 0.2 / 1 / 5 / 10', () => {
  assert.equal(ratioRoundingStep(0.19), 0.01)
  assert.equal(ratioRoundingStep(0.2), 0.05)
  assert.equal(ratioRoundingStep(0.99), 0.05)
  assert.equal(ratioRoundingStep(1), 0.1)
  assert.equal(ratioRoundingStep(4.99), 0.1)
  assert.equal(ratioRoundingStep(5), 0.5)
  assert.equal(ratioRoundingStep(9.99), 0.5)
  assert.equal(ratioRoundingStep(10), 1)
})

test('multiplierForGroup keeps budget groups at 1.5 and everything else at 1.8', () => {
  assert.equal(multiplierForGroup('GPT-特惠'), 1.5)
  assert.equal(multiplierForGroup('国产-特价'), 1.5)
  assert.equal(multiplierForGroup('Claude-满血'), 1.8)
  assert.equal(multiplierForGroup('新分组'), 1.8)
  assert.equal(multiplierForGroup('随便一个组', { multiplier: 2 }), 2)
  assert.equal(multiplierForGroup('GPT-特惠', { budgetGroups: ['别的组'] }), 1.8)
})

test('buildUpstreamGroupIndex collects ratios, model sets and per-call expression groups', () => {
  const index = buildUpstreamGroupIndex({
    group_ratio: {
      'codex - AstraFast': 0.12,
      'gemini - as 按次': 1,
      'bad group': 0,
    },
    data: [
      {
        model_name: 'gpt-6.3-astra',
        enable_groups: ['codex - AstraFast'],
      },
      {
        model_name: 'gemini-3.8-flash',
        enable_groups: ['gemini - as 按次'],
        group_billing_exprs: { 'gemini - as 按次': 'tier("按次", fixed(0.0165))' },
      },
    ],
  })
  assert.equal(index.size, 2)
  assert.deepEqual([...index.get('codex - AstraFast').models], ['gpt-6.3-astra'])
  assert.deepEqual(index.get('gemini - as 按次').fixedExprModels, [
    'gemini-3.8-flash',
  ])
  assert.equal(index.has('bad group'), false)
})

test('resolveChannelBinding keeps a previous binding while the upstream group exists', () => {
  const upstreamGroups = new Map([
    ['codex - 官KEY渠道', { ratio: 5, models: new Set(['a']), fixedExprModels: [] }],
  ])
  const result = resolveChannelBinding({
    channel: { models: 'a' },
    upstreamGroups,
    previousBinding: { upstream_group: 'codex - 官KEY渠道' },
    localGroupRatio: 7.5,
  })
  assert.equal(result.status, 'bound')
  assert.equal(result.upstreamGroup, 'codex - 官KEY渠道')
  assert.equal(result.via, 'previous')
})

test('resolveChannelBinding rebinds a renamed group from live key models', () => {
  const upstreamGroups = new Map([
    ['codex - 官KEY渠道', { ratio: 5, models: new Set(['a', 'b', 'c']), fixedExprModels: [] }],
    ['claude - 满血Max', { ratio: 1.2, models: new Set(['x']), fixedExprModels: [] }],
  ])
  const result = resolveChannelBinding({
    channel: { models: 'a' },
    upstreamGroups,
    keyModels: new Set(['a', 'b']),
    previousBinding: { upstream_group: 'codex - 官Key渠道' },
    localGroupRatio: 7.5,
    multiplier: 1.5,
  })
  assert.equal(result.status, 'bound')
  assert.equal(result.upstreamGroup, 'codex - 官KEY渠道')
  assert.equal(result.via, 'key-models-subset+ratio')
})

test('resolveChannelBinding breaks identical model sets with the local ratio target', () => {
  const models = new Set(['a', 'b'])
  const upstreamGroups = new Map([
    ['codex - 优选渠道', { ratio: 0.1, models, fixedExprModels: [] }],
    ['codex - 特惠渠道', { ratio: 0.06, models, fixedExprModels: [] }],
    ['codex - 满血Fast', { ratio: 0.3, models, fixedExprModels: [] }],
  ])
  const result = resolveChannelBinding({
    channel: { models: 'a,b' },
    upstreamGroups,
    keyModels: new Set(['a', 'b']),
    localGroupRatio: 0.45, // roundUpRatio(0.3, 1.5) = 0.45
    multiplier: 1.5,
  })
  assert.equal(result.status, 'bound')
  assert.equal(result.upstreamGroup, 'codex - 满血Fast')
  assert.equal(result.via, 'key-models-exact+ratio')
})

test('resolveChannelBinding uses channel models when the upstream key lists no models', () => {
  const upstreamGroups = new Map([
    ['seedance - 视频渠道', { ratio: 1, models: new Set(['v1', 'v2']), fixedExprModels: [] }],
    ['grok - 视频渠道', { ratio: 1, models: new Set(['g1']), fixedExprModels: [] }],
  ])
  const result = resolveChannelBinding({
    channel: { models: 'v1,v2' },
    upstreamGroups,
    keyModels: new Set(),
    localGroupRatio: 1.5,
    multiplier: 1.5,
  })
  assert.equal(result.status, 'bound')
  assert.equal(result.upstreamGroup, 'seedance - 视频渠道')
  assert.equal(result.via, 'channel-models-exact+ratio')
})

test('resolveChannelBinding reports dead keys and ambiguous ties without applying changes', () => {
  const dead = resolveChannelBinding({
    channel: { models: 'a' },
    upstreamGroups: new Map([
      ['g', { ratio: 1, models: new Set(['a']), fixedExprModels: [] }],
    ]),
    keyForbidden: true,
    localGroupRatio: 1.5,
  })
  assert.equal(dead.status, 'dead')

  const ambiguousModels = new Set(['a'])
  const ambiguous = resolveChannelBinding({
    channel: { models: 'a' },
    upstreamGroups: new Map([
      ['g1', { ratio: 0.1, models: ambiguousModels, fixedExprModels: [] }],
      ['g2', { ratio: 0.2, models: ambiguousModels, fixedExprModels: [] }],
    ]),
    keyModels: ambiguousModels,
    localGroupRatio: 99, // matches neither target
  })
  assert.equal(ambiguous.status, 'ambiguous')
  assert.match(ambiguous.reason, /ambiguous/)
  assert.equal(ambiguous.candidates.length, 2)
  assert.deepEqual(
    ambiguous.candidates.map((candidate) => candidate.name).sort(),
    ['g1', 'g2']
  )
})

test('resolveChannelBinding resolves a rename+price change when other identical groups are claimed', () => {
  const models = new Set(['a', 'b'])
  const upstreamGroups = new Map([
    ['codex - 优选渠道', { ratio: 0.1, models, fixedExprModels: [] }],
    ['codex - 特惠渠道', { ratio: 0.06, models, fixedExprModels: [] }],
    ['codex - renamed', { ratio: 0.2, models, fixedExprModels: [] }],
  ])
  const result = resolveChannelBinding({
    channel: { models: 'a,b' },
    upstreamGroups,
    keyModels: new Set(['a', 'b']),
    previousBinding: { upstream_group: 'codex - old' },
    localGroupRatio: 99, // old ratio target no longer matches any candidate
    excludeGroups: new Set(['codex - 优选渠道', 'codex - 特惠渠道']),
  })
  assert.equal(result.status, 'bound')
  assert.equal(result.upstreamGroup, 'codex - renamed')
})

test('channel helpers recognise upstream channels and split model lists', () => {
  assert.equal(
    isUpstreamChannel({ base_url: 'https://speed.apophiscode.com' }),
    true
  )
  assert.equal(
    isUpstreamChannel({ base_url: 'https://token-plan-cn.xiaomimimo.com' }),
    false
  )
  assert.deepEqual(channelModelNames({ models: 'a, b ,a,' }), ['a', 'b'])
})

test('planChannelPrune removes only models the upstream no longer offers', () => {
  const plan = planChannelPrune({
    localModels: ['a', 'claude-opus-5.5', 'b'],
    expectedModels: new Set(['a', 'b']),
  })
  assert.deepEqual(plan.stale, ['claude-opus-5.5'])
  assert.deepEqual(plan.nextModels, ['a', 'b'])
})

test('planModelPricing produces changes, skips unknowns and reports per-model errors', () => {
  const entries = new Map([
    [
      'm1',
      {
        version: 'v1',
        configured: { ModelRatio: 1, CompletionRatio: 2 },
      },
    ],
    [
      'm2',
      {
        version: 'v2',
        configured: { ModelRatio: 3, CompletionRatio: 5 },
      },
    ],
    [
      'img',
      {
        version: 'v3',
        configured: { ModelPrice: 0.1 },
      },
    ],
    [
      'missing-entry',
      undefined,
    ],
  ])
  const upstreamByModel = new Map([
    [
      'm1',
      { model_name: 'm1', quota_type: 0, model_ratio: 2, completion_ratio: 4 },
    ],
    [
      'm2',
      { model_name: 'm2', quota_type: 0, model_ratio: 3, completion_ratio: 5 },
    ],
    [
      'img',
      { model_name: 'img', quota_type: 1, model_price: 0.14 },
    ],
    [
      'bad',
      { model_name: 'bad', quota_type: 0, model_ratio: 37.5, completion_ratio: 1 },
    ],
  ])
  const plan = planModelPricing({
    models: ['m1', 'm2', 'img', 'bad', 'absent'],
    upstreamByModel,
    entries,
  })
  assert.equal(plan.changes.length, 2)
  assert.equal(plan.changes[0].model_name, 'm1')
  assert.deepEqual(plan.changes[0].pricing, {
    ModelRatio: 2,
    CompletionRatio: 4,
  })
  assert.equal(plan.changes[1].model_name, 'img')
  assert.deepEqual(plan.changes[1].pricing, { ModelPrice: 0.14 })
  assert.equal(plan.errors.length, 1)
  assert.match(plan.errors[0].message, /sentinel pricing/)
})

test('buildPricingDraft copies base prices and expressions verbatim', () => {
  const ratio = buildPricingDraft({
    model_name: 'm1',
    quota_type: 0,
    model_ratio: 2.5,
    completion_ratio: 5,
    cache_ratio: 0.1,
  })
  assert.deepEqual(ratio.draft, {
    ModelRatio: 2.5,
    CompletionRatio: 5,
    CacheRatio: 0.1,
  })

  const fixed = buildPricingDraft({
    model_name: 'img',
    quota_type: 1,
    model_price: 0.14,
    completion_ratio: 1,
  })
  assert.deepEqual(fixed.draft, { ModelPrice: 0.14, CompletionRatio: 1 })

  const expr = buildPricingDraft({
    model_name: 'e',
    quota_type: 0,
    model_ratio: 37.5,
    completion_ratio: 1,
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("base", p * 1 + c * 4)',
  })
  assert.deepEqual(expr.draft, {
    'billing_setting.billing_mode': 'tiered_expr',
    'billing_setting.billing_expr': 'tier("base", p * 1 + c * 4)',
  })

  const exprFallback = buildPricingDraft({
    model_name: 'deepseek-flash',
    quota_type: 0,
    model_ratio: 0.15,
    model_price: 0,
    completion_ratio: 4,
    cache_ratio: 0.02,
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("base", p * 1 + c * 4 + cr * 0.02)',
  })
  assert.deepEqual(exprFallback.draft, {
    'billing_setting.billing_mode': 'tiered_expr',
    'billing_setting.billing_expr': 'tier("base", p * 1 + c * 4 + cr * 0.02)',
    ModelRatio: 0.15,
    CompletionRatio: 4,
    CacheRatio: 0.02,
  })

  const task = buildPricingDraft({
    model_name: 'video',
    quota_type: 0,
    model_ratio: 37.5,
    completion_ratio: 1,
    billing_plugin_variants: [
      { plugin_key: 'xmapi', billing_expr: 'tier("base", u("seconds") * 0.4)' },
    ],
  })
  assert.deepEqual(task.draft, {
    'billing_setting.plugin_billing_expr': {
      apovideo: 'tier("base", u("seconds") * 0.4)',
    },
  })

  assert.throws(() =>
    buildPricingDraft({
      model_name: 'bad',
      quota_type: 0,
      model_ratio: 37.5,
      completion_ratio: 1,
    })
  )
  assert.throws(() =>
    buildPricingDraft({
      model_name: 'multi',
      billing_plugin_variants: [
        { plugin_key: 'a', billing_expr: 'tier("a", u("videos") * 1)' },
        { plugin_key: 'b', billing_expr: 'tier("b", u("videos") * 2)' },
      ],
    })
  )
})

test('pricingValuesEqual tolerates key order and float noise', () => {
  assert.ok(
    pricingValuesEqual(
      { ModelRatio: 0.30000000000000004, CompletionRatio: 5 },
      { CompletionRatio: 5, ModelRatio: 0.3 }
    )
  )
  assert.ok(!pricingValuesEqual({ ModelRatio: 1 }, { ModelRatio: 1.01 }))
})

test('findUnknownUpstreamModelFields flags new pricing schema fields', () => {
  const unknown = findUnknownUpstreamModelFields({
    data: [
      { model_name: 'known', model_ratio: 1, completion_ratio: 1 },
      { model_name: 'future', model_ratio: 1, new_pricing_field: 2 },
    ],
  })
  assert.deepEqual(unknown, [{ field: 'new_pricing_field', models: ['future'] }])
})
