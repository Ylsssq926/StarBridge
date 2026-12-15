import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildGroupRatios,
  buildPricingDraft,
  findUnknownUpstreamModelFields,
  pricingValuesEqual,
  roundUpRatio,
} from './apophiscode-pricing-sync.mjs'

test('roundUpRatio keeps two decimals and never drops below the 1.5x target', () => {
  const cases = [
    [0.05, 0.08],
    [0.06, 0.09],
    [0.08, 0.12],
    [0.1, 0.15],
    [0.13, 0.2],
    [0.16, 0.24],
    [0.18, 0.27],
    [0.25, 0.38],
    [0.3, 0.45],
    [0.45, 0.68],
    [0.5, 0.75],
    [0.65, 0.98],
    [0.7, 1.05],
    [1, 1.5],
    [1.2, 1.8],
    [1.6, 2.4],
    [1.9, 2.85],
    [2, 3],
    [7, 10.5],
  ]
  for (const [upstream, expected] of cases) {
    const value = roundUpRatio(upstream, 1.5, 2)
    assert.equal(value, expected, `${upstream}`)
    assert.ok(value >= upstream * 1.5 - 1e-12, `${upstream} margin`)
    assert.ok(Math.abs(value * 100 - Math.round(value * 100)) < 1e-9, `${value} decimals`)
  }
  assert.equal(roundUpRatio(0.16, 2, 2), 0.32)
  assert.throws(() => roundUpRatio(0, 1.5, 2))
  assert.throws(() => roundUpRatio(0.1, 1, 2))
  assert.throws(() => roundUpRatio(0.1, -1, 2))
  assert.throws(() => roundUpRatio(0.1, 1.5, 9))
})

test('buildGroupRatios maps groups, preserves builtins, and fails closed on missing upstream', () => {
  const groupMap = [
    { local: 'GPT-官方', upstream: 'codex - 官Key渠道' },
    { local: '视频-Seedance', upstream: 'seedance - 视频渠道' },
    { local: 'Gemini-按次', upstream: 'gemini - as', unsupported: 'group expr' },
  ]
  const upstreamRatios = {
    'codex - 官Key渠道': 0.7,
    'seedance - 视频渠道': 1,
    'gemini - as': 1,
  }
  const plan = buildGroupRatios({
    currentRatios: {
      default: 1,
      vip: 1,
      svip: 1,
      'GPT-官方': 0.7,
      '视频-Seedance': 1,
      'Gemini-按次': 0.05,
    },
    upstreamRatios,
    groupMap,
    multiplier: 1.5,
    decimals: 2,
  })
  assert.deepEqual(plan.errors, [])
  assert.equal(plan.ratios.default, 1)
  assert.equal(plan.ratios['GPT-官方'], 1.05)
  assert.equal(plan.ratios['视频-Seedance'], 1.5)
  assert.equal(plan.ratios['Gemini-按次'], 0.05)
  assert.equal(plan.changes.length, 2)
  assert.ok(plan.warnings.some((w) => w.includes('Gemini-按次')))

  const missing = buildGroupRatios({
    currentRatios: { default: 1, 'GPT-官方': 0.7 },
    upstreamRatios: {},
    groupMap,
  })
  assert.ok(missing.errors.some((e) => e.includes('codex - 官Key渠道')))

  const unknownLocal = buildGroupRatios({
    currentRatios: { default: 1, '匿名分组': 1 },
    upstreamRatios,
    groupMap,
  })
  assert.ok(unknownLocal.errors.some((e) => e.includes('匿名分组')))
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
