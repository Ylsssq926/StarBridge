import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const SYNC_SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'apophiscode-pricing-sync.mjs'
)

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve(`http://127.0.0.1:${port}`)
    })
  })
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()))
}

function modelEntry(overrides) {
  return {
    model_name: 'm',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 2,
    ...overrides,
  }
}

function createGateway(initial) {
  const state = {
    options: {
      GroupRatio: JSON.stringify(initial.groupRatio || {}),
      UserUsableGroups: JSON.stringify(initial.usableGroups || {}),
      AutoGroups: JSON.stringify(initial.autoGroups || []),
    },
    entries: new Map(
      Object.entries(initial.entries || {}).map(([name, configured]) => [
        name,
        { model_name: name, version: 'v1', configured },
      ])
    ),
    channels: (initial.channels || []).map((channel) => ({ ...channel })),
    upstreamKeys: { ...(initial.upstreamKeys || {}) },
    loginCount: 0,
    refreshCount: 0,
    refreshSerial: 1,
    refreshToken: 'sid-test.secret-1',
  }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
    })
    req.on('end', () => {
      const url = new URL(req.url, 'http://localhost')
      const pathname = url.pathname
      const method = req.method
      const body = raw ? JSON.parse(raw) : null
      const send = (status, payload, extraHeaders = {}) => {
        res.writeHead(status, {
          'content-type': 'application/json',
          ...extraHeaders,
        })
        res.end(JSON.stringify(payload))
      }
      const refreshCookie = `new_api_refresh=${state.refreshToken}; Path=/api/user/auth; HttpOnly; Secure; SameSite=Strict`
      if (method === 'POST' && pathname === '/api/user/login') {
        state.loginCount += 1
        return send(
          200,
          {
            success: true,
            data: {
              access_token: `access-${state.loginCount}`,
              access_expires_at: Math.floor(Date.now() / 1000) + 900,
              user: { id: 1 },
            },
          },
          { 'set-cookie': refreshCookie }
        )
      }
      if (method === 'POST' && pathname === '/api/user/auth/refresh') {
        const cookie = String(req.headers.cookie || '')
        if (!cookie.includes(`new_api_refresh=${state.refreshToken}`)) {
          return send(401, { success: false, message: 'invalid refresh' })
        }
        state.refreshCount += 1
        state.refreshSerial += 1
        state.refreshToken = `sid-test.secret-${state.refreshSerial}`
        return send(
          200,
          {
            success: true,
            data: {
              access_token: `refresh-access-${state.refreshSerial}`,
              access_expires_at: Math.floor(Date.now() / 1000) + 900,
              user: { id: 1 },
            },
          },
          {
            'set-cookie': `new_api_refresh=${state.refreshToken}; Path=/api/user/auth; HttpOnly; Secure; SameSite=Strict`,
          }
        )
      }
      if (method === 'POST' && pathname === '/api/user/auth/logout') {
        return send(200, { success: true })
      }
      if (method === 'GET' && pathname === '/api/option/') {
        return send(200, {
          success: true,
          data: Object.entries(state.options).map(([key, value]) => ({
            key,
            value,
          })),
        })
      }
      if (method === 'PUT' && pathname === '/api/option/') {
        state.options[body.key] = String(body.value)
        return send(200, { success: true, message: '' })
      }
      if (method === 'GET' && pathname === '/api/option/model_pricing') {
        return send(200, {
          success: true,
          data: { entries: [...state.entries.values()].map((e) => ({ ...e })) },
        })
      }
      if (method === 'PATCH' && pathname === '/api/option/model_pricing') {
        for (const change of body.changes) {
          const entry = state.entries.get(change.model_name)
          if (!entry || entry.version !== change.expected_version) {
            return send(409, { success: false, message: 'conflict' })
          }
        }
        for (const change of body.changes) {
          const entry = state.entries.get(change.model_name)
          state.entries.set(change.model_name, {
            model_name: change.model_name,
            version: `v${Number(entry.version.slice(1)) + 1}`,
            configured: change.pricing,
          })
        }
        return send(200, { success: true, data: { updated_models: [] } })
      }
      if (
        method === 'GET' &&
        (pathname === '/api/channel/' || pathname === '/api/channel')
      ) {
        return send(200, {
          success: true,
          data: { items: state.channels.map((c) => ({ ...c })) },
        })
      }
      const detailMatch = /^\/api\/channel\/(\d+)$/.exec(pathname)
      if (method === 'GET' && detailMatch) {
        const id = Number(detailMatch[1])
        const channel = state.channels.find((c) => c.id === id)
        return send(200, { success: Boolean(channel), data: channel })
      }
      if (method === 'PUT' && pathname === '/api/channel/') {
        const index = state.channels.findIndex((c) => c.id === body.id)
        if (index < 0) return send(200, { success: false, message: 'missing' })
        state.channels[index] = { ...state.channels[index], ...body }
        return send(200, { success: true, data: state.channels[index] })
      }
      const statusMatch = /^\/api\/channel\/(\d+)\/status$/.exec(pathname)
      if (method === 'POST' && statusMatch) {
        const id = Number(statusMatch[1])
        const channel = state.channels.find((c) => c.id === id)
        if (!channel) return send(200, { success: false, message: 'missing' })
        channel.status = body.status
        return send(200, { success: true, data: true })
      }
      send(404, { success: false, message: `unhandled ${method} ${pathname}` })
    })
  })
  return { state, server }
}

function createUpstream(initial) {
  const state = {
    version: 'test-v1',
    groupRatios: { ...(initial.groupRatios || {}) },
    models: (initial.models || []).map((model) => ({ ...model })),
    keyModels: { ...(initial.keyModels || {}) },
    forbiddenKeys: new Set(initial.forbiddenKeys || []),
  }
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const send = (status, payload) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    }
    if (req.method === 'GET' && url.pathname === '/api/pricing') {
      return send(200, {
        success: true,
        pricing_version: state.version,
        group_ratio: state.groupRatios,
        data: state.models,
      })
    }
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
      if (state.forbiddenKeys.has(token)) {
        return send(403, { error: { message: 'forbidden' } })
      }
      const ids = state.keyModels[token] || []
      return send(200, { data: ids.map((id) => ({ id })) })
    }
    send(404, { success: false })
  })
  return { state, server }
}

async function runSync({ gatewayUrl, upstreamUrl, dir, keysFile, apply = true, lines = null }) {
  const args = [
    SYNC_SCRIPT,
    '--bindings',
    path.join(dir, 'bindings.json'),
    '--channel-keys',
    keysFile,
    '--alerts',
    path.join(dir, 'alerts.json'),
  ]
  if (lines) {
    const linesFile = path.join(dir, 'lines.json')
    fs.writeFileSync(linesFile, JSON.stringify(lines))
    args.push('--lines', linesFile)
  } else {
    args.push('--upstream', `${upstreamUrl}/api/pricing`)
  }
  if (apply) {
    args.push(
      '--apply',
      '--multiplier',
      '1.5',
      '--backup',
      path.join(dir, 'backup.json')
    )
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      env: {
        ...process.env,
        NEW_API_BASE: gatewayUrl,
        NEW_API_ADMIN_USER: 'admin',
        NEW_API_ADMIN_PASS: 'pass',
      },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('close', (code) => {
      resolve({ code, stdout, stderr })
      })
  })
}

function writeKeys(dir, gateway) {
  const keysPath = path.join(dir, 'keys.json')
  fs.writeFileSync(
    keysPath,
    JSON.stringify(
      Object.entries(gateway.state.upstreamKeys).map(([id, key]) => ({
        id: Number(id),
        key,
      }))
    )
  )
  return keysPath
}

function readState(dir) {
  const file = path.join(dir, 'bindings.json')
  if (!fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function optionObject(gateway, key) {
  return JSON.parse(gateway.state.options[key])
}

test('follows price increases, rebinds renamed groups, prunes stale models and ignores local channels', async () => {
  const upstream = createUpstream({
    groupRatios: {
      'codex - 优选渠道': 0.1,
      'codex - 特惠渠道': 0.06,
      'claude - kiro正价': 0.45,
      'grok - 视频渠道': 1,
      'new - extra': 0.2,
    },
    models: [
      modelEntry({ model_name: 'gpt-a', model_ratio: 1, completion_ratio: 2, cache_ratio: 0.1, enable_groups: ['codex - 优选渠道', 'codex - 特惠渠道'] }),
      modelEntry({ model_name: 'gpt-b', model_ratio: 2, completion_ratio: 5, enable_groups: ['codex - 优选渠道', 'codex - 特惠渠道'] }),
      modelEntry({ model_name: 'claude-1', model_ratio: 2, completion_ratio: 5, cache_ratio: 0.05, enable_groups: ['claude - kiro正价'] }),
      modelEntry({ model_name: 'claude-2', model_ratio: 1, completion_ratio: 5, cache_ratio: 0.05, enable_groups: ['claude - kiro正价'] }),
      modelEntry({ model_name: 'gv-1', model_ratio: 0.5, completion_ratio: 1, enable_groups: ['grok - 视频渠道'] }),
      modelEntry({ model_name: 'extra-1', model_ratio: 1, completion_ratio: 2, enable_groups: ['new - extra'] }),
    ],
    keyModels: {
      k1: ['gpt-a', 'gpt-b'],
      k2: ['gpt-a', 'gpt-b'],
      k3: ['claude-1', 'claude-2'],
      k4: [],
    },
  })
  const gateway = createGateway({
    groupRatio: { default: 1, 'GPT-优选': 0.15, 'GPT-特惠': 0.09, 'Claude-Kiro': 0.68, '视频-Grok': 1.5, '语音-TTS': 1 },
    usableGroups: { 'GPT-优选': 'A', 'GPT-特惠': 'B', 'Claude-Kiro': 'C', '视频-Grok': 'D', '语音-TTS': 'E' },
    autoGroups: ['GPT-优选', 'GPT-特惠', 'Claude-Kiro', '视频-Grok'],
    entries: {
      'gpt-a': { ModelRatio: 1, CompletionRatio: 2, CacheRatio: 0.1 },
      'gpt-b': { ModelRatio: 2, CompletionRatio: 5 },
      'claude-1': { ModelRatio: 2, CompletionRatio: 5, CacheRatio: 0.05 },
      'claude-2': { ModelRatio: 1, CompletionRatio: 5, CacheRatio: 0.05 },
      'gv-1': { ModelRatio: 0.5, CompletionRatio: 1 },
    },
    channels: [
      { id: 1, name: 'GPT-优选', type: 1, status: 1, group: 'GPT-优选', base_url: 'https://speed.apophiscode.com', models: 'gpt-a,gpt-b' },
      { id: 2, name: 'GPT-特惠', type: 1, status: 1, group: 'GPT-特惠', base_url: 'https://speed.apophiscode.com', models: 'gpt-a,gpt-b' },
      { id: 3, name: 'Claude-Kiro', type: 1, status: 1, group: 'Claude-Kiro', base_url: 'https://speed.apophiscode.com', models: 'claude-1,claude-2,claude-removed' },
      { id: 4, name: '视频-Grok', type: 1, status: 1, group: '视频-Grok', base_url: 'https://speed.apophiscode.com', models: 'gv-1' },
      { id: 9, name: '小米MiMo-TTS', type: 1, status: 1, group: '语音-TTS', base_url: 'https://token-plan-cn.xiaomimimo.com', models: 'tts-1' },
    ],
    upstreamKeys: { 1: 'k1', 2: 'k2', 3: 'k3', 4: 'k4', 9: 'k9' },
  })
  const gpUrl = await listen(gateway.server)
  const upUrl = await listen(upstream.server)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pricing-sync-test-'))
  try {
    const keysFile = writeKeys(dir, gateway)
    let result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: upUrl, dir, keysFile })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(gateway.state.loginCount, 1)
    let state = readState(dir)
    assert.deepEqual(Object.keys(state.bindings).sort(), ['1', '2', '3', '4'])
    assert.equal(state.bindings['1'].upstream_group, 'codex - 优选渠道')
    assert.equal(state.bindings['2'].upstream_group, 'codex - 特惠渠道')
    assert.equal(state.bindings['3'].upstream_group, 'claude - kiro正价')
    assert.equal(state.bindings['4'].upstream_group, 'grok - 视频渠道')
    assert.equal(gateway.state.channels.find((c) => c.id === 3).models, 'claude-1,claude-2')
    assert.equal(optionObject(gateway, 'GroupRatio')['语音-TTS'], 1)
    assert.equal(state.suspended && Object.keys(state.suspended).length, 0)
    const alertsAfterFirst = JSON.parse(fs.readFileSync(path.join(dir, 'alerts.json'), 'utf8'))
    assert.equal(alertsAfterFirst.last_run.ok, true)
    const newGroupAlert = alertsAfterFirst.alerts.find(
      (alert) => alert.id === 'upstream-new-group:new - extra'
    )
    assert.ok(newGroupAlert)
    assert.equal(newGroupAlert.type, 'upstream_new_group')
    assert.equal(newGroupAlert.data.ratio, 0.2)
    assert.equal(newGroupAlert.data.target_ratio_if_1_5x, 0.3)
    const firstSeen = newGroupAlert.first_seen

    // Upstream raises a ratio, renames two groups (one for identical model sets), and raises a model base price.
    upstream.state.groupRatios = {
      'codex - 优选渠道': 0.2,
      'codex - 特惠新渠道': 0.12,
      'claude - kiro新渠道': 0.6,
      'grok - 视频渠道': 1,
      'new - extra': 0.2,
    }
    upstream.state.models = upstream.state.models.map((model) => {
      const next = { ...model }
      if (model.model_name === 'gpt-a') next.model_ratio = 1.5
      if (model.model_name === 'claude-1' || model.model_name === 'claude-2') {
        next.enable_groups = ['claude - kiro新渠道']
      }
      if (model.model_name === 'gpt-a' || model.model_name === 'gpt-b') {
        next.enable_groups = ['codex - 优选渠道', 'codex - 特惠新渠道']
      }
      return next
    })

    result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: upUrl, dir, keysFile })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(gateway.state.loginCount, 1)
    assert.doesNotMatch(result.stdout, /SUSPEND/)
    state = readState(dir)
    assert.equal(state.bindings['1'].upstream_group, 'codex - 优选渠道')
    assert.equal(state.bindings['2'].upstream_group, 'codex - 特惠新渠道')
    assert.equal(state.bindings['3'].upstream_group, 'claude - kiro新渠道')
    const ratios = optionObject(gateway, 'GroupRatio')
    assert.equal(ratios['GPT-优选'], 0.3)
    assert.equal(ratios['GPT-特惠'], 0.18)
    assert.equal(ratios['Claude-Kiro'], 0.9)
    assert.equal(gateway.state.entries.get('gpt-a').configured.ModelRatio, 1.5)
    assert.deepEqual(optionObject(gateway, 'AutoGroups'), ['GPT-优选', 'GPT-特惠', 'Claude-Kiro', '视频-Grok'])
    const alertsAfterSecond = JSON.parse(fs.readFileSync(path.join(dir, 'alerts.json'), 'utf8'))
    const stillAlert = alertsAfterSecond.alerts.find(
      (alert) => alert.id === 'upstream-new-group:new - extra'
    )
    assert.equal(stillAlert.first_seen, firstSeen)
  } finally {
    await close(gateway.server)
    await close(upstream.server)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('suspends only a dead channel group and recovers it automatically when upstream restores the key', async () => {
  const upstream = createUpstream({
    groupRatios: { 'group - a': 1, 'group - b': 2 },
    models: [
      modelEntry({ model_name: 'ma', enable_groups: ['group - a'] }),
      modelEntry({ model_name: 'mb', enable_groups: ['group - b'] }),
    ],
    keyModels: { ka: ['ma'], kb: ['mb'] },
    forbiddenKeys: ['kb'],
  })
  const gateway = createGateway({
    groupRatio: { default: 1, 'Group-A': 1.5, 'Group-B': 3 },
    usableGroups: { 'Group-A': 'desc A', 'Group-B': 'desc B' },
    autoGroups: ['Group-A', 'Group-B'],
    entries: {
      ma: { ModelRatio: 1, CompletionRatio: 2 },
      mb: { ModelRatio: 1, CompletionRatio: 2 },
    },
    channels: [
      { id: 1, name: 'A', type: 1, status: 1, group: 'Group-A', base_url: 'https://speed.apophiscode.com', models: 'ma' },
      { id: 2, name: 'B', type: 1, status: 1, group: 'Group-B', base_url: 'https://speed.apophiscode.com', models: 'mb' },
    ],
    upstreamKeys: { 1: 'ka', 2: 'kb' },
  })
  const gpUrl = await listen(gateway.server)
  const upUrl = await listen(upstream.server)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pricing-sync-test-'))
  try {
    const keysFile = writeKeys(dir, gateway)
    let result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: upUrl, dir, keysFile })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(gateway.state.channels.find((c) => c.id === 1).status, 1)
    assert.equal(gateway.state.channels.find((c) => c.id === 2).status, 2)
    assert.ok(!('Group-B' in optionObject(gateway, 'UserUsableGroups')))
    assert.deepEqual(optionObject(gateway, 'AutoGroups'), ['Group-A'])
    let state = readState(dir)
    assert.equal(state.suspended['2'].usable_description, 'desc B')
    assert.equal(state.suspended['2'].auto_index, 1)

    upstream.state.forbiddenKeys.delete('kb')
    upstream.state.groupRatios['group - b'] = 2.4
    // Simulate an expired access token: the script must refresh the cached session instead of logging in again.
    const authFile = path.join(dir, 'pricing-sync-auth.json')
    const cachedAuth = JSON.parse(fs.readFileSync(authFile, 'utf8'))
    cachedAuth.access_expires_at = 0
    fs.writeFileSync(authFile, JSON.stringify(cachedAuth))
    result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: upUrl, dir, keysFile })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(gateway.state.loginCount, 1)
    assert.equal(gateway.state.refreshCount, 1)
    assert.match(result.stdout, /RECOVER channel#2/)
    assert.equal(gateway.state.channels.find((c) => c.id === 2).status, 1)
    assert.equal(optionObject(gateway, 'UserUsableGroups')['Group-B'], 'desc B')
    assert.deepEqual(optionObject(gateway, 'AutoGroups'), ['Group-A', 'Group-B'])
    assert.equal(optionObject(gateway, 'GroupRatio')['Group-B'], 3.6)
    state = readState(dir)
    assert.equal(Object.keys(state.suspended).length, 0)
  } finally {
    await close(gateway.server)
    await close(upstream.server)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('refuses all changes when more than half of the upstream channels would be suspended', async () => {
  const upstream = createUpstream({
    groupRatios: { 'g1': 1, 'g2': 1, 'g3': 1 },
    models: [
      modelEntry({ model_name: 'm1', enable_groups: ['g1'] }),
      modelEntry({ model_name: 'm2', enable_groups: ['g2'] }),
      modelEntry({ model_name: 'm3', enable_groups: ['g3'] }),
    ],
    keyModels: { k1: ['m1'], k2: ['m2'], k3: ['m3'] },
    forbiddenKeys: ['k2', 'k3'],
  })
  const gateway = createGateway({
    groupRatio: { default: 1, G1: 1.5, G2: 1.5, G3: 1.5 },
    usableGroups: { G1: '1', G2: '2', G3: '3' },
    autoGroups: ['G1', 'G2', 'G3'],
    entries: {
      m1: { ModelRatio: 1, CompletionRatio: 2 },
      m2: { ModelRatio: 1, CompletionRatio: 2 },
      m3: { ModelRatio: 1, CompletionRatio: 2 },
    },
    channels: [
      { id: 1, name: '1', type: 1, status: 1, group: 'G1', base_url: 'https://speed.apophiscode.com', models: 'm1' },
      { id: 2, name: '2', type: 1, status: 1, group: 'G2', base_url: 'https://speed.apophiscode.com', models: 'm2' },
      { id: 3, name: '3', type: 1, status: 1, group: 'G3', base_url: 'https://speed.apophiscode.com', models: 'm3' },
    ],
    upstreamKeys: { 1: 'k1', 2: 'k2', 3: 'k3' },
  })
  const gpUrl = await listen(gateway.server)
  const upUrl = await listen(upstream.server)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pricing-sync-test-'))
  try {
    const keysFile = writeKeys(dir, gateway)
    const result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: upUrl, dir, keysFile })
    assert.notEqual(result.code, 0)
    assert.match(result.stderr, /refusing to apply/)
    assert.ok(gateway.state.channels.every((c) => c.status === 1))
    assert.deepEqual(Object.keys(optionObject(gateway, 'UserUsableGroups')).sort(), ['G1', 'G2', 'G3'])
    assert.equal(readState(dir), null)
    const failureAlerts = JSON.parse(fs.readFileSync(path.join(dir, 'alerts.json'), 'utf8'))
    assert.equal(failureAlerts.last_run.ok, false)
    assert.match(failureAlerts.last_run.error, /refusing to apply/)
  } finally {
    await close(gateway.server)
    await close(upstream.server)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('suspends an ambiguous rename and recovers once upstream resolves to one candidate', async () => {
  const models = [
    modelEntry({ model_name: 'mx', enable_groups: ['old - group'] }),
  ]
  const upstream = createUpstream({
    groupRatios: { 'old - group': 1 },
    models,
    keyModels: { k1: ['mx'] },
  })
  const gateway = createGateway({
    groupRatio: { default: 1, GX: 1.5 },
    usableGroups: { GX: 'desc x' },
    autoGroups: ['GX'],
    entries: { mx: { ModelRatio: 1, CompletionRatio: 2 } },
    channels: [
      { id: 1, name: 'X', type: 1, status: 1, group: 'GX', base_url: 'https://speed.apophiscode.com', models: 'mx' },
    ],
    upstreamKeys: { 1: 'k1' },
  })
  const gpUrl = await listen(gateway.server)
  const upUrl = await listen(upstream.server)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pricing-sync-test-'))
  try {
    const keysFile = writeKeys(dir, gateway)
    // Bootstrap: unique model set binds to the old group.
    let result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: upUrl, dir, keysFile })
    assert.equal(result.code, 0, result.stderr)
    // Upstream replaces the group with two identical-model candidates and no ratio match.
    upstream.state.groupRatios = { 'new - a': 0.2, 'new - b': 0.3 }
    upstream.state.models = [
      modelEntry({ model_name: 'mx', enable_groups: ['new - a', 'new - b'] }),
    ]
    result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: upUrl, dir, keysFile })
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /SUSPEND channel#1/)
    assert.equal(gateway.state.channels.find((c) => c.id === 1).status, 2)
    assert.ok(!('GX' in optionObject(gateway, 'UserUsableGroups')))
    // Upstream settles on a single candidate -> automatic recovery.
    upstream.state.groupRatios = { 'new - b': 0.3 }
    upstream.state.models = [
      modelEntry({ model_name: 'mx', enable_groups: ['new - b'] }),
    ]
    result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: upUrl, dir, keysFile })
    assert.equal(result.code, 0, `${result.stderr}\nSTDOUT: ${result.stdout}`)
    assert.match(result.stdout, /RECOVER channel#1/)
    assert.equal(gateway.state.channels.find((c) => c.id === 1).status, 1)
    assert.equal(optionObject(gateway, 'GroupRatio').GX, 0.45)
  } finally {
    await close(gateway.server)
    await close(upstream.server)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('fails over to a healthy upstream line and switches channel base_url, then fails back', async () => {
  const backup = createUpstream({
    groupRatios: { g1: 1 },
    models: [modelEntry({ model_name: 'm1', enable_groups: ['g1'] })],
    keyModels: { k1: ['m1'] },
  })
  const backupUrl = await listen(backup.server)
  const gateway = createGateway({
    groupRatio: { default: 1, G1: 1.5 },
    usableGroups: { G1: 'desc' },
    autoGroups: ['G1'],
    entries: { m1: { ModelRatio: 1, CompletionRatio: 2 } },
    channels: [
      { id: 1, name: 'A', type: 1, status: 1, group: 'G1', base_url: 'http://127.0.0.1:1', models: 'm1' },
    ],
    upstreamKeys: { 1: 'k1' },
  })
  const gpUrl = await listen(gateway.server)
  const primary = createUpstream({
    groupRatios: { g1: 1 },
    models: [modelEntry({ model_name: 'm1', enable_groups: ['g1'] })],
    keyModels: { k1: ['m1'] },
  })
  const primaryUrl = await listen(primary.server)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pricing-sync-test-'))
  try {
    const keysFile = writeKeys(dir, gateway)
    const deadLines = [
      { name: 'primary', url: 'http://127.0.0.1:1' },
      { name: 'backup', url: backupUrl },
    ]
    let result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: null, dir, keysFile, lines: deadLines })
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /LINE-FAILOVER/)
    assert.equal(gateway.state.channels.find((c) => c.id === 1).base_url, backupUrl)
    let alerts = JSON.parse(fs.readFileSync(path.join(dir, 'alerts.json'), 'utf8'))
    assert.ok(alerts.alerts.some((a) => a.type === 'upstream_line_failover'))
    assert.equal(alerts.last_run.upstream_line, 'backup')

    const healthyLines = [
      { name: 'primary', url: primaryUrl },
      { name: 'backup', url: backupUrl },
    ]
    result = await runSync({ gatewayUrl: gpUrl, upstreamUrl: null, dir, keysFile, lines: healthyLines })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(gateway.state.channels.find((c) => c.id === 1).base_url, primaryUrl)
    alerts = JSON.parse(fs.readFileSync(path.join(dir, 'alerts.json'), 'utf8'))
    assert.ok(!alerts.alerts.some((a) => a.type === 'upstream_line_failover'))
    assert.equal(alerts.last_run.upstream_line, 'primary')
  } finally {
    await close(gateway.server)
    await close(backup.server)
    await close(primary.server)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
