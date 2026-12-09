import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3456
const WILDCARD_HOSTS = new Set(['', '0.0.0.0', '::', '::0', '[::]'])

export type ProxyConnection = {
  baseUrl: string
  apiKey: string | null
  configPath: string
}

export type ProxySettings = {
  proxyUrl?: string | null
  apiKey?: string | null
}

export type ConfigDeps = {
  env?: Record<string, string | undefined>
  existsSync?: (path: string) => boolean
  readFile?: (path: string, encoding: 'utf-8') => Promise<string>
  homedir?: () => string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeHost(rawHost: unknown): string {
  const host = nonEmptyString(rawHost)
  if (host === null || WILDCARD_HOSTS.has(host)) return DEFAULT_HOST
  if (host.includes(':') && !host.startsWith('[')) return `[${host}]`
  return host
}

function normalizePort(rawPort: unknown): number {
  const num = typeof rawPort === 'string' && rawPort.trim() !== '' ? Number(rawPort) : rawPort
  return typeof num === 'number' && Number.isInteger(num) && num >= 1 && num <= 65535
    ? num
    : DEFAULT_PORT
}

export function resolveConfigPath(deps: ConfigDeps = {}): string {
  const env = deps.env ?? process.env
  const fromEnv = nonEmptyString(env.TEAMROUTER_CONFIG) ?? nonEmptyString(env.TEAMCLAUDE_CONFIG)
  if (fromEnv !== null) return fromEnv

  const home = deps.homedir ?? homedir
  const checkExists = deps.existsSync ?? existsSync
  const configDir = nonEmptyString(env.XDG_CONFIG_HOME) ?? join(home(), '.config')

  const renamed = join(configDir, 'teamrouter.json')
  if (checkExists(renamed)) return renamed
  return join(configDir, 'teamclaude.json')
}

export async function loadProxyConnection(
  settings: ProxySettings = {},
  deps: ConfigDeps = {}
): Promise<ProxyConnection> {
  const configPath = resolveConfigPath(deps)
  const read = deps.readFile ?? ((p: string, enc: 'utf-8') => readFile(p, enc))

  let baseUrl = `http://${DEFAULT_HOST}:${DEFAULT_PORT}`
  let apiKey: string | null = null

  try {
    const raw = await read(configPath, 'utf-8')
    const parsed = asRecord(JSON.parse(raw))
    const proxy = asRecord(parsed?.proxy)
    const host = normalizeHost(proxy?.host)
    const port = normalizePort(proxy?.port)
    baseUrl = `http://${host}:${port}`
    apiKey = nonEmptyString(proxy?.apiKey)
  } catch {
    // Missing or unreadable local config falls back to TeamClaude's defaults.
  }

  const urlOverride = nonEmptyString(settings.proxyUrl)
  if (urlOverride !== null) {
    baseUrl = urlOverride.replace(/\/+$/, '')
  }

  const keyOverride = nonEmptyString(settings.apiKey)
  if (keyOverride !== null) {
    apiKey = keyOverride
  }

  return { baseUrl, apiKey, configPath }
}
