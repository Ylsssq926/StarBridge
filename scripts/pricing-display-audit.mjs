#!/usr/bin/env node
// Audit the public /api/pricing payload against the pricing display standard
// (governance/decisions/2026-12-28-starbridge-billing-display-standard.md §5).
//
// Every public model must explain itself before a customer can read a price:
// description + tags present, task models declare their usage unit and carry
// an example, tier names shown in the price table also appear in the text.
// Run it before releasing a new model or after a pricing sync changes prices.
//
// Usage:
//   node scripts/pricing-display-audit.mjs [--url URL | --file FILE] [--json]
//     [--quiet]
// Default URL: http://127.0.0.1:3800/api/pricing (the gateway on the HK host).
// Exit code 0 = clean, 1 = errors found, 2 = usage / fetch failure.
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

export const DEFAULT_PRICING_URL = 'http://127.0.0.1:3800/api/pricing'

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function issue(level, code, message) {
  return { level, code, message }
}

export function usageFieldsIn(expr) {
  const fields = new Set()
  for (const match of expr.matchAll(/\bu\s*\(\s*"([^"]+)"\s*\)/g)) {
    fields.add(match[1])
  }
  return [...fields]
}

export function tierLabelsIn(expr) {
  const labels = []
  for (const match of expr.matchAll(/\btier\s*\(\s*"([^"]+)"/g)) {
    labels.push(match[1])
  }
  return labels
}

// `480p`, `2k`, `4k` are resolution tiers that must be visible as text.
function looksLikeResolution(label) {
  return /^\d+(?:\.\d+)?\s?[pk]$/i.test(label)
}

export function classifyPricingModel(model) {
  const variants = Array.isArray(model.billing_plugin_variants)
    ? model.billing_plugin_variants
    : []
  const variant = variants.find((item) => text(item?.billing_expr))
  if (variant) {
    const expr = text(variant.billing_expr)
    return { kind: /\bu\s*\(/.test(expr) ? 'task' : 'dynamic', variant, expr }
  }
  const expr = text(model.billing_expr)
  if (expr) return { kind: 'dynamic', expr }
  if (Number(model.quota_type) === 1 || Number(model.model_price) > 0) {
    return { kind: 'fixed' }
  }
  return { kind: 'token' }
}

export function auditPricingModel(model) {
  const issues = []
  const name = text(model.model_name) || '(unnamed model)'
  const description = text(model.description)
  const tags = text(model.tags)

  if (!description) {
    issues.push(issue('error', 'missing-description', 'description is empty'))
  } else if (description.length < 6) {
    issues.push(
      issue('warn', 'short-description', `description is too short: ${description}`)
    )
  } else if (/open details for usage and pricing/i.test(description)) {
    issues.push(
      issue('error', 'placeholder-description', 'description is a placeholder')
    )
  }
  if (!tags) {
    issues.push(issue('error', 'missing-tags', 'tags is empty'))
  }

  const classified = classifyPricingModel(model)
  const { kind } = classified

  if (kind === 'task') {
    const { variant, expr } = classified
    const schema = variant.billing_usage_schema || model.billing_usage_schema || {}
    const fields = usageFieldsIn(expr)
    for (const field of fields) {
      if (!Object.prototype.hasOwnProperty.call(schema, field)) {
        issues.push(
          issue(
            'error',
            'task-schema-missing-field',
            `billing expression uses u("${field}") but the usage schema does not define it`
          )
        )
      }
    }
    const examples = variant.billing_usage_examples || model.billing_usage_examples
    if (!Array.isArray(examples) || examples.length === 0) {
      issues.push(
        issue(
          'error',
          'missing-usage-example',
          'task model has no billing_usage_examples for the price line'
        )
      )
    }
    if (description) {
      const lower = description.toLowerCase()
      if (fields.includes('seconds') && !description.includes('按秒')) {
        issues.push(
          issue(
            'error',
            'missing-billing-keyword',
            'description does not say 按秒 although the price is per second'
          )
        )
      }
      if (fields.includes('videos') && !description.includes('按条')) {
        issues.push(
          issue(
            'error',
            'missing-billing-keyword',
            'description does not say 按条 although the price is per video'
          )
        )
      }
      const tierLabels = tierLabelsIn(expr)
      for (const label of tierLabels) {
        if (looksLikeResolution(label) && !lower.includes(label.toLowerCase())) {
          issues.push(
            issue(
              'error',
              'tier-not-in-description',
              `price tier "${label}" is missing from the description`
            )
          )
        }
      }
      if (tierLabels.length > 1 && !description.includes('档')) {
        issues.push(
          issue(
            'warn',
            'tier-count-not-explained',
            'multiple price tiers are not explained by the description'
          )
        )
      }
    }
  } else if (kind === 'dynamic') {
    if (description && !/按量|按秒|按条|按张|计费/.test(description)) {
      issues.push(
        issue(
          'error',
          'missing-billing-keyword',
          'dynamic pricing description does not explain how billing works'
        )
      )
    }
  } else if (kind === 'fixed') {
    if (description && !/按张|按次|按条|按秒|计费/.test(description)) {
      issues.push(
        issue(
          'error',
          'missing-billing-keyword',
          'per-request model description does not explain how billing works'
        )
      )
    }
  } else if (description && !/按量|每百万|token/i.test(description)) {
    issues.push(
      issue(
        'warn',
        'missing-billing-keyword',
        'token model description does not mention per-million-token billing'
      )
    )
  }

  const errors = issues.filter((item) => item.level === 'error').length
  return { name, kind, issues, errors }
}

export function auditPricing(payload) {
  const models = Array.isArray(payload?.data) ? payload.data : []
  const results = models.map((model) => auditPricingModel(model))
  const errors = results.reduce((sum, item) => sum + item.errors, 0)
  const warnings = results.reduce(
    (sum, item) =>
      sum + item.issues.filter((entry) => entry.level === 'warn').length,
    0
  )
  return { total: models.length, errors, warnings, results }
}

function parseArgs(argv) {
  const args = { url: DEFAULT_PRICING_URL, file: '', json: false, quiet: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--url') args.url = argv[++index] || ''
    else if (arg === '--file') args.file = argv[++index] || ''
    else if (arg === '--json') args.json = true
    else if (arg === '--quiet') args.quiet = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  return args
}

function printReport(report, source, quiet) {
  const lines = [`Pricing display audit — ${report.total} models from ${source}`]
  for (const result of report.results) {
    if (quiet && result.issues.length === 0) continue
    const marker = result.errors > 0 ? 'FAIL' : result.issues.length > 0 ? 'WARN' : 'OK  '
    const details = result.issues
      .map((entry) => `[${entry.level}:${entry.code}] ${entry.message}`)
      .join('; ')
    lines.push(
      `${marker} ${result.kind.padEnd(7)} ${result.name}${details ? ` — ${details}` : ''}`
    )
  }
  lines.push(
    `Summary: ${report.total} models · ${report.errors} errors · ${report.warnings} warnings`
  )
  return lines.join('\n')
}

async function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }
  let payload
  let source
  try {
    if (args.file) {
      payload = JSON.parse(fs.readFileSync(args.file, 'utf8'))
      source = args.file
    } else {
      const response = await fetch(args.url)
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${args.url}`)
      }
      payload = await response.json()
      source = args.url
    }
  } catch (error) {
    console.error(`pricing fetch failed: ${error.message}`)
    process.exit(2)
  }
  if (!Array.isArray(payload?.data) || payload.data.length === 0) {
    console.error('pricing payload has no model list (data[])')
    process.exit(2)
  }
  const report = auditPricing(payload)
  if (args.json) {
    console.log(JSON.stringify({ source, ...report }, null, 2))
  } else {
    console.log(printReport(report, source, args.quiet))
  }
  process.exit(report.errors > 0 ? 1 : 0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}