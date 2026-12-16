// Follow apophiscode pricing with a simple, deterministic policy:
//   1. Sync base model pricing verbatim from upstream (ratios, fixed prices,
//      billing expressions, and the apovideo task plugin expressions).
//   2. Compute each local group ratio as
//        ceil_to_2dp(upstream group ratio * multiplier)
//      so every model in the group earns at least the configured multiplier
//      and every displayed ratio has at most two decimal places.
//
// Unsupported upstream constructs (for example per-group billing expressions,
// which this gateway does not price) fail closed instead of being approximated.
// Unknown upstream model fields also fail closed so new-api upgrades that
// change the pricing schema are reviewed instead of silently ignored.
//
// Env:
//   NEW_API_BASE        gateway base URL (default http://localhost:3800)
//   NEW_API_ADMIN_USER  admin username
//   NEW_API_ADMIN_PASS  admin password
//
// Usage:
//   node scripts/apophiscode-pricing-sync.mjs [--apply] [--multiplier 1.5]
//     [--decimals 2] [--upstream URL] [--backup FILE]
//
// Without --apply the script only prints the planned changes.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_UPSTREAM_URL = 'https://speed.apophiscode.com/api/pricing'
const TASK_PLUGIN_KEY = 'apovideo'
const BUILTIN_GROUPS = new Set(['default', 'vip', 'svip'])
const UPSTREAM_NUMERIC_FIELDS = {
  model_ratio: 'ModelRatio',
  model_price: 'ModelPrice',
  completion_ratio: 'CompletionRatio',
  cache_ratio: 'CacheRatio',
  create_cache_ratio: 'CreateCacheRatio',
  image_ratio: 'ImageRatio',
  audio_ratio: 'AudioRatio',
  audio_completion_ratio: 'AudioCompletionRatio',
}
const KNOWN_UPSTREAM_MODEL_FIELDS = new Set([
  'model_name',
  'quota_type',
  'model_ratio',
  'model_price',
  'completion_ratio',
  'cache_ratio',
  'create_cache_ratio',
  'image_ratio',
  'audio_ratio',
  'audio_completion_ratio',
  'billing_mode',
  'billing_expr',
  'billing_plugin_variants',
  'group_billing_exprs',
  'enable_groups',
  'description',
  'tags',
  'vendor_id',
  'vendor_name',
  'owner_by',
  'supported_endpoint_types',
  'billing_usage_schema',
  'billing_usage_examples',
  'pricing_version',
  'ordinary_pricing',
  'icon',
])

export const GROUP_MAP = [
  { local: 'GPT-Astra', upstream: 'codex - AstraFast' },
  { local: 'GPT-优选', upstream: 'codex - 优选渠道' },
  { local: 'GPT-特惠', upstream: 'codex - 特惠渠道' },
  { local: 'GPT-企业', upstream: 'codex - 企业渠道' },
  { local: 'GPT-Fast', upstream: 'codex - 满血Fast' },
  { local: 'GPT-UltraFast', upstream: 'codex - 满血UltraFast' },
  { local: 'GPT-官方', upstream: 'codex - 官Key渠道' },
  { local: 'GPT-特供', upstream: 'codex - 特供对接' },
  { local: 'Claude-Kiro', upstream: 'claude - kiro正价' },
  { local: 'Claude-满血', upstream: 'claude - 满血Max' },
  { local: 'Claude-复签', upstream: 'claude - 微注入复签' },
  { local: 'Claude-现签', upstream: 'claude - 0注入现签1' },
  { local: '国产-官方', upstream: 'CN国模 - 官KEY' },
  { local: '国产-特价', upstream: 'CN国模 - 特殊渠道' },
  { local: 'Gemini-Ultra', upstream: 'gemini - ultra' },
  {
    local: 'Gemini-按次',
    upstream: 'gemini - as 按次',
    unsupported:
      'upstream uses group_billing_exprs (fixed per-call pricing); this gateway only supports model-level pricing',
  },
  { local: 'Gemini-Vertex', upstream: 'gemini -  vertex官 KEY' },
  { local: 'Grok-高负载', upstream: 'grok - ultra渠道' },
  { local: '图片-特价', upstream: 'gpt-image-2「超分特价」' },
  { local: '视频-Seedance', upstream: 'seedance - 视频渠道' },
  { local: '视频-MiniMax', upstream: 'minimax - 视频渠道' },
  { local: '视频-Grok', upstream: 'grok - 视频渠道' },
]

function normalizeNumber(value) {
  return Math.round(value * 1e9) / 1e9
}

export function findUnknownUpstreamModelFields(upstream) {
  const unknown = new Map()
  for (const model of upstream?.data || []) {
    for (const field of Object.keys(model || {})) {
      if (KNOWN_UPSTREAM_MODEL_FIELDS.has(field)) continue
      if (!unknown.has(field)) unknown.set(field, [])
      if (unknown.get(field).length < 5) unknown.get(field).push(model.model_name)
    }
  }
  return [...unknown.entries()].map(([field, models]) => ({ field, models }))
}

export function roundUpRatio(upstreamRatio, multiplier = 1.5, decimals = 2) {
  if (!Number.isFinite(upstreamRatio) || upstreamRatio <= 0) {
    throw new Error(`invalid upstream ratio: ${upstreamRatio}`)
  }
  if (!Number.isFinite(multiplier) || multiplier <= 1 || multiplier > 100) {
    throw new Error(`invalid multiplier: ${multiplier}`)
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) {
    throw new Error(`invalid decimals: ${decimals}`)
  }
  const factor = 10 ** decimals
  const raw = upstreamRatio * multiplier
  const rounded = Math.ceil(normalizeNumber(raw * factor)) / factor
  if (rounded < normalizeNumber(raw) - 1e-12) {
    throw new Error(
      `rounding lost margin for ${upstreamRatio} (raw ${raw}, rounded ${rounded})`
    )
  }
  return normalizeNumber(rounded)
}

export function buildGroupRatios({
  currentRatios,
  upstreamRatios,
  groupMap = GROUP_MAP,
  multiplier = 1.5,
  decimals = 2,
}) {
  const errors = []
  const warnings = []
  const ratios = { ...currentRatios }
  const changes = []
  const byUpstream = new Map()
  const mappingByLocal = new Map()

  for (const entry of groupMap) {
    if (byUpstream.has(entry.upstream)) {
      errors.push(`duplicate upstream group mapping: ${entry.upstream}`)
    }
    if (mappingByLocal.has(entry.local)) {
      errors.push(`duplicate local group mapping: ${entry.local}`)
    }
    byUpstream.set(entry.upstream, entry)
    mappingByLocal.set(entry.local, entry)
  }

  for (const local of Object.keys(currentRatios)) {
    if (BUILTIN_GROUPS.has(local)) continue
    if (!mappingByLocal.has(local)) {
      errors.push(`local group "${local}" is missing from GROUP_MAP`)
    }
  }

  for (const [upstreamName, entry] of byUpstream) {
    const upstreamRatio = upstreamRatios?.[upstreamName]
    if (typeof upstreamRatio !== 'number' || !Number.isFinite(upstreamRatio)) {
      errors.push(
        `upstream group "${upstreamName}" (local "${entry.local}") is missing from upstream group_ratio`
      )
      continue
    }
    if (entry.unsupported) {
      warnings.push(
        `skip ${entry.local}: ${entry.unsupported}`
      )
      continue
    }
    let target
    try {
      target = roundUpRatio(upstreamRatio, multiplier, decimals)
    } catch (err) {
      errors.push(`${entry.local}: ${err.message}`)
      continue
    }
    const previous = currentRatios[entry.local]
    if (previous !== target) {
      changes.push({
        group: entry.local,
        upstream: upstreamName,
        previous,
        upstreamRatio,
        target,
        marginPercent: ((target / upstreamRatio - 1) * 100).toFixed(2),
      })
    }
    ratios[entry.local] = target
  }

  for (const upstreamName of Object.keys(upstreamRatios || {})) {
    if (!byUpstream.has(upstreamName)) {
      warnings.push(
        `upstream group "${upstreamName}" has no local mapping and was ignored`
      )
    }
  }

  return { ratios, changes, errors, warnings }
}

export function buildPricingDraft(upstreamModel, { pluginKey = TASK_PLUGIN_KEY } = {}) {
  const warnings = []
  const variants = Array.isArray(upstreamModel.billing_plugin_variants)
    ? upstreamModel.billing_plugin_variants
    : []
  if (variants.length > 0) {
    const expressions = new Set(
      variants.map((variant) => String(variant?.billing_expr || '').trim())
    )
    if (expressions.size !== 1) {
      throw new Error(
        `model ${upstreamModel.model_name}: multiple different upstream plugin expressions cannot be merged`
      )
    }
    const expression = [...expressions][0]
    if (!expression) {
      throw new Error(
        `model ${upstreamModel.model_name}: empty upstream plugin billing expression`
      )
    }
    return {
      draft: {
        'billing_setting.plugin_billing_expr': { [pluginKey]: expression },
      },
      warnings,
    }
  }

  if (upstreamModel.group_billing_exprs && Object.keys(upstreamModel.group_billing_exprs).length > 0) {
    warnings.push(
      `model ${upstreamModel.model_name}: upstream group_billing_exprs ignored (group-level expressions are unsupported)`
    )
  }

  if (upstreamModel.billing_mode === 'tiered_expr') {
    const expression = String(upstreamModel.billing_expr || '').trim()
    if (!expression) {
      throw new Error(
        `model ${upstreamModel.model_name}: tiered_expr without billing_expr`
      )
    }
    return {
      draft: {
        'billing_setting.billing_mode': 'tiered_expr',
        'billing_setting.billing_expr': expression,
      },
      warnings,
    }
  }

  const draft = {}
  for (const [upstreamField, localField] of Object.entries(UPSTREAM_NUMERIC_FIELDS)) {
    const value = upstreamModel[upstreamField]
    if (value === undefined || value === null) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error(
        `model ${upstreamModel.model_name}: invalid upstream ${upstreamField}: ${value}`
      )
    }
    draft[localField] = value
  }

  const fixedPrice = upstreamModel.quota_type === 1 || (draft.ModelPrice ?? 0) > 0
  if (fixedPrice) {
    if (!((draft.ModelPrice ?? 0) > 0)) {
      throw new Error(
        `model ${upstreamModel.model_name}: per-call model has no positive model_price`
      )
    }
    delete draft.ModelRatio
  } else {
    if (!((draft.ModelRatio ?? 0) > 0)) {
      throw new Error(
        `model ${upstreamModel.model_name}: token model has no positive model_ratio`
      )
    }
    if (
      upstreamModel.model_ratio === 37.5 &&
      upstreamModel.completion_ratio === 1
    ) {
      throw new Error(
        `model ${upstreamModel.model_name}: upstream sentinel pricing (37.5 / 1) is not a real price`
      )
    }
    delete draft.ModelPrice
  }
  return { draft, warnings }
}

function normalizePricingForCompare(value) {
  if (Array.isArray(value)) return value.map(normalizePricingForCompare)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalizePricingForCompare(value[key])])
    )
  }
  if (typeof value === 'number') return normalizeNumber(value)
  return value
}

export function pricingValuesEqual(a, b) {
  return (
    JSON.stringify(normalizePricingForCompare(a || {})) ===
    JSON.stringify(normalizePricingForCompare(b || {}))
  )
}

function parseArgs(argv) {
  const options = {
    apply: false,
    multiplier: 1.5,
    decimals: 2,
    upstream: process.env.APOPHISCODE_PRICING_URL || DEFAULT_UPSTREAM_URL,
    backup: '',
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--apply') options.apply = true
    else if (arg === '--multiplier') options.multiplier = Number(argv[++i])
    else if (arg === '--decimals') options.decimals = Number(argv[++i])
    else if (arg === '--upstream') options.upstream = argv[++i]
    else if (arg === '--backup') options.backup = argv[++i]
    else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

function requireEnv(name) {
  const value = process.env[name]
  if (!value) {
    throw new Error(`missing environment variable ${name}`)
  }
  return value
}

function createApiClient(baseUrl, accessToken, userId) {
  const headers = {
    'content-type': 'application/json',
    'user-agent': 'starbridge-pricing-sync/1',
    ...(accessToken
      ? { authorization: `Bearer ${accessToken}`, 'new-api-user': String(userId) }
      : {}),
  }
  return async function api(pathname, { method = 'GET', body } = {}) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let json
    try {
      json = JSON.parse(text)
    } catch {
      json = { raw: text.slice(0, 200) }
    }
    return { status: res.status, json }
  }
}

async function adminLogin(baseUrl, username, password) {
  const api = createApiClient(baseUrl)
  const res = await api('/api/user/login', {
    method: 'POST',
    body: { username, password },
  })
  if (res.json?.success !== true || !res.json?.data?.access_token) {
    throw new Error(
      `admin login failed (${res.status}): ${JSON.stringify(res.json).slice(0, 200)}`
    )
  }
  const token = res.json.data.access_token
  const userId = res.json.data.user?.id
  if (!userId) throw new Error('admin login returned no user id')
  const authed = createApiClient(baseUrl, token, userId)
  return {
    api: authed,
    logout: async () => {
      try {
        await fetch(`${baseUrl}/api/user/auth/logout`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'user-agent': 'starbridge-pricing-sync/1',
            authorization: `Bearer ${token}`,
            'new-api-user': String(userId),
            origin: baseUrl,
          },
        })
      } catch {
        // Best effort: the wrapper also revokes stale automation sessions.
      }
    },
  }
}

async function fetchUpstreamPricing(url) {
  const res = await fetch(url, {
    headers: {
      accept: 'application/json',
      'user-agent': 'StarBridge pricing sync (https://zz.luelanai.cn)',
    },
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) {
    throw new Error(`upstream pricing HTTP ${res.status}`)
  }
  const body = await res.json()
  if (!Array.isArray(body?.data) || !body?.group_ratio) {
    throw new Error('upstream pricing payload has no data/group_ratio')
  }
  return body
}

export async function planSync({
  api,
  upstream,
  publicPricing,
  multiplier = 1.5,
  decimals = 2,
  groupMap = GROUP_MAP,
}) {
  const errors = []
  const warnings = []
  if (!upstream?.pricing_version) {
    warnings.push('upstream pricing payload has no pricing_version')
  }
  for (const unknown of findUnknownUpstreamModelFields(upstream)) {
    errors.push(
      `unrecognized upstream model field "${unknown.field}" (e.g. ${unknown.models.join(', ')}); review the pricing schema before syncing`
    )
  }
  const optionsRes = await api('/api/option/')
  if (optionsRes.json?.success !== true || !Array.isArray(optionsRes.json.data)) {
    throw new Error('failed to read gateway options')
  }
  const optionValues = Object.fromEntries(
    optionsRes.json.data.map((item) => [item.key, item.value])
  )
  const currentRatios = JSON.parse(optionValues.GroupRatio || '{}')
  const usableGroups = JSON.parse(optionValues.UserUsableGroups || '{}')
  const autoGroups = JSON.parse(optionValues.AutoGroups || '[]')

  for (const entry of groupMap) {
    if (!entry.unsupported) continue
    if (entry.local in usableGroups || autoGroups.includes(entry.local)) {
      errors.push(
        `unsupported group "${entry.local}" is still selectable (UserUsableGroups/AutoGroups); hide it before syncing`
      )
    }
  }

  const ratioPlan = buildGroupRatios({
    currentRatios,
    upstreamRatios: upstream.group_ratio,
    groupMap,
    multiplier,
    decimals,
  })
  errors.push(...ratioPlan.errors)
  warnings.push(...ratioPlan.warnings)

  const snapshotRes = await api('/api/option/model_pricing')
  if (snapshotRes.json?.success !== true) {
    throw new Error('failed to read model pricing configuration')
  }
  const snapshot = snapshotRes.json.data
  const entries = new Map(
    (snapshot.entries || []).map((entry) => [entry.model_name, entry])
  )
  const upstreamModels = new Map()
  for (const model of upstream.data) {
    if (!model?.model_name) continue
    if (upstreamModels.has(model.model_name)) {
      errors.push(`duplicate upstream model: ${model.model_name}`)
    }
    upstreamModels.set(model.model_name, model)
  }
  const supportedGroups = new Set(
    groupMap.filter((entry) => !entry.unsupported).map((entry) => entry.local)
  )
  const unsupportedGroups = new Set(
    groupMap.filter((entry) => entry.unsupported).map((entry) => entry.local)
  )

  const modelChanges = []
  const seenModels = new Set()
  for (const localModel of publicPricing.data || []) {
    const modelName = localModel.model_name
    if (!modelName || seenModels.has(modelName)) continue
    seenModels.add(modelName)
    const upstreamModel = upstreamModels.get(modelName)
    if (!upstreamModel) {
      errors.push(`local model "${modelName}" has no upstream pricing entry`)
      continue
    }
    const localGroups = Array.isArray(localModel.enable_groups)
      ? localModel.enable_groups
      : []
    for (const group of localGroups) {
      if (BUILTIN_GROUPS.has(group)) continue
      if (unsupportedGroups.has(group)) {
        errors.push(
          `model ${modelName} is still enabled in unsupported group ${group}; disable its channel before syncing`
        )
      } else if (!supportedGroups.has(group)) {
        errors.push(`model ${modelName} is enabled in unmapped group "${group}"`)
      }
    }
    for (const upstreamGroup of Object.keys(upstreamModel.group_billing_exprs || {})) {
      const target = groupMap.find((entry) => entry.upstream === upstreamGroup)
      if (!target) continue
      if (target.unsupported) {
        warnings.push(
          `model ${modelName}: upstream uses group_billing_exprs for ${target.local}, which is unsupported and skipped`
        )
        continue
      }
      if (localGroups.includes(target.local)) {
        errors.push(
          `model ${modelName}: upstream group_billing_exprs for supported group ${target.local} cannot be represented`
        )
      }
    }

    let built
    try {
      built = buildPricingDraft(upstreamModel)
    } catch (err) {
      errors.push(err.message)
      continue
    }
    warnings.push(...built.warnings)
    const entry = entries.get(modelName)
    if (!entry) {
      errors.push(`model "${modelName}" has no local pricing snapshot entry`)
      continue
    }
    if (built.draft['billing_setting.plugin_billing_expr']) {
      const pluginVariant = (entry.plugin_variants || []).find(
        (variant) => variant.plugin_key === TASK_PLUGIN_KEY
      )
      if (!pluginVariant) {
        errors.push(
          `model "${modelName}": local plugin "${TASK_PLUGIN_KEY}" does not declare this model`
        )
        continue
      }
    }
    if (!pricingValuesEqual(built.draft, entry.configured)) {
      modelChanges.push({
        model_name: modelName,
        expected_version: entry.version,
        pricing: built.draft,
        before: entry.configured,
      })
    }
  }

  for (const modelName of upstreamModels.keys()) {
    if (!seenModels.has(modelName)) {
      warnings.push(`upstream model "${modelName}" is not enabled locally; left untouched`)
    }
  }

  return {
    errors,
    warnings,
    ratioPlan,
    modelChanges,
    snapshot,
    optionValues,
  }
}

function summarizePlan(plan, upstreamUrl, upstream) {
  console.log(
    `upstream: ${upstreamUrl} (pricing_version ${upstream?.pricing_version || 'unknown'})`
  )
  console.log(`group ratio changes: ${plan.ratioPlan.changes.length}`)
  for (const change of plan.ratioPlan.changes) {
    console.log(
      `  ${change.group}: ${change.previous ?? '(unset)'} -> ${change.target} ` +
        `(upstream ${change.upstreamRatio}, actual margin ${change.marginPercent}%)`
    )
  }
  if (plan.ratioPlan.changes.length === 0) {
    console.log('  (none)')
  }
  console.log(`model pricing changes: ${plan.modelChanges.length}`)
  for (const change of plan.modelChanges.slice(0, 30)) {
    console.log(`  ${change.model_name}: ${JSON.stringify(change.pricing)}`)
  }
  if (plan.modelChanges.length > 30) {
    console.log(`  ... and ${plan.modelChanges.length - 30} more`)
  }
  for (const warning of [...new Set(plan.warnings)]) {
    console.log(`WARN  ${warning}`)
  }
  for (const error of [...new Set(plan.errors)]) {
    console.error(`ERROR ${error}`)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!Number.isFinite(options.multiplier) || options.multiplier <= 1 || options.multiplier > 100) {
    throw new Error(`invalid multiplier: ${options.multiplier}`)
  }
  if (!Number.isInteger(options.decimals) || options.decimals < 0 || options.decimals > 6) {
    throw new Error(`invalid decimals: ${options.decimals}`)
  }
  const baseUrl = requireEnv('NEW_API_BASE').replace(/\/$/, '')
  const username = requireEnv('NEW_API_ADMIN_USER')
  const password = requireEnv('NEW_API_ADMIN_PASS')
  const session = await adminLogin(baseUrl, username, password)
  const api = session.api
  try {

    const upstream = await fetchUpstreamPricing(options.upstream)
    const publicRes = await fetch(`${baseUrl}/api/pricing`).then((res) => res.json())
    if (!Array.isArray(publicRes?.data)) {
      throw new Error('failed to read local /api/pricing')
    }
    const plan = await planSync({
      api,
      upstream,
      publicPricing: publicRes,
      multiplier: options.multiplier,
      decimals: options.decimals,
    })
    summarizePlan(plan, options.upstream, upstream)
    if (plan.errors.length > 0) {
      console.error(`refusing to apply: ${plan.errors.length} validation error(s)`)
      process.exit(1)
    }

    const ratioChanged = !pricingValuesEqual(
      JSON.parse(plan.optionValues.GroupRatio || '{}'),
      plan.ratioPlan.ratios
    )
    if (!options.apply) {
      console.log(
        `preview only; ${ratioChanged ? 'group ratio and ' : ''}${plan.modelChanges.length} model pricing change(s) ready`
      )
      return
    }
    if (!ratioChanged && plan.modelChanges.length === 0) {
      console.log('already in sync; nothing to apply')
      return
    }
    if (!options.backup) {
      throw new Error('--apply requires --backup <file> to record the pre-change state')
    }
    fs.mkdirSync(path.dirname(path.resolve(options.backup)), { recursive: true })
    fs.writeFileSync(
      options.backup,
      JSON.stringify(
        {
          created_at: new Date().toISOString(),
          upstream: options.upstream,
          upstream_pricing_version: upstream.pricing_version || null,
          multiplier: options.multiplier,
          decimals: options.decimals,
          before: {
            GroupRatio: plan.optionValues.GroupRatio,
            UserUsableGroups: plan.optionValues.UserUsableGroups,
            AutoGroups: plan.optionValues.AutoGroups,
            entries: Object.fromEntries(
              plan.snapshot.entries.map((entry) => [
                entry.model_name,
                { version: entry.version, configured: entry.configured },
              ])
            ),
          },
          planned: {
            GroupRatio: plan.ratioPlan.ratios,
            model_changes: plan.modelChanges.map((change) => change.model_name),
          },
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
    console.log(`backup written: ${options.backup}`)

    if (ratioChanged) {
      const updated = await api('/api/option/', {
        method: 'PUT',
        body: { key: 'GroupRatio', value: JSON.stringify(plan.ratioPlan.ratios) },
      })
      if (updated.json?.success !== true) {
        throw new Error(
          `failed to update GroupRatio: ${JSON.stringify(updated.json).slice(0, 200)}`
        )
      }
      console.log('applied GroupRatio')
    }
    if (plan.modelChanges.length > 0) {
      const changes = plan.modelChanges.map(({ model_name, expected_version, pricing }) => ({
        model_name,
        expected_version,
        pricing,
      }))
      const updated = await api('/api/option/model_pricing', {
        method: 'PATCH',
        body: { changes },
      })
      if (updated.json?.success !== true) {
        throw new Error(
          `failed to update model pricing: ${JSON.stringify(updated.json).slice(0, 200)}`
        )
      }
      console.log(`applied ${changes.length} model pricing change(s)`)
    }

    const optionsAfter = await api('/api/option/')
    const afterOptions = Object.fromEntries(
      (optionsAfter.json?.data || []).map((item) => [item.key, item.value])
    )
    if (
      ratioChanged &&
      !pricingValuesEqual(
        JSON.parse(afterOptions.GroupRatio || '{}'),
        plan.ratioPlan.ratios
      )
    ) {
      throw new Error(
        `post-apply verification failed: GroupRatio does not match the plan (backup: ${options.backup})`
      )
    }
    if (plan.modelChanges.length > 0) {
      const snapshotAfter = await api('/api/option/model_pricing')
      const entriesAfter = new Map(
        (snapshotAfter.json?.data?.entries || []).map((entry) => [entry.model_name, entry])
      )
      for (const change of plan.modelChanges) {
        const entry = entriesAfter.get(change.model_name)
        if (!entry || !pricingValuesEqual(entry.configured, change.pricing)) {
          throw new Error(
            `post-apply verification failed for ${change.model_name} (backup: ${options.backup})`
          )
        }
      }
    }
    console.log('post-apply verification passed')
  } finally {
    await session.logout()
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main().catch((err) => {
    console.error(err.message)
    process.exit(1)
  })
}
