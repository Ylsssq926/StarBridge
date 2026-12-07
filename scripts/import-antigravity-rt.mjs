// Import Antigravity refresh tokens into AIClient2API's provider pool.
//
// Input accepts line-delimited tokens, JSON arrays, or exported objects with
// refresh_token/refreshToken fields. The script never prints a token: it writes
// one 0600 credential file per token and registers it in provider_pools.json.
//
// Usage:
//   node scripts/import-antigravity-rt.mjs --file rt.txt --config-dir ./data/aiclient2api/configs
//   node scripts/import-antigravity-rt.mjs --file rt.json --config-dir ... --dry-run
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { createHash } from 'node:crypto'

const DEFAULT_CONFIG_DIR = path.join('data', 'aiclient2api', 'configs')
const PROVIDER = 'gemini-antigravity'
const CREDENTIAL_KEY = 'ANTIGRAVITY_OAUTH_CREDS_FILE_PATH'

function usage() {
  console.log(`Usage: node scripts/import-antigravity-rt.mjs --file <tokens> [options]

Options:
  --file <path>         Refresh token file (required)
  --config-dir <path>   AIClient2API configs directory (default: ${DEFAULT_CONFIG_DIR})
  --pools-file <path>   Provider pool file (default: <config-dir>/provider_pools.json)
  --dry-run             Parse and report without writing
  --help                Show this help
`)
}

function parseArgs(argv) {
  const args = {
    file: '',
    configDir: DEFAULT_CONFIG_DIR,
    poolsFile: '',
    dryRun: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') args.help = true
    else if (arg === '--dry-run') args.dryRun = true
    else if (arg === '--file') args.file = argv[++i] || ''
    else if (arg === '--config-dir') args.configDir = argv[++i] || ''
    else if (arg === '--pools-file') args.poolsFile = argv[++i] || ''
    else throw new Error(`unknown argument: ${arg}`)
  }
  if (!args.poolsFile) args.poolsFile = path.join(args.configDir, 'provider_pools.json')
  return args
}

function normalizeToken(value) {
  if (typeof value !== 'string') return ''
  let token = value.trim()
  if (token.startsWith('"') && token.endsWith('"')) token = token.slice(1, -1)
  if (token.startsWith("'") && token.endsWith("'")) token = token.slice(1, -1)
  if (token.startsWith('refresh_token=')) token = token.slice('refresh_token='.length)
  return token.trim()
}

function collectTokens(value, out = []) {
  if (typeof value === 'string') {
    const token = normalizeToken(value)
    if (token) out.push(token)
    return out
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTokens(item, out)
    return out
  }
  if (!value || typeof value !== 'object') return out

  let found = false
  for (const key of ['refresh_token', 'refreshToken', 'refresh', 'rt']) {
    const token = normalizeToken(value[key])
    if (token) {
      out.push(token)
      found = true
    }
  }
  if (found) return out

  for (const key of ['accounts', 'tokens', 'credentials', 'items', 'data']) {
    if (value[key] !== undefined) collectTokens(value[key], out)
  }
  return out
}

async function parseInput(file) {
  const text = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')
  const trimmed = text.trim()
  if (!trimmed) return []

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      return collectTokens(JSON.parse(trimmed))
    } catch {
      // NDJSON fallback below.
    }
    const fromLines = []
    for (const line of text.split(/\r?\n/)) {
      const value = line.trim()
      if (!value) continue
      try {
        collectTokens(JSON.parse(value), fromLines)
      } catch {
        const token = normalizeToken(value)
        if (token) fromLines.push(token)
      }
    }
    return fromLines
  }

  return text.split(/\r?\n/)
    .map(normalizeToken)
    .filter((line) => line && !line.startsWith('#'))
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

function uuidFromHash(hash) {
  const chars = hash.slice(0, 32).split('')
  chars[12] = '5'
  chars[16] = ((parseInt(chars[16], 16) & 0x3) | 0x8).toString(16)
  const s = chars.join('')
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`
}

function credentialFileFor(hash) {
  return `rt-${hash.slice(0, 16)}_oauth_creds.json`
}

function poolPathToHost(configDir, poolPath) {
  if (!poolPath) return ''
  if (path.isAbsolute(poolPath)) return poolPath
  const normalized = poolPath.replaceAll('\\', '/')
  const relative = normalized.startsWith('configs/') ? normalized.slice('configs/'.length) : normalized
  return path.join(configDir, relative)
}

async function readExistingTokens(pools, configDir) {
  const hashes = new Set()
  for (const entry of Array.isArray(pools[PROVIDER]) ? pools[PROVIDER] : []) {
    const hostPath = poolPathToHost(configDir, entry?.[CREDENTIAL_KEY])
    if (!hostPath) continue
    try {
      const credential = JSON.parse(await fs.readFile(hostPath, 'utf8'))
      const token = normalizeToken(credential.refresh_token)
      if (token) hashes.add(hashToken(token))
    } catch {
      // A missing or unreadable credential is left for the sidecar health check.
    }
  }
  return hashes
}

async function readPools(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw new Error(`cannot read ${file}: ${error.message}`)
  }
}

function providerListFromConfig(config) {
  const raw = config.MODEL_PROVIDER
  const configured = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',')
      : Array.isArray(config.DEFAULT_MODEL_PROVIDERS)
        ? config.DEFAULT_MODEL_PROVIDERS
        : ['gemini-cli-oauth']
  return [...new Set(configured.map((entry) => String(entry).trim()).filter(Boolean))]
}

async function ensureProviderEnabled(configDir, dryRun) {
  const configPath = path.join(configDir, 'config.json')
  let config = {}
  try {
    config = JSON.parse(await fs.readFile(configPath, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`cannot read ${configPath}: ${error.message}`)
  }
  const providers = providerListFromConfig(config)
  if (providers.includes(PROVIDER)) return false
  providers.push(PROVIDER)
  config.MODEL_PROVIDER = providers.join(',')
  config.DEFAULT_MODEL_PROVIDERS = providers
  if (dryRun) return true

  try {
    const existing = await fs.readFile(configPath, 'utf8')
    const backup = `${configPath}.bak-${Date.now()}`
    await fs.writeFile(backup, existing, { mode: 0o600 })
    await fs.chmod(backup, 0o600).catch(() => {})
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  await writeAtomic(configPath, `${JSON.stringify(config, null, 2)}\n`)
  return true
}

function newProviderEntry(hash) {
  const fileName = credentialFileFor(hash)
  return {
    customName: `antigravity-${hash.slice(0, 8)}`,
    [CREDENTIAL_KEY]: `configs/antigravity/${fileName}`,
    PROJECT_ID: '',
    uuid: uuidFromHash(hash),
    checkModelName: null,
    checkHealth: false,
    notSupportedModels: [],
    isHealthy: true,
    isDisabled: false,
    lastUsed: null,
    usageCount: 0,
    errorCount: 0,
    lastErrorTime: null,
  }
}

async function writeAtomic(file, content, mode = 0o600) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}`
  await fs.writeFile(temp, content, { mode })
  await fs.chmod(temp, mode).catch(() => {})
  await fs.rename(temp, file)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    usage()
    return 0
  }
  if (!args.file) {
    usage()
    throw new Error('--file is required')
  }

  const stat = await fs.stat(args.file)
  if (process.platform !== 'win32' && stat.mode & 0o077) {
    console.warn('WARNING: the input token file is readable by group/others; chmod 600 it.')
  }

  const rawTokens = await parseInput(args.file)
  if (rawTokens.length === 0) throw new Error('no refresh tokens found in the input file')

  const unique = new Map()
  for (const token of rawTokens) {
    const hash = hashToken(token)
    if (!unique.has(hash)) unique.set(hash, token)
  }

  const pools = await readPools(args.poolsFile)
  if (!Array.isArray(pools[PROVIDER])) pools[PROVIDER] = []
  const existing = await readExistingTokens(pools, args.configDir)
  const existingPaths = new Set(
    pools[PROVIDER].map((entry) => entry?.[CREDENTIAL_KEY]).filter(Boolean),
  )

  const pending = [...unique.entries()].filter(([hash]) => {
    const fileName = credentialFileFor(hash)
    return !existing.has(hash) && !existingPaths.has(`configs/antigravity/${fileName}`)
  })

  console.log(`input lines/tokens: ${rawTokens.length}`)
  console.log(`unique refresh tokens: ${unique.size}`)
  console.log(`already imported: ${unique.size - pending.length}`)
  console.log(`new tokens: ${pending.length}`)

  const routingChanged = await ensureProviderEnabled(args.configDir, args.dryRun)
  console.log(`provider routing: ${routingChanged ? (args.dryRun ? 'would enable ' : 'enabled ') : 'already enabled '}${PROVIDER}`)

  if (args.dryRun || pending.length === 0) {
    if (args.dryRun) console.log('dry-run: no files written')
    return 0
  }

  const credentialDir = path.join(args.configDir, 'antigravity')
  await fs.mkdir(credentialDir, { recursive: true })
  for (const [hash, token] of pending) {
    const fileName = credentialFileFor(hash)
    const filePath = path.join(credentialDir, fileName)
    await writeAtomic(filePath, `${JSON.stringify({ refresh_token: token }, null, 2)}\n`)
    pools[PROVIDER].push(newProviderEntry(hash))
  }

  try {
    const existingPools = await fs.readFile(args.poolsFile, 'utf8')
    const backup = `${args.poolsFile}.bak-${Date.now()}`
    await fs.writeFile(backup, existingPools, { mode: 0o600 })
    await fs.chmod(backup, 0o600).catch(() => {})
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  await writeAtomic(args.poolsFile, `${JSON.stringify(pools, null, 2)}\n`)
  console.log(`imported ${pending.length} credential(s); restart AIClient2API to load the pool.`)
  return 0
}

main()
  .then((code) => { process.exitCode = code })
  .catch((error) => {
    console.error(`ERROR: ${error.message}`)
    process.exitCode = 1
  })
