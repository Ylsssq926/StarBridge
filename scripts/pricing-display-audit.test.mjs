import assert from 'node:assert/strict'
import test from 'node:test'

import {
  auditPricing,
  auditPricingModel,
  classifyPricingModel,
} from './pricing-display-audit.mjs'

const taskVideo = {
  model_name: 'Seedance2.5-按秒-B2',
  description:
    'Seedance 2.5 · 按秒计费 · 480P / 720P / 1080P / 4K 四档价 · 5–30 秒 · 不支持首尾帧',
  tags: '视频,按秒',
  quota_type: 0,
  model_ratio: 37.5,
  model_price: 0,
  billing_plugin_variants: [
    {
      plugin_key: 'apovideo',
      plugin_name: 'ApoVideo',
      billing_expr:
        'u("resolution") == "480p" ? tier("480p", u("seconds") * 0.49) : tier("4k", u("seconds") * 4.6)',
      billing_usage_schema: {
        resolution: { enum: ['480p', '4k'] },
        seconds: { type: 'number', unit: 'second' },
      },
      billing_usage_examples: [{ label: '480p · 5s', facts: {} }],
    },
  ],
}

test('a well-described task model passes', () => {
  const result = auditPricingModel(taskVideo)
  assert.equal(result.kind, 'task')
  assert.deepEqual(result.issues, [])
  assert.equal(result.errors, 0)
})

test('missing description and tags are errors', () => {
  const result = auditPricingModel({ model_name: 'x', quota_type: 0 })
  assert.ok(result.issues.some((item) => item.code === 'missing-description'))
  assert.ok(result.issues.some((item) => item.code === 'missing-tags'))
})

test('a task model without examples or schema fields is flagged', () => {
  const broken = structuredClone(taskVideo)
  broken.billing_plugin_variants[0].billing_usage_examples = []
  broken.billing_plugin_variants[0].billing_usage_schema = {
    seconds: { type: 'number', unit: 'second' },
  }
  const result = auditPricingModel(broken)
  assert.ok(result.issues.some((item) => item.code === 'missing-usage-example'))
  assert.ok(
    result.issues.some((item) => item.code === 'task-schema-missing-field')
  )
})

test('a price tier missing from the description is an error', () => {
  const broken = structuredClone(taskVideo)
  broken.description = 'Seedance 2.5 · 按秒计费 · 5–30 秒'
  const result = auditPricingModel(broken)
  const tierIssues = result.issues.filter(
    (item) => item.code === 'tier-not-in-description'
  )
  assert.equal(tierIssues.length, 2)
})

test('explains the pricing kind for token, dynamic and fixed models', () => {
  assert.equal(classifyPricingModel({ model_ratio: 1, quota_type: 0 }).kind, 'token')
  assert.equal(
    classifyPricingModel({ billing_expr: 'tier("x", p * 2)', model_ratio: 1 }).kind,
    'dynamic'
  )
  assert.equal(
    classifyPricingModel({ quota_type: 1, model_price: 0.14 }).kind,
    'fixed'
  )
})

test('auditPricing totals the models', () => {
  const report = auditPricing({ data: [taskVideo, { model_name: 'bad' }] })
  assert.equal(report.total, 2)
  assert.ok(report.errors >= 2)
})