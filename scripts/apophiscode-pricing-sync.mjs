// Follow apophiscode pricing with a simple, deterministic policy:
//   1. Sync base model pricing verbatim from upstream (ratios, fixed prices,
//      billing expressions, and the apovideo task plugin expressions).
//   2. Compute each local group ratio as
//        round_up_to_step(upstream group ratio * multiplier)
//      with the site's rounding bands (RATIO_ROUNDING_BANDS): <0.2 → 0.01,
//      0.2–1 → 0.05, 1–5 → 0.1, 5–10 → 0.5, >=10 → 1. Rounding is always up.
//      Default multiplier is 1.8; budget groups (BUDGET_GROUP_NAMES: GPT-特惠,
//      国产-特价) stay at 1.5 no matter what upstream calls them.
//
// The upstream is known for renaming groups and models frequently. Instead of
// a hardcoded local<->upstream group map, every apophiscode channel is anchored
// by its upstream API key: the previous binding is stored in a state file, and
// when an upstream group disappears the script re-derives the binding from the
// key's live /v1/models list (plus the local ratio target as a tie-break for
// groups that expose identical model sets). Local-only channels/models (our
// own upstreams) are never managed here.
//
// Failure isolation: an unresolved / dead channel only suspends that channel
// (disable channel + hide its group) instead of blocking every other group.
// Model lists are pruned when upstream no longer offers a model, so customers
// do not hit models that can no longer be served.
//
// Env:
//   NEW_API_BASE        gateway base URL (default http://localhost:3800)
//   NEW_API_ADMIN_USER  admin username
//   NEW_API_ADMIN_PASS  admin password
//
// Usage:
//   node scripts/apophiscode-pricing-sync.mjs [--apply] [--multiplier 1.8]
//     [--budget-multiplier 1.5] [--budget-groups GPT-特惠,国产-特价]
//     [--upstream URL] [--backup FILE] [--bindings FILE]
//     [--channel-keys FILE] [--verbose]
//
// Without --apply the script only prints the planned changes.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_UPSTREAM_URL = 'https://speed.apophiscode.com/api/pricing'
const DEFAULT_UPSTREAM_LINES = [
  { name: '亚洲加速线路', url: 'https://speed.apophiscode.com' },
  { name: '香港加速线路', url: 'https://hk.apophiscode.com' },
  { name: '默认线路', url: 'https://www.apophiscode.com' },
  { name: '北美加速线路', url: 'https://9y5nrv.fast1.fly' },
]
const TASK_PLUGIN_KEY = 'apovideo'
const UPSTREAM_HOST_MARKER = 'apophiscode.com'
const USER_AGENT = 'starbridge-pricing-sync/1'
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

export const DEFAULT_GROUP_MULTIPLIER = 1.8
export const BUDGET_GROUP_MULTIPLIER = 1.5
export const BUDGET_GROUP_NAMES = ['GPT-特惠', '国产-特价']

// Site rounding policy (2026-12-28): round the target ratio UP to a tidy step
// that depends on the raw value, so displayed ratios never look like 0.2112.
export const RATIO_ROUNDING_BANDS = [
  { below: 0.2, step: 0.01 },
  { below: 1, step: 0.05 },
  { below: 5, step: 0.1 },
  { below: 10, step: 0.5 },
  { below: Number.POSITIVE_INFINITY, step: 1 },
]

export function ratioRoundingStep(raw) {
  for (const band of RATIO_ROUNDING_BANDS) {
    if (raw < band.below - 1e-12) return band.step
  }
  return 1
}

export function multiplierForGroup(group, options = {}) {
  const budgetGroups =
    options.budgetGroups instanceof Set
      ? options.budgetGroups
      : new Set(
          Array.isArray(options.budgetGroups)
            ? options.budgetGroups
            : BUDGET_GROUP_NAMES
        )
  if (budgetGroups.has(group)) {
    return options.budgetMultiplier ?? BUDGET_GROUP_MULTIPLIER
  }
  return options.multiplier ?? DEFAULT_GROUP_MULTIPLIER
}

export function roundUpRatio(
  upstreamRatio,
  multiplier = DEFAULT_GROUP_MULTIPLIER
) {
  if (!Number.isFinite(upstreamRatio) || upstreamRatio <= 0) {
    throw new Error(`invalid upstream ratio: ${upstreamRatio}`)
  }
  if (!Number.isFinite(multiplier) || multiplier <= 1 || multiplier > 100) {
    throw new Error(`invalid multiplier: ${multiplier}`)
  }
  const raw = normalizeNumber(upstreamRatio * multiplier)
  const step = ratioRoundingStep(raw)
  const factor = Math.round(1 / step)
  const units = Math.ceil(normalizeNumber(raw * factor) - 1e-9)
  const rounded = normalizeNumber(units / factor)
  if (rounded < normalizeNumber(upstreamRatio * multiplier) - 1e-12) {
    throw new Error(
      `rounding lost margin for ${upstreamRatio} (raw ${raw}, rounded ${rounded})`
    )
  }
  return rounded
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

function buildNumericPricingDraft(upstreamModel) {
  const draft = {}
  for (const [upstreamField, localField] of Object.entries(
    UPSTREAM_NUMERIC_FIELDS
  )) {
    const value = upstreamModel[upstreamField]
    if (value === undefined || value === null) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error(
        `model ${upstreamModel.model_name}: invalid upstream ${upstreamField}: ${value}`
      )
    }
    draft[localField] = normalizeNumber(value)
  }
  return draft
}

export function buildPricingDraft(
  upstreamModel,
  { pluginKey = TASK_PLUGIN_KEY } = {}
) {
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

  if (
    upstreamModel.group_billing_exprs &&
    Object.keys(upstreamModel.group_billing_exprs).length > 0
  ) {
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
    const draft = {
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': expression,
    }
    const sentinelRatio =
      upstreamModel.model_ratio === 37.5 && upstreamModel.completion_ratio === 1
    if (
      !sentinelRatio &&
      typeof upstreamModel.model_ratio === 'number' &&
      upstreamModel.model_ratio > 0
    ) {
      const fallback = buildNumericPricingDraft(upstreamModel)
      delete fallback.ModelPrice
      Object.assign(draft, fallback)
    }
    return { draft, warnings }
  }

  const draft = buildNumericPricingDraft(upstreamModel)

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

function parseArgs(argv) {
  const options = {
    apply: false,
    multiplier: DEFAULT_GROUP_MULTIPLIER,
    budgetMultiplier: BUDGET_GROUP_MULTIPLIER,
    budgetGroups: [...BUDGET_GROUP_NAMES],
    upstream: process.env.APOPHISCODE_PRICING_URL || DEFAULT_UPSTREAM_URL,
    upstreamExplicit: Boolean(process.env.APOPHISCODE_PRICING_URL),
    lines: process.env.PRICING_SYNC_LINES_FILE || '',
    backup: '',
    bindings: process.env.PRICING_SYNC_BINDINGS || '',
    channelKeys: process.env.PRICING_SYNC_CHANNEL_KEYS || '',
    authCache: process.env.PRICING_SYNC_AUTH_CACHE || '',
    alerts: process.env.PRICING_SYNC_ALERTS || '',
    verbose: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--apply') options.apply = true
    else if (arg === '--multiplier') options.multiplier = Number(argv[++i])
    else if (arg === '--budget-multiplier') {
      options.budgetMultiplier = Number(argv[++i])
    } else if (arg === '--budget-groups') {
      options.budgetGroups = String(argv[++i])
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
    } else if (arg === '--upstream') {
      options.upstream = argv[++i]
      options.upstreamExplicit = true
    } else if (arg === '--lines') options.lines = argv[++i]
    else if (arg === '--backup') options.backup = argv[++i]
    else if (arg === '--bindings') options.bindings = argv[++i]
    else if (arg === '--channel-keys') options.channelKeys = argv[++i]
    else if (arg === '--auth-cache') options.authCache = argv[++i]
    else if (arg === '--alerts') options.alerts = argv[++i]
    else if (arg === '--verbose') options.verbose = true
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
    'user-agent': USER_AGENT,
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
    return { status: res.status, json, headers: res.headers }
  }
}

function readAuthCache(authCachePath) {
  if (!authCachePath) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(authCachePath, 'utf8'))
    if (parsed && typeof parsed === 'object' && parsed.access_token) return parsed
  } catch {
    // Missing or corrupt cache just falls through to refresh/login.
  }
  return null
}

function writeAuthCache(authCachePath, data) {
  if (!authCachePath) return
  try {
    fs.mkdirSync(path.dirname(path.resolve(authCachePath)), { recursive: true })
    const tmp = `${authCachePath}.tmp`
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        { version: 1, updated_at: new Date().toISOString(), ...data },
        null,
        2
      ) + '\n',
      { mode: 0o600 }
    )
    fs.renameSync(tmp, authCachePath)
  } catch {
    // Best effort: a missed write only costs a re-login.
  }
}

function refreshCookieFromResponse(res) {
  let cookies = []
  if (typeof res.headers?.getSetCookie === 'function') {
    cookies = res.headers.getSetCookie()
  } else {
    const single = res.headers?.get?.('set-cookie')
    if (single) cookies = [single]
  }
  for (const cookie of cookies) {
    const match = /(?:^|[;,\s])new_api_refresh=([^;,\s]+)/.exec(cookie)
    if (match && match[1]) return decodeURIComponent(match[1])
  }
  return ''
}

async function adminLogin(baseUrl, username, password, authCachePath = '') {
  const cached = readAuthCache(authCachePath)
  const now = Math.floor(Date.now() / 1000)
  if (
    cached?.access_token &&
    cached.user_id &&
    Number(cached.access_expires_at) > now + 30
  ) {
    return {
      api: createApiClient(baseUrl, cached.access_token, cached.user_id),
      logout: async () => {},
    }
  }
  if (cached?.refresh_token) {
    try {
      const res = await fetch(`${baseUrl}/api/user/auth/refresh`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': USER_AGENT,
          origin: baseUrl,
          cookie: `new_api_refresh=${cached.refresh_token}`,
        },
      })
      const text = await res.text()
      let json
      try {
        json = JSON.parse(text)
      } catch {
        json = null
      }
      if (res.ok && json?.success === true && json.data?.access_token) {
        const userId = json.data.user?.id || cached.user_id
        const refreshToken =
          refreshCookieFromResponse(res) || cached.refresh_token
        const expiresAt = Number(json.data.access_expires_at) || 0
        writeAuthCache(authCachePath, {
          user_id: userId,
          access_token: json.data.access_token,
          access_expires_at: expiresAt,
          refresh_token: refreshToken,
        })
        if (userId) {
          return {
            api: createApiClient(baseUrl, json.data.access_token, userId),
            logout: async () => {},
          }
        }
      }
    } catch {
      // Fall through to password login.
    }
  }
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
  const refreshToken = refreshCookieFromResponse(res)
  const accessExpiresAt = Number(res.json.data.access_expires_at) || 0
  if (authCachePath && (refreshToken || accessExpiresAt)) {
    writeAuthCache(authCachePath, {
      user_id: userId,
      access_token: token,
      access_expires_at: accessExpiresAt,
      refresh_token: refreshToken || '',
    })
  }
  const authed = createApiClient(baseUrl, token, userId)
  return { api: authed, logout: async () => {} }
}

export async function fetchUpstreamPricing(url) {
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

function normalizeOrigin(url) {
  return new URL(url).origin
}

export function loadUpstreamLines(options) {
  if (options.upstreamExplicit) {
    return [{ name: 'custom', url: normalizeOrigin(options.upstream) }]
  }
  if (options.lines) {
    try {
      const parsed = JSON.parse(fs.readFileSync(options.lines, 'utf8'))
      const list = Array.isArray(parsed) ? parsed : parsed?.lines
      if (Array.isArray(list)) {
        const lines = []
        for (const item of list) {
          if (!item || typeof item.url !== 'string' || !item.url.trim()) continue
          try {
            lines.push({
              name: String(item.name || item.route || item.url),
              url: normalizeOrigin(item.url.trim()),
            })
          } catch {
            // Ignore malformed line entries.
          }
        }
        if (lines.length > 0) return lines
      }
    } catch {
      // Missing/corrupt line config falls back to the built-in order.
    }
  }
  return DEFAULT_UPSTREAM_LINES.map((line) => ({ ...line }))
}

async function fetchUpstreamPricingWithLines(lines) {
  const failures = []
  for (const line of lines) {
    try {
      const upstream = await fetchUpstreamPricing(`${line.url}/api/pricing`)
      return { upstream, line, failures }
    } catch (err) {
      failures.push({ name: line.name, url: line.url, error: err.message })
    }
  }
  throw new Error(
    `all upstream lines failed: ${failures
      .map((item) => `${item.name} ${item.url} (${item.error})`)
      .join('; ')}`
  )
}

export function channelModelNames(channel) {
  return [
    ...new Set(
      String(channel?.models || '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
    ),
  ]
}

export function isUpstreamChannel(channel, extraHosts = null) {
  const raw = String(channel?.base_url || '').toLowerCase()
  if (raw.includes(UPSTREAM_HOST_MARKER)) return true
  if (extraHosts) {
    try {
      return extraHosts.has(new URL(raw).hostname.toLowerCase())
    } catch {
      return false
    }
  }
  return false
}

export function buildUpstreamGroupIndex(upstream) {
  const groups = new Map()
  for (const [name, ratio] of Object.entries(upstream?.group_ratio || {})) {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) continue
    groups.set(name, { ratio, models: new Set(), fixedExprModels: [] })
  }
  for (const model of upstream?.data || []) {
    if (!model?.model_name) continue
    for (const name of model.enable_groups || []) {
      const group = groups.get(name)
      if (group) group.models.add(model.model_name)
    }
    for (const name of Object.keys(model.group_billing_exprs || {})) {
      const group = groups.get(name)
      if (group) group.fixedExprModels.push(model.model_name)
    }
  }
  return groups
}

// Resolve which upstream group a local channel currently maps to.
// `keyModels` is the live /v1/models result for the channel's upstream key
// (null when not probed or empty). A known previous binding wins while the
// upstream still exposes that group name.
export function resolveChannelBinding({
  channel,
  upstreamGroups,
  keyModels = null,
  keyForbidden = false,
  previousBinding = null,
  localGroupRatio,
  multiplier = DEFAULT_GROUP_MULTIPLIER,
  excludeGroups = null,
}) {
  const previous = previousBinding?.upstream_group
  if (previous && upstreamGroups.has(previous)) {
    return { status: 'bound', upstreamGroup: previous, via: 'previous' }
  }
  if (keyForbidden) {
    return { status: 'dead', reason: 'upstream rejected the channel key (401/403)' }
  }

  const useKeyModels = keyModels instanceof Set && keyModels.size > 0
  const signal = useKeyModels
    ? keyModels
    : new Set(channelModelNames(channel))
  if (signal.size === 0) {
    return {
      status: 'unresolved',
      reason: 'no model signal from the channel key or local channel models',
    }
  }

  const scored = []
  for (const [name, info] of upstreamGroups) {
    if (excludeGroups?.has?.(name)) continue
    let common = 0
    for (const model of signal) {
      if (info.models.has(model)) common++
    }
    if (common === 0) continue
    let baseScore = 1
    if (common === signal.size) {
      baseScore = info.models.size === signal.size ? 3 : 2
    }
    let target
    try {
      target = roundUpRatio(info.ratio, multiplier)
    } catch {
      continue
    }
    const ratioMatch =
      Number.isFinite(localGroupRatio) &&
      Math.abs(target - localGroupRatio) < 1e-9
    scored.push({
      name,
      score: baseScore * 10000 + (ratioMatch ? 1000 : 0),
      baseScore,
      ratioMatch,
      ratio: info.ratio,
      target,
    })
  }

  if (scored.length === 0) {
    return { status: 'unresolved', reason: 'no matching upstream group' }
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  const top = scored[0]
  const ties = scored.filter((candidate) => candidate.score === top.score)
  if (ties.length > 1) {
    return {
      status: 'ambiguous',
      reason: `ambiguous upstream group: ${ties.map((c) => c.name).join(' | ')}`,
      candidates: ties.map((candidate) => ({
        name: candidate.name,
        ratio: candidate.ratio,
        target: candidate.target,
      })),
    }
  }
  const source = useKeyModels ? 'key-models' : 'channel-models'
  const matchKind =
    top.baseScore === 3 ? 'exact' : top.baseScore === 2 ? 'subset' : 'partial'
  return {
    status: 'bound',
    upstreamGroup: top.name,
    via: `${source}-${matchKind}${top.ratioMatch ? '+ratio' : ''}`,
  }
}

export function planModelPricing({
  models,
  upstreamByModel,
  entries,
  pluginKey = TASK_PLUGIN_KEY,
}) {
  const changes = []
  const errors = []
  const warnings = []
  for (const modelName of models) {
    const upstreamModel = upstreamByModel.get(modelName)
    if (!upstreamModel) continue
    let built
    try {
      built = buildPricingDraft(upstreamModel, { pluginKey })
    } catch (err) {
      errors.push({ model: modelName, message: err.message })
      continue
    }
    warnings.push(...built.warnings)
    const entry = entries.get(modelName)
    if (!entry) {
      errors.push({
        model: modelName,
        message: 'local pricing snapshot entry missing',
      })
      continue
    }
    if (built.draft['billing_setting.plugin_billing_expr']) {
      const pluginVariant = (entry.plugin_variants || []).find(
        (variant) => variant.plugin_key === pluginKey
      )
      if (!pluginVariant) {
        errors.push({
          model: modelName,
          message: `local plugin "${pluginKey}" does not declare this model`,
        })
        continue
      }
    }
    if (!pricingValuesEqual(built.draft, entry.configured)) {
      changes.push({
        model_name: modelName,
        expected_version: entry.version,
        pricing: built.draft,
        before: entry.configured,
      })
    }
  }
  return { changes, errors, warnings }
}

export function planChannelPrune({ localModels, expectedModels }) {
  return {
    stale: localModels.filter((model) => !expectedModels.has(model)),
    nextModels: localModels.filter((model) => expectedModels.has(model)),
  }
}

function readAlertsFile(alertsPath) {
  if (!alertsPath) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(alertsPath, 'utf8'))
    return Array.isArray(parsed?.alerts) ? parsed.alerts : []
  } catch {
    return []
  }
}

function writeAlertsFile(alertsPath, payload) {
  fs.mkdirSync(path.dirname(path.resolve(alertsPath)), { recursive: true })
  const tmp = `${alertsPath}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', {
    mode: 0o600,
  })
  fs.renameSync(tmp, alertsPath)
}

function recordFailureAlert(alertsPath, message) {
  if (!alertsPath) return
  let existing = null
  try {
    existing = JSON.parse(fs.readFileSync(alertsPath, 'utf8'))
  } catch {
    existing = null
  }
  writeAlertsFile(alertsPath, {
    version: 1,
    updated_at: new Date().toISOString(),
    last_run: {
      ok: false,
      failed_at: new Date().toISOString(),
      error: String(message).slice(0, 500),
    },
    alerts: Array.isArray(existing?.alerts) ? existing.alerts : [],
  })
}

export function buildUpstreamGroupAlerts({
  upstream,
  upstreamGroups,
  boundUpstreamNames,
  multiplier = DEFAULT_GROUP_MULTIPLIER,
  previousAlerts = [],
}) {
  const previous = new Map((previousAlerts || []).map((alert) => [alert?.id, alert]))
  const now = new Date().toISOString()
  const usable = upstream?.usable_group || {}
  const alerts = []
  for (const [name, info] of upstreamGroups) {
    if (boundUpstreamNames.has(name)) continue
    const previousAlert = previous.get(`upstream-new-group:${name}`)
    const previousUnsupported = previous.get(
      `upstream-unsupported-group:${name}`
    )
    if (info.fixedExprModels.length > 0) {
      alerts.push({
        id: `upstream-unsupported-group:${name}`,
        type: 'upstream_unsupported_group',
        severity: 'info',
        status: 'open',
        first_seen: previousUnsupported?.first_seen || now,
        last_seen: now,
        title: `上游分组使用按次计费表达式（暂不支持）: ${name}`,
        detail: `该分组有 ${info.fixedExprModels.length} 个模型使用 group_billing_exprs（按次固定价）；当前网关不支持分组级表达式，脚本会跳过并保证该组不可售。`,
        data: {
          upstream_group: name,
          ratio: info.ratio,
          description: usable[name] || null,
          fixed_expr_models: [...info.fixedExprModels],
        },
        suggested_action:
          '无需立即处理；如需支持按次计费请参考 STARBRIDGE-CONCLUSIONS.local.md §2',
      })
      continue
    }
    let target = null
    try {
      target = roundUpRatio(info.ratio, multiplier)
    } catch {
      target = null
    }
    alerts.push({
      id: `upstream-new-group:${name}`,
      type: 'upstream_new_group',
      severity: 'action',
      status: 'open',
      first_seen: previousAlert?.first_seen || now,
      last_seen: now,
      title: `上游出现未接入的新分组: ${name}`,
      detail: `上游分组 ${name}：倍率 ${info.ratio}，${info.models.size} 个模型；当前没有活跃渠道绑定它。`,
      data: {
        upstream_group: name,
        ratio: info.ratio,
        target_ratio_if_default_multiplier: target,
        description: usable[name] || null,
        models: [...info.models].sort(),
      },
      suggested_action:
        '确认需要接入时：① 在上游后台获取该分组 API Key；② 新建本地渠道（base_url https://speed.apophiscode.com，模型从 models 中挑选）并归入一个本地分组；③ 运行同步（下一轮会自动按 Key 模型集识别并把倍率写入）；④ 配置 UserUsableGroups/AutoGroups 描述。暂不接入则无需操作。',
    })
  }
  return alerts
}

function loadBindings(bindingsPath) {
  if (!bindingsPath) return { version: 1, bindings: {} }
  try {
    const parsed = JSON.parse(fs.readFileSync(bindingsPath, 'utf8'))
    if (parsed && typeof parsed === 'object' && parsed.bindings) return parsed
  } catch {
    // Missing or corrupt state falls back to live matching.
  }
  return { version: 1, bindings: {} }
}

function loadChannelKeys(keysPath) {
  const map = new Map()
  if (!keysPath) return map
  try {
    const rows = JSON.parse(fs.readFileSync(keysPath, 'utf8'))
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row && row.id !== undefined && row.key) {
          map.set(String(row.id), String(row.key))
        }
      }
    }
  } catch {
    // Keys are optional; matching falls back to local channel models.
  }
  return map
}

async function probeKeyModels(upstreamOrigin, key) {
  try {
    const res = await fetch(`${upstreamOrigin}/v1/models`, {
      headers: { Authorization: `Bearer ${key}`, 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(20000),
    })
    if (res.status === 401 || res.status === 403) return { forbidden: true }
    if (!res.ok) return { error: `HTTP ${res.status}` }
    const body = await res.json()
    return {
      models: new Set(
        (body?.data || [])
          .map((item) => item?.id)
          .filter((id) => typeof id === 'string' && id)
      ),
    }
  } catch (err) {
    return { error: err.message }
  }
}

async function updateChannel(api, channelId, patch) {
  const detail = await api(`/api/channel/${channelId}`)
  if (detail.json?.success !== true || !detail.json.data) {
    throw new Error(`failed to read channel ${channelId} for update`)
  }
  const payload = { ...detail.json.data, ...patch }
  delete payload.status
  delete payload.key
  for (const field of [
    'balance',
    'used_quota',
    'balance_updated_time',
    'test_time',
    'response_time',
    'channel_info',
  ]) {
    delete payload[field]
  }
  const res = await api('/api/channel/', { method: 'PUT', body: payload })
  if (res.json?.success !== true) {
    throw new Error(
      `failed to update channel ${channelId}: ${JSON.stringify(res.json).slice(0, 200)}`
    )
  }
}

async function updateChannelModels(api, channelId, modelsString) {
  await updateChannel(api, channelId, { models: modelsString })
}

export function buildLineFailoverAlert({
  activeLine,
  preferredLine,
  lineFailures = [],
  lineSwitchUpdates = [],
  previousAlerts = [],
}) {
  if (!lineFailures || lineFailures.length === 0) return []
  const now = new Date().toISOString()
  const id = `upstream-line-failover:${activeLine.name}`
  const previous = (previousAlerts || []).find((alert) => alert?.id === id)
  return [
    {
      id,
      type: 'upstream_line_failover',
      severity: 'warning',
      status: 'open',
      first_seen: previous?.first_seen || now,
      last_seen: now,
      title: `上游线路故障，已切换至 ${activeLine.name}`,
      detail:
        `失败线路：${lineFailures.map((item) => `${item.name} ${item.url} (${item.error})`).join('; ')}；` +
        `当前使用 ${activeLine.name} ${activeLine.url}；${lineSwitchUpdates.length} 个渠道 base_url 指向该线路。` +
        `首选线路：${preferredLine ? `${preferredLine.name} ${preferredLine.url}` : 'unknown'}`,
      data: {
        active_line: activeLine,
        preferred_line: preferredLine || null,
        failed_lines: lineFailures,
        switched_channel_ids: lineSwitchUpdates.map((item) => item.channelId),
      },
      suggested_action:
        '通常无需操作；首选线路恢复后脚本会自动切回并在下一轮清除此告警；如长时间停留在备用线路请检查上游线路状态。',
    },
  ]
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  for (const [label, value] of [
    ['multiplier', options.multiplier],
    ['budget multiplier', options.budgetMultiplier],
  ]) {
    if (!Number.isFinite(value) || value <= 1 || value > 100) {
      throw new Error(`invalid ${label}: ${value}`)
    }
  }
  options.budgetGroups = new Set(options.budgetGroups)
  const baseUrl = requireEnv('NEW_API_BASE').replace(/\/$/, '')
  const username = requireEnv('NEW_API_ADMIN_USER')
  const password = requireEnv('NEW_API_ADMIN_PASS')
  const bindingsPath =
    options.bindings ||
    (options.backup
      ? path.join(path.dirname(path.resolve(options.backup)), 'pricing-bindings.json')
      : '')
  const authCachePath =
    options.authCache ||
    (bindingsPath
      ? path.join(
          path.dirname(path.resolve(bindingsPath)),
          'pricing-sync-auth.json'
        )
      : '')
  const alertsPath =
    options.alerts ||
    (bindingsPath
      ? path.join(path.dirname(path.resolve(bindingsPath)), 'pricing-sync-alerts.json')
      : '')

  const session = await adminLogin(baseUrl, username, password, authCachePath)
  const api = session.api
  try {
    const lines = loadUpstreamLines(options)
    const {
      upstream,
      line: activeLine,
      failures: lineFailures,
    } = await fetchUpstreamPricingWithLines(lines)
    const upstreamOrigin = activeLine.url
    const lineHosts = new Set(
      lines
        .map((line) => {
          try {
            return new URL(line.url).hostname.toLowerCase()
          } catch {
            return ''
          }
        })
        .filter(Boolean)
    )
    const upstreamByModel = new Map()
    for (const model of upstream.data) {
      if (model?.model_name) upstreamByModel.set(model.model_name, model)
    }
    const upstreamGroups = buildUpstreamGroupIndex(upstream)
    const unknownFields = findUnknownUpstreamModelFields(upstream)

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

    const channelsRes = await api('/api/channel/?p=0&page_size=200')
    const channelPayload = channelsRes.json?.data
    const allChannels = Array.isArray(channelPayload)
      ? channelPayload
      : channelPayload?.items || []
    if (!Array.isArray(allChannels) || allChannels.length === 0) {
      throw new Error('failed to read channels')
    }

    const snapshotRes = await api('/api/option/model_pricing')
    if (snapshotRes.json?.success !== true) {
      throw new Error('failed to read model pricing configuration')
    }
    const snapshot = snapshotRes.json.data
    const entries = new Map(
      (snapshot.entries || []).map((entry) => [entry.model_name, entry])
    )

    const state = loadBindings(bindingsPath)
    const keyMap = loadChannelKeys(options.channelKeys)

    const allUpstream = allChannels.filter((channel) =>
      isUpstreamChannel(channel, lineHosts)
    )
    const upstreamChannels = allUpstream.filter(
      (channel) => channel.status === 1 || channel.status === 3
    )
    const lineSwitchUpdates = []
    for (const channel of upstreamChannels) {
      let currentOrigin = String(channel.base_url || '')
      try {
        currentOrigin = normalizeOrigin(channel.base_url)
      } catch {
        // Keep raw value for the comparison below.
      }
      if (currentOrigin.toLowerCase() !== activeLine.url.toLowerCase()) {
        lineSwitchUpdates.push({
          channelId: channel.id,
          channelName: channel.name,
          before: channel.base_url,
          after: activeLine.url,
        })
      }
    }
    const stateSuspended =
      state.suspended && typeof state.suspended === 'object'
        ? state.suspended
        : {}
    const recoverCandidates = allUpstream.filter(
      (channel) => channel.status === 2 && stateSuspended[String(channel.id)]
    )

    const claimedGroups = new Set()
    const bound = []
    const suspensions = []
    const recoveries = []
    const notes = []

    const pendingProbe = []
    for (const channel of upstreamChannels) {
      const previousBinding = state.bindings?.[String(channel.id)] || null
      const previousGroup = previousBinding?.upstream_group
      if (
        previousGroup &&
        upstreamGroups.has(previousGroup) &&
        !claimedGroups.has(previousGroup)
      ) {
        const groupInfo = upstreamGroups.get(previousGroup)
        if (groupInfo.fixedExprModels.length > 0) {
          suspensions.push({
            channelId: channel.id,
            channelName: channel.name,
            group: channel.group,
            reason: `upstream group uses per-call group_billing_exprs (${groupInfo.fixedExprModels.length} model(s)); unsupported`,
          })
          continue
        }
        claimedGroups.add(previousGroup)
        bound.push({
          channel,
          localGroup: channel.group,
          upstreamGroup: previousGroup,
          ratio: groupInfo.ratio,
          via: 'previous',
          keyModels: null,
          reboundFrom: null,
          previousWasMissing: false,
          recovered: false,
        })
        continue
      }
      pendingProbe.push({ channel, previousBinding, mode: 'active' })
    }
    for (const channel of recoverCandidates) {
      const suspendedMeta = stateSuspended[String(channel.id)]
      const previousBinding =
        state.bindings?.[String(channel.id)] ||
        (suspendedMeta?.upstream_group
          ? { upstream_group: suspendedMeta.upstream_group }
          : null)
      pendingProbe.push({ channel, previousBinding, mode: 'recover' })
    }

    const withProbes = []
    for (const item of pendingProbe) {
      const previousGroup = item.previousBinding?.upstream_group
      const previousStillValid = Boolean(
        previousGroup && upstreamGroups.has(previousGroup)
      )
      let keyModels = null
      let keyForbidden = false
      let probeTemporaryError = false
      if (!previousStillValid) {
        const key = keyMap.get(String(item.channel.id))
        if (key) {
          const probe = await probeKeyModels(upstreamOrigin, key)
          if (probe.forbidden) keyForbidden = true
          else if (probe.models) keyModels = probe.models
          else {
            probeTemporaryError = true
            notes.push(
              `channel ${item.channel.id}: key probe failed (${probe.error})`
            )
          }
        } else {
          probeTemporaryError = true
          notes.push(
            `channel ${item.channel.id}: no upstream key available for probing`
          )
        }
      }
      withProbes.push({
        ...item,
        previousStillValid,
        keyModels,
        keyForbidden,
        probeTemporaryError,
        resolution: null,
      })
    }

    let pending = withProbes
    const resolvedBound = []
    while (pending.length > 0) {
      let progressed = false
      const next = []
      for (const item of pending) {
        const resolution = resolveChannelBinding({
          channel: item.channel,
          upstreamGroups,
          keyModels: item.keyModels,
          keyForbidden: item.keyForbidden,
          previousBinding: item.previousBinding,
          localGroupRatio: currentRatios[item.channel.group],
          multiplier: multiplierForGroup(item.channel.group, options),
          excludeGroups: claimedGroups,
        })
        let accepted = false
        if (resolution.status === 'bound') {
          const groupInfo = upstreamGroups.get(resolution.upstreamGroup)
          if (groupInfo.fixedExprModels.length > 0) {
            item.resolution = {
              status: 'unresolved',
              reason: `upstream group uses per-call group_billing_exprs (${groupInfo.fixedExprModels.length} model(s)); unsupported`,
            }
          } else {
            claimedGroups.add(resolution.upstreamGroup)
            resolvedBound.push({ item, resolution })
            progressed = true
            accepted = true
          }
        } else {
          item.resolution = resolution
        }
        if (!accepted) next.push(item)
      }
      if (!progressed) {
        pending = next
        break
      }
      pending = next
    }

    for (const { item, resolution } of resolvedBound) {
      const groupInfo = upstreamGroups.get(resolution.upstreamGroup)
      const previousGroup = item.previousBinding?.upstream_group
      const entry = {
        channel: item.channel,
        localGroup: item.channel.group,
        upstreamGroup: resolution.upstreamGroup,
        ratio: groupInfo.ratio,
        via: resolution.via,
        keyModels: item.keyModels,
        reboundFrom:
          previousGroup && previousGroup !== resolution.upstreamGroup
            ? previousGroup
            : null,
        previousWasMissing: !item.previousStillValid,
        recovered: item.mode === 'recover',
      }
      bound.push(entry)
      if (item.mode === 'recover') recoveries.push(entry)
    }

    for (const item of pending) {
      const resolution = item.resolution || {
        status: 'unresolved',
        reason: 'unresolved',
      }
      if (item.mode === 'recover') {
        notes.push(
          `channel ${item.channel.id}: stays suspended (${resolution.reason})`
        )
        continue
      }
      if (item.probeTemporaryError && resolution.status === 'unresolved') {
        notes.push(
          `channel ${item.channel.id}: skipped this run (${resolution.reason})`
        )
        continue
      }
      suspensions.push({
        channelId: item.channel.id,
        channelName: item.channel.name,
        group: item.channel.group,
        reason: resolution.reason,
      })
    }

    const targetRatios = { ...currentRatios }
    const ratioChanges = []
    const groupTargets = new Map()
    for (const item of bound) {
      let target
      try {
        target = roundUpRatio(item.ratio, multiplierForGroup(item.localGroup, options))
      } catch (err) {
        suspensions.push({
          channelId: item.channel.id,
          channelName: item.channel.name,
          group: item.localGroup,
          reason: err.message,
        })
        continue
      }
      item.targetRatio = target
      const assigned = groupTargets.get(item.localGroup)
      if (assigned !== undefined && assigned > target + 1e-9) {
        // Another channel in the same local group already set a higher target.
        notes.push(
          `group ${item.localGroup}: keeping higher target from another channel`
        )
        continue
      }
      groupTargets.set(item.localGroup, target)
    }
    for (const [group, target] of groupTargets) {
      const previous = currentRatios[group]
      if (previous === undefined || Math.abs(previous - target) > 1e-9) {
        const item = bound.find((candidate) => candidate.localGroup === group)
        ratioChanges.push({
          group,
          previous,
          target,
          upstream: item?.ratio,
        })
      }
      targetRatios[group] = target
    }
    const effectiveBound = bound.filter((item) => item.targetRatio !== undefined)
    const boundUpstreamNames = new Set(
      effectiveBound.map((item) => item.upstreamGroup)
    )
    for (const name of upstreamGroups.keys()) {
      if (!boundUpstreamNames.has(name)) {
        notes.push(`upstream group "${name}" is not mapped to any active channel`)
      }
    }
    const previousAlerts = readAlertsFile(alertsPath)
    const upstreamGroupAlerts = buildUpstreamGroupAlerts({
      upstream,
      upstreamGroups,
      boundUpstreamNames,
      multiplier: options.multiplier,
      previousAlerts,
    })
    const lineAlerts = buildLineFailoverAlert({
      activeLine,
      preferredLine: lines[0] || null,
      lineFailures,
      lineSwitchUpdates,
      previousAlerts,
    })
    const allAlerts = [...upstreamGroupAlerts, ...lineAlerts]
    // Remove ratio items that were suspended this run from the target map.
    for (const suspended of suspensions) {
      if (
        suspended.group in targetRatios &&
        !effectiveBound.some((item) => item.localGroup === suspended.group)
      ) {
        delete targetRatios[suspended.group]
      }
    }
    if (
      suspensions.length > 1 &&
      suspensions.length * 2 > upstreamChannels.length
    ) {
      throw new Error(
        `refusing to apply: ${suspensions.length} of ${upstreamChannels.length} active upstream channels would be suspended ` +
          `(${suspensions.map((item) => `#${item.channelId}:${item.reason}`).join('; ')}); check key export / upstream outage before retrying`
      )
    }

    const managedModels = new Set()
    for (const item of effectiveBound) {
      for (const model of channelModelNames(item.channel)) managedModels.add(model)
    }
    const modelPlan = planModelPricing({
      models: managedModels,
      upstreamByModel,
      entries,
    })

    const channelUpdates = []
    for (const item of effectiveBound) {
      if (!item.upstreamGroup) continue
      const expected =
        item.keyModels && item.keyModels.size > 0
          ? item.keyModels
          : upstreamGroups.get(item.upstreamGroup).models
      const localModels = channelModelNames(item.channel)
      const prune = planChannelPrune({ localModels, expectedModels: expected })
      if (prune.stale.length === 0) continue
      if (prune.nextModels.length === 0) {
        notes.push(
          `channel ${item.channel.id}: refusing to prune every model (stale: ${prune.stale.join(', ')})`
        )
        continue
      }
      channelUpdates.push({
        channelId: item.channel.id,
        channelName: item.channel.name,
        localGroup: item.localGroup,
        before: item.channel.models,
        after: prune.nextModels.join(','),
        removed: prune.stale,
      })
    }

    const writeSuccessAlerts = () => {
      if (!alertsPath) return
      writeAlertsFile(alertsPath, {
        version: 1,
        updated_at: new Date().toISOString(),
        last_run: {
          ok: true,
          upstream: `${activeLine.url}/api/pricing`,
          upstream_line: activeLine.name,
          upstream_pricing_version: upstream.pricing_version || null,
          failed_lines: lineFailures.length,
          active_upstream_channels: upstreamChannels.length,
          resolved_channels: effectiveBound.length,
          suspended_channels: suspensions.length,
          recovered_channels: recoveries.length,
          group_ratio_changes: ratioChanges.length,
          model_pricing_changes: modelPlan.changes.length,
          channel_model_prunes: channelUpdates.length,
          line_switches: lineSwitchUpdates.length,
        },
        alerts: allAlerts,
      })
    }

    const rebound = effectiveBound.filter(
      (item) => item.reboundFrom && !item.recovered
    )
    const newlyBound = effectiveBound.filter(
      (item) => item.previousWasMissing && !item.reboundFrom && !item.recovered
    )
    const recovered = effectiveBound.filter((item) => item.recovered)

    console.log(
      `[${new Date().toISOString()}] upstream pricing_version ${upstream?.pricing_version || 'unknown'} | groups=${upstreamGroups.size} | active upstream channels=${upstreamChannels.length}`
    )
    console.log(
      `bindings: resolved=${effectiveBound.length} (rebound=${rebound.length}, new=${newlyBound.length}, recovered=${recovered.length}) suspended=${suspensions.length}`
    )
    for (const item of recovered) {
      console.log(
        `  RECOVER channel#${item.channel.id} ${item.channel.name}: "${item.upstreamGroup}" (${item.via})`
      )
    }
    for (const item of rebound) {
      console.log(
        `  REBIND channel#${item.channel.id} ${item.channel.name}: "${item.reboundFrom}" -> "${item.upstreamGroup}" (${item.via})`
      )
    }
    for (const item of newlyBound) {
      console.log(
        `  BIND channel#${item.channel.id} ${item.channel.name}: "${item.upstreamGroup}" (${item.via})`
      )
    }
    for (const suspended of suspensions) {
      console.log(
        `  SUSPEND channel#${suspended.channelId} ${suspended.channelName} (${suspended.group}): ${suspended.reason}`
      )
    }
    if (lineFailures.length > 0) {
      console.log(
        `  LINE-FAILOVER: ${lineFailures.map((item) => `${item.name} ${item.url} (${item.error})`).join('; ')} -> using ${activeLine.name} ${activeLine.url}`
      )
    }
    if (lineSwitchUpdates.length > 0) {
      console.log(
        `line switches: ${lineSwitchUpdates.length} channel(s) -> ${activeLine.url}`
      )
    }
    console.log(`group ratio changes: ${ratioChanges.length}`)
    for (const change of ratioChanges) {
      console.log(
        `  ${change.group}: ${change.previous ?? '(unset)'} -> ${change.target} (upstream ${change.upstream})`
      )
    }
    console.log(`model pricing changes: ${modelPlan.changes.length}`)
    for (const change of modelPlan.changes.slice(0, 30)) {
      console.log(`  ${change.model_name}: ${JSON.stringify(change.pricing)}`)
    }
    if (modelPlan.changes.length > 30) {
      console.log(`  ... and ${modelPlan.changes.length - 30} more`)
    }
    console.log(`channel model prunes: ${channelUpdates.length}`)
    for (const update of channelUpdates) {
      console.log(
        `  channel#${update.channelId} ${update.channelName}: remove ${update.removed.join(', ')}`
      )
    }
    const errors = [
      ...modelPlan.errors.map((err) => `model ${err.model}: ${err.message}`),
    ]
    for (const error of errors) console.error(`ERROR ${error}`)
    for (const note of notes) console.log(`NOTE  ${note}`)
    if (unknownFields.length > 0) {
      for (const item of unknownFields) {
        console.log(
          `WARN  unrecognized upstream field "${item.field}" (e.g. ${item.models.join(', ')}); ignored`
        )
      }
    }
    if (options.verbose) {
      for (const warning of [...new Set(modelPlan.warnings)]) {
        console.log(`WARN  ${warning}`)
      }
    } else if (modelPlan.warnings.length > 0) {
      console.log(`warnings: ${new Set(modelPlan.warnings).size} (use --verbose)`)
    }

    const nextBindings = {}
    for (const item of effectiveBound) {
      if (!item.upstreamGroup) continue
      nextBindings[String(item.channel.id)] = {
        upstream_group: item.upstreamGroup,
        upstream_ratio: item.ratio,
        local_group: item.localGroup,
      }
    }
    const eventual = eventualBindings(state.bindings, nextBindings)
    const nextSuspended = { ...stateSuspended }
    for (const item of recoveries) {
      delete nextSuspended[String(item.channel.id)]
    }
    for (const suspended of suspensions) {
      const existing = stateSuspended[String(suspended.channelId)]
      const group = suspended.group
      const usableDescription =
        existing && typeof existing.usable_description === 'string'
          ? existing.usable_description
          : Object.prototype.hasOwnProperty.call(usableGroups, group)
            ? usableGroups[group]
            : null
      const autoIndex =
        existing && Number.isInteger(existing.auto_index)
          ? existing.auto_index
          : autoGroups.indexOf(group)
      nextSuspended[String(suspended.channelId)] = {
        channel_name: suspended.channelName,
        group,
        reason: suspended.reason,
        upstream_group:
          state.bindings?.[String(suspended.channelId)]?.upstream_group || null,
        usable_description: usableDescription,
        auto_index: autoIndex,
        suspended_at:
          existing?.suspended_at || new Date().toISOString(),
      }
    }
    for (const key of Object.keys(nextSuspended)) {
      const stillSuspendedChannel = allUpstream.some(
        (channel) => String(channel.id) === key && channel.status === 2
      )
      const suspendedNow = suspensions.some(
        (item) => String(item.channelId) === key
      )
      if (!stillSuspendedChannel && !suspendedNow) delete nextSuspended[key]
    }
    const stateChanged =
      JSON.stringify(eventual) !== JSON.stringify(state.bindings || {}) ||
      JSON.stringify(nextSuspended) !== JSON.stringify(stateSuspended)

    const hiddenGroups = new Set()
    for (const suspended of suspensions) {
      if (!effectiveBound.some((item) => item.localGroup === suspended.group)) {
        hiddenGroups.add(suspended.group)
      }
    }
    const restoredUsableDescriptions = []
    const restoredAutoEntries = []
    for (const item of recoveries) {
      const meta = stateSuspended[String(item.channel.id)]
      if (
        meta?.usable_description &&
        typeof meta.usable_description === 'string'
      ) {
        restoredUsableDescriptions.push([meta.group, meta.usable_description])
      }
      if (Number.isInteger(meta?.auto_index) && meta.auto_index >= 0) {
        restoredAutoEntries.push({ group: meta.group, index: meta.auto_index })
      }
    }
    const hasMutations =
      ratioChanges.length > 0 ||
      modelPlan.changes.length > 0 ||
      channelUpdates.length > 0 ||
      suspensions.length > 0 ||
      recoveries.length > 0 ||
      lineSwitchUpdates.length > 0

    if (!options.apply) {
      writeSuccessAlerts()
      console.log(
        `preview only; ${hasMutations || stateChanged ? 'changes ready' : 'nothing to apply'}`
      )
      return
    }
    if (!hasMutations && !stateChanged) {
      writeSuccessAlerts()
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
          budget_multiplier: options.budgetMultiplier,
          budget_groups: [...options.budgetGroups],
          before: {
            GroupRatio: optionValues.GroupRatio,
            UserUsableGroups: optionValues.UserUsableGroups,
            AutoGroups: optionValues.AutoGroups,
            channel_models: Object.fromEntries(
              channelUpdates.map((update) => [String(update.channelId), update.before])
            ),
            model_pricing: Object.fromEntries(
              modelPlan.changes.map((change) => [
                change.model_name,
                { version: change.expected_version, configured: change.before },
              ])
            ),
            bindings: state.bindings || {},
            suspended: stateSuspended,
            channel_base_urls: Object.fromEntries(
              lineSwitchUpdates.map((update) => [String(update.channelId), update.before])
            ),
          },
          planned: {
            GroupRatio: targetRatios,
            line_switches: lineSwitchUpdates.map((update) => ({
              channel: update.channelId,
              before: update.before,
              after: update.after,
            })),
            model_changes: modelPlan.changes.map((change) => change.model_name),
            channel_models: channelUpdates.map((update) => ({
              channel: update.channelId,
              removed: update.removed,
              after: update.after,
            })),
            suspensions,
            recoveries: recoveries.map((item) => ({
              channel: item.channel.id,
              group: item.localGroup,
              upstream_group: item.upstreamGroup,
            })),
            bindings: eventual,
            suspended: nextSuspended,
          },
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
    console.log(`backup written: ${options.backup}`)

    if (suspensions.length > 0 || recoveries.length > 0) {
      const newUsable = { ...usableGroups }
      for (const group of hiddenGroups) delete newUsable[group]
      for (const [group, description] of restoredUsableDescriptions) {
        if (!(group in newUsable)) newUsable[group] = description
      }
      let newAuto = autoGroups.filter((group) => !hiddenGroups.has(group))
      for (const entry of restoredAutoEntries) {
        if (newAuto.includes(entry.group)) continue
        const index = Math.min(entry.index, newAuto.length)
        newAuto = [
          ...newAuto.slice(0, index),
          entry.group,
          ...newAuto.slice(index),
        ]
      }
      if (!pricingValuesEqual(newUsable, usableGroups)) {
        const updated = await api('/api/option/', {
          method: 'PUT',
          body: { key: 'UserUsableGroups', value: JSON.stringify(newUsable) },
        })
        if (updated.json?.success !== true) {
          throw new Error(`failed to update UserUsableGroups for suspensions/recoveries: ${JSON.stringify(updated.json).slice(0, 200)}`)
        }
      }
      if (!pricingValuesEqual(newAuto, autoGroups)) {
        const updated = await api('/api/option/', {
          method: 'PUT',
          body: { key: 'AutoGroups', value: JSON.stringify(newAuto) },
        })
        if (updated.json?.success !== true) {
          throw new Error(`failed to update AutoGroups for suspensions/recoveries: ${JSON.stringify(updated.json).slice(0, 200)}`)
        }
      }
      for (const suspended of suspensions) {
        const statusRes = await api(`/api/channel/${suspended.channelId}/status`, {
          method: 'POST',
          body: { status: 2 },
        })
        if (statusRes.json?.success !== true) {
          throw new Error(`failed to suspend channel ${suspended.channelId}: ${JSON.stringify(statusRes.json).slice(0, 200)}`)
        }
      }
      for (const item of recoveries) {
        const statusRes = await api(`/api/channel/${item.channel.id}/status`, {
          method: 'POST',
          body: { status: 1 },
        })
        if (statusRes.json?.success !== true) {
          throw new Error(`failed to recover channel ${item.channel.id}: ${JSON.stringify(statusRes.json).slice(0, 200)}`)
        }
      }
      console.log(
        `applied ${suspensions.length} suspension(s), ${recoveries.length} recovery(ies)`
      )
    }

    if (lineSwitchUpdates.length > 0) {
      for (const update of lineSwitchUpdates) {
        await updateChannel(api, update.channelId, { base_url: update.after })
      }
      console.log(
        `applied ${lineSwitchUpdates.length} channel base_url switch(es) -> ${activeLine.url}`
      )
    }

    if (ratioChanges.length > 0) {
      const updated = await api('/api/option/', {
        method: 'PUT',
        body: { key: 'GroupRatio', value: JSON.stringify(targetRatios) },
      })
      if (updated.json?.success !== true) {
        throw new Error(`failed to update GroupRatio: ${JSON.stringify(updated.json).slice(0, 200)}`)
      }
      console.log('applied GroupRatio')
    }

    if (modelPlan.changes.length > 0) {
      const changes = modelPlan.changes.map(
        ({ model_name, expected_version, pricing }) => ({
          model_name,
          expected_version,
          pricing,
        })
      )
      const updated = await api('/api/option/model_pricing', {
        method: 'PATCH',
        body: { changes },
      })
      if (updated.json?.success !== true) {
        throw new Error(`failed to update model pricing: ${JSON.stringify(updated.json).slice(0, 200)}`)
      }
      console.log(`applied ${changes.length} model pricing change(s)`)
    }

    for (const update of channelUpdates) {
      await updateChannelModels(api, update.channelId, update.after)
      console.log(`applied channel#${update.channelId} model prune`)
    }

    // Post-apply verification
    const optionsAfter = await api('/api/option/')
    const afterOptions = Object.fromEntries(
      (optionsAfter.json?.data || []).map((item) => [item.key, item.value])
    )
    if (ratioChanges.length > 0) {
      const afterRatios = JSON.parse(afterOptions.GroupRatio || '{}')
      for (const [group, target] of groupTargets) {
        if (Math.abs((afterRatios[group] ?? NaN) - target) > 1e-9) {
          throw new Error(`post-apply verification failed for group ${group} (backup: ${options.backup})`)
        }
      }
    }
    if (suspensions.length > 0) {
      const afterUsable = JSON.parse(afterOptions.UserUsableGroups || '{}')
      for (const group of hiddenGroups) {
        if (group in afterUsable) {
          throw new Error(`post-apply verification failed: suspended group ${group} still selectable`)
        }
      }
    }
    if (recoveries.length > 0) {
      const afterUsable = JSON.parse(afterOptions.UserUsableGroups || '{}')
      for (const [group] of restoredUsableDescriptions) {
        if (!(group in afterUsable)) {
          throw new Error(`post-apply verification failed: recovered group ${group} missing from UserUsableGroups`)
        }
      }
    }
    if (modelPlan.changes.length > 0) {
      const snapshotAfter = await api('/api/option/model_pricing')
      const entriesAfter = new Map(
        (snapshotAfter.json?.data?.entries || []).map((entry) => [entry.model_name, entry])
      )
      for (const change of modelPlan.changes) {
        const entry = entriesAfter.get(change.model_name)
        if (!entry || !pricingValuesEqual(entry.configured, change.pricing)) {
          throw new Error(`post-apply verification failed for ${change.model_name} (backup: ${options.backup})`)
        }
      }
    }
    if (channelUpdates.length > 0 || lineSwitchUpdates.length > 0) {
      const channelsAfter = await api('/api/channel/?p=0&page_size=200')
      const payloadAfter = channelsAfter.json?.data
      const listAfter = Array.isArray(payloadAfter)
        ? payloadAfter
        : payloadAfter?.items || []
      const channelsAfterById = new Map(listAfter.map((channel) => [channel.id, channel]))
      for (const update of channelUpdates) {
        const channelAfter = channelsAfterById.get(update.channelId)
        if (!channelAfter || channelAfter.models !== update.after) {
          throw new Error(`post-apply verification failed for channel ${update.channelId} models (backup: ${options.backup})`)
        }
      }
      for (const update of lineSwitchUpdates) {
        const channelAfter = channelsAfterById.get(update.channelId)
        let afterBaseUrl = String(channelAfter?.base_url || '')
        try {
          afterBaseUrl = normalizeOrigin(channelAfter.base_url)
        } catch {
          // compare raw when the stored URL is malformed
        }
        if (afterBaseUrl.toLowerCase() !== update.after.toLowerCase()) {
          throw new Error(`post-apply verification failed for channel ${update.channelId} base_url (backup: ${options.backup})`)
        }
      }
    }
    if (bindingsPath) {
      fs.mkdirSync(path.dirname(path.resolve(bindingsPath)), { recursive: true })
      fs.writeFileSync(
        bindingsPath,
        JSON.stringify(
          {
            version: 1,
            updated_at: new Date().toISOString(),
            upstream_pricing_version: upstream.pricing_version || null,
            bindings: eventual,
            suspended: nextSuspended,
          },
          null,
          2
        ) + '\n',
        { mode: 0o600 }
      )
    }
    writeSuccessAlerts()
    console.log('post-apply verification passed')
  } finally {
    await session.logout()
  }
}

function eventualBindings(stateBindings, nextBindings) {
  // Keep previous binding entries for channels we did not touch this run
  // (e.g. temporarily disabled channels), while refreshing every resolved one.
  const result = { ...(stateBindings || {}) }
  for (const [key, value] of Object.entries(nextBindings)) {
    result[key] = {
      upstream_group: value.upstream_group,
      upstream_ratio: value.upstream_ratio,
      local_group: value.local_group,
    }
  }
  return result
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main().catch((err) => {
    const argv = process.argv.slice(2)
    const alertsIndex = argv.indexOf('--alerts')
    const alertsPath =
      alertsIndex >= 0 ? argv[alertsIndex + 1] : process.env.PRICING_SYNC_ALERTS
    try {
      if (alertsPath) recordFailureAlert(alertsPath, err?.message || String(err))
    } catch {
      // Failure reporting must never mask the original error.
    }
    console.error(err.message)
    process.exit(1)
  })
}
