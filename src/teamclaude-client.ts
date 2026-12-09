import type { ProxyConnection } from './config.ts'
import type {
  AccountSummary,
  ActionAnswer,
  SetCordonedInput,
  SetDisabledInput,
  StatusAnswer,
  StatusErrorKind,
  StatusSnapshot,
  UsageWindow
} from './protocol.ts'

const DEFAULT_THRESHOLD_FRACTION = 0.98
const REQUEST_TIMEOUT_MS = 5_000
const ACTION_TIMEOUT_MS = 10_000

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type TeamClaudeClient = {
  fetchStatus(conn: ProxyConnection, now: number, alertOverridePct: number | null): Promise<StatusAnswer>
  setDisabled(conn: ProxyConnection, input: SetDisabledInput): Promise<ActionAnswer>
  setCordoned(conn: ProxyConnection, input: SetCordonedInput): Promise<ActionAnswer>
  probe(conn: ProxyConnection): Promise<ActionAnswer>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asEpochMs(value: unknown): number | null {
  const num = asFiniteNumber(value)
  if (num !== null) return num
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? null : parsed
  }
  return null
}

function clampThresholdPct(fraction: number): number {
  return Math.max(1, Math.min(100, Math.round(fraction * 100)))
}

function resolveThresholdFraction(
  accountRaw: unknown,
  fleetTable: unknown,
  fleetScalar: unknown,
  bucketKey: string
): number {
  const fleetDefault = asFiniteNumber(fleetScalar) ?? DEFAULT_THRESHOLD_FRACTION
  const fleetObj = asRecord(fleetTable) ?? asRecord(fleetScalar)
  const fleetForBucket =
    asFiniteNumber(fleetObj?.[bucketKey]) ??
    asFiniteNumber(fleetObj?.default) ??
    fleetDefault

  if (typeof accountRaw === 'number' && Number.isFinite(accountRaw) && accountRaw > 0 && accountRaw <= 1) {
    return accountRaw
  }

  const acctObj = asRecord(accountRaw)
  if (acctObj !== null) {
    const specific = asFiniteNumber(acctObj[bucketKey])
    if (specific !== null && specific > 0 && specific <= 1) return specific
    const fallback = asFiniteNumber(acctObj.default)
    if (fallback !== null && fallback > 0 && fallback <= 1) return fallback
  }

  return fleetForBucket > 0 && fleetForBucket <= 1 ? fleetForBucket : DEFAULT_THRESHOLD_FRACTION
}

function formatScopeTitle(name: string): string {
  const clean = name.trim()
  if (!clean) return 'Scoped'
  return clean[0].toUpperCase() + clean.slice(1)
}

function extractForecastAt(
  forecast: Record<string, unknown> | null,
  keys: readonly string[],
  now: number
): number | null {
  if (forecast === null) return null
  for (const key of keys) {
    const entry = asRecord(forecast[key])
    if (entry === null) continue
    const at = asEpochMs(entry.reachesThresholdAt)
    if (at !== null && at > now) return at
  }
  return null
}

function extractErrorMessage(errorReason: unknown): string | null {
  const str = asString(errorReason)
  if (str !== null) return str
  const obj = asRecord(errorReason)
  if (obj === null) return null
  return asString(obj.message) ?? asString(obj.detail) ?? asString(obj.reason) ?? asString(obj.code)
}

function normalizeQuotaPct(utilization: number | null, resetAt: number | null, now: number): { pct: number | null; resetAt: number | null } {
  if (utilization === null && resetAt !== null && resetAt <= now) {
    return { pct: null, resetAt: null }
  }
  return {
    pct: utilization === null ? null : Math.round(utilization * 1000) / 10,
    resetAt
  }
}

function extractWindows(
  rawAccount: Record<string, unknown>,
  fleetTable: unknown,
  fleetScalar: unknown,
  now: number
): UsageWindow[] {
  const quota = asRecord(rawAccount.quota) ?? {}
  const backend = asRecord(quota.backend)
  const backendWindows = asRecord(backend?.windows)
  const forecast = asRecord(quota.forecast)
  const accountThreshold = rawAccount.switchThreshold

  const thresholdFor = (bucketKey: string): number =>
    clampThresholdPct(resolveThresholdFraction(accountThreshold, fleetTable, fleetScalar, bucketKey))

  const windows: UsageWindow[] = []

  const backendFiveHour = asRecord(backendWindows?.fiveHour)
  const fiveHourUtil = asFiniteNumber(quota.unified5h) ?? asFiniteNumber(backendFiveHour?.utilization)
  const fiveHourReset = asEpochMs(quota.unified5hReset) ?? asEpochMs(backendFiveHour?.resetAt)
  const hasFiveHour = fiveHourUtil !== null || fiveHourReset !== null || quota.sessionWindowStated !== false

  const backendWeekly = asRecord(backendWindows?.weekly)
  const sevenDayUtil = asFiniteNumber(quota.unified7d) ?? asFiniteNumber(backendWeekly?.utilization)
  const sevenDayReset = asEpochMs(quota.unified7dReset) ?? asEpochMs(backendWeekly?.resetAt)
  const hasSevenDay = sevenDayUtil !== null || sevenDayReset !== null || quota.weeklyWindowStated !== false

  if (hasFiveHour && (rawAccount.type === 'oauth' || fiveHourUtil !== null)) {
    const norm = normalizeQuotaPct(fiveHourUtil, fiveHourReset, now)
    windows.push({
      id: 'fiveHour',
      kind: 'session',
      short: '5h',
      title: 'Session, 5 hours',
      pct: norm.pct,
      resetAt: norm.resetAt,
      thresholdPct: thresholdFor('unified5h'),
      reachesThresholdAt: extractForecastAt(forecast, ['unified5h'], now)
    })
  }

  if (hasSevenDay && (rawAccount.type === 'oauth' || sevenDayUtil !== null)) {
    const norm = normalizeQuotaPct(sevenDayUtil, sevenDayReset, now)
    windows.push({
      id: 'sevenDay',
      kind: 'week',
      short: 'Week',
      title: 'Week, all models',
      pct: norm.pct,
      resetAt: norm.resetAt,
      thresholdPct: thresholdFor('unified7d'),
      reachesThresholdAt: extractForecastAt(forecast, ['unified7d'], now)
    })
  }

  const seenScoped = new Set<string>()
  const sonnetUtil = asFiniteNumber(quota.unified7dSonnet)
  const sonnetReset = asEpochMs(quota.unified7dSonnetReset)
  if (sonnetUtil !== null) {
    seenScoped.add('sonnet')
    const norm = normalizeQuotaPct(sonnetUtil, sonnetReset, now)
    windows.push({
      id: 'sevenDaySonnet',
      kind: 'scoped',
      short: 'Sonnet',
      title: 'Week, Sonnet',
      pct: norm.pct,
      resetAt: norm.resetAt,
      thresholdPct: thresholdFor('unified7dSonnet'),
      reachesThresholdAt: extractForecastAt(forecast, ['unified7dSonnet', 'scoped:sonnet'], now)
    })
  }

  const fableUtil = asFiniteNumber(quota.unified7dFable)
  const fableReset = asEpochMs(quota.unified7dFableReset)
  if (fableUtil !== null) {
    seenScoped.add('fable')
    const norm = normalizeQuotaPct(fableUtil, fableReset, now)
    windows.push({
      id: 'sevenDayFable',
      kind: 'scoped',
      short: 'Fable',
      title: 'Week, Fable',
      pct: norm.pct,
      resetAt: norm.resetAt,
      thresholdPct: thresholdFor('unified7dFable'),
      reachesThresholdAt: extractForecastAt(forecast, ['unified7dFable', 'scoped:fable'], now)
    })
  }

  const scopedWeekly = asRecord(quota.scopedWeekly)
  if (scopedWeekly !== null) {
    for (const [rawKey, rawVal] of Object.entries(scopedWeekly)) {
      const lower = rawKey.trim().toLowerCase()
      if (!lower || seenScoped.has(lower)) continue
      const entry = asRecord(rawVal)
      const util = asFiniteNumber(entry?.utilization)
      if (util === null) continue
      seenScoped.add(lower)
      const label = formatScopeTitle(lower)
      const norm = normalizeQuotaPct(util, asEpochMs(entry?.resetAt), now)
      windows.push({
        id: `scoped:${lower}`,
        kind: 'scoped',
        short: label,
        title: `Week, ${label}`,
        pct: norm.pct,
        resetAt: norm.resetAt,
        thresholdPct: thresholdFor('unified7d'),
        reachesThresholdAt: extractForecastAt(forecast, [`scoped:${lower}`], now)
      })
    }
  }

  const backendMonthly = asRecord(backendWindows?.monthly)
  const monthlyUtil = asFiniteNumber(backendMonthly?.utilization)
  if (monthlyUtil !== null) {
    const norm = normalizeQuotaPct(monthlyUtil, asEpochMs(backendMonthly?.resetAt), now)
    windows.push({
      id: 'monthly',
      kind: 'week',
      short: 'Month',
      title: 'Monthly quota',
      pct: norm.pct,
      resetAt: norm.resetAt,
      thresholdPct: thresholdFor('unified7d'),
      reachesThresholdAt: null
    })
  }

  if (windows.length === 0) {
    const credit = asRecord(rawAccount.credit)
    const creditFrac = asFiniteNumber(credit?.usedFraction)
    if (creditFrac !== null) {
      windows.push({
        id: 'credit',
        kind: 'api',
        short: 'Credit',
        title: 'Prepaid credit',
        pct: Math.round(creditFrac * 1000) / 10,
        resetAt: asEpochMs(credit?.cycleEnd),
        thresholdPct: 90,
        reachesThresholdAt: null
      })
    }

    const tokLimit = asFiniteNumber(quota.tokensLimit)
    const tokRem = asFiniteNumber(quota.tokensRemaining)
    if (tokLimit !== null && tokLimit > 0 && tokRem !== null) {
      const pct = Math.max(0, (1 - tokRem / tokLimit) * 100)
      windows.push({
        id: 'tokens',
        kind: 'api',
        short: 'Tokens',
        title: 'API token limit',
        pct: Math.round(pct * 10) / 10,
        resetAt: asEpochMs(quota.resetsAt),
        thresholdPct: 90,
        reachesThresholdAt: null
      })
    }

    const reqLimit = asFiniteNumber(quota.requestsLimit)
    const reqRem = asFiniteNumber(quota.requestsRemaining)
    if (reqLimit !== null && reqLimit > 0 && reqRem !== null) {
      const pct = Math.max(0, (1 - reqRem / reqLimit) * 100)
      windows.push({
        id: 'requests',
        kind: 'api',
        short: 'Requests',
        title: 'API request limit',
        pct: Math.round(pct * 10) / 10,
        resetAt: asEpochMs(quota.resetsAt),
        thresholdPct: 90,
        reachesThresholdAt: null
      })
    }
  }

  return windows
}

export function parseStatusPayload(raw: unknown, proxyUrl: string, fetchedAt: number): StatusSnapshot {
  const root = asRecord(raw)
  if (root === null || !Array.isArray(root.accounts)) {
    throw new Error('Unexpected status response from TeamClaude proxy')
  }

  const currentAccount = asString(root.currentAccount)
  const rawCurrentAccounts = asRecord(root.currentAccounts) ?? {}
  const currentAccounts: Record<string, string | null> = {}
  for (const [k, v] of Object.entries(rawCurrentAccounts)) {
    currentAccounts[k] = asString(v)
  }
  const rawCurrentIndexes = asRecord(root.currentIndexes) ?? {}
  const currentIndexes: Record<string, number | null> = {}
  for (const [k, v] of Object.entries(rawCurrentIndexes)) {
    currentIndexes[k] = asFiniteNumber(v)
  }

  const fleetScalar = root.switchThreshold
  const fleetTable = root.switchThresholds
  const fleetThresholdPct = clampThresholdPct(
    resolveThresholdFraction(null, fleetTable, fleetScalar, 'unified5h')
  )

  const sessionsObj = asRecord(root.sessions)
  const drainObj = asRecord(root.drain)
  const fleetForecastObj = asRecord(root.fleetForecast)

  const parsedEntries: { order: number | null; summary: AccountSummary }[] = []

  root.accounts.forEach((item, originalIndex) => {
    const acc = asRecord(item)
    if (acc === null) return

    const name = asString(acc.name) ?? `account-${originalIndex + 1}`
    const provider = asString(acc.provider) ?? 'anthropic'
    const type = asString(acc.type) ?? 'oauth'

    const providerIndex = currentIndexes[provider]
    const providerName = currentAccounts[provider]
    const isCurrent =
      providerIndex !== undefined && providerIndex !== null
        ? providerIndex === originalIndex
        : providerName !== undefined && providerName !== null
          ? providerName === name
          : currentAccount === name

    const switchThresholdPct = clampThresholdPct(
      resolveThresholdFraction(acc.switchThreshold, fleetTable, fleetScalar, 'unified5h')
    )

    const summary: AccountSummary = {
      index: originalIndex,
      name,
      type,
      provider,
      orgName: asString(acc.orgName),
      priority: asFiniteNumber(acc.priority) ?? 0,
      isCurrent,
      status: asString(acc.status) ?? 'unknown',
      disabled: acc.disabled === true,
      cordoned: acc.cordoned === true,
      cordonRemaining: asFiniteNumber(acc.cordonRemaining),
      onExtraUsage: acc.onExtraUsage === true,
      afterResets: acc.afterResets === true,
      localAI: acc.localAI === true,
      unavailable: asString(acc.unavailable),
      errorMessage: extractErrorMessage(acc.errorReason),
      sessions: asFiniteNumber(acc.sessions) ?? 0,
      recentRequests: asFiniteNumber(acc.recentRequests) ?? 0,
      rateLimitedUntil: asEpochMs(acc.rateLimitedUntil),
      pausedUntil: asEpochMs(acc.pausedUntil),
      billingRejectedUntil: asEpochMs(acc.billingRejectedUntil),
      credentialRejectedUntil: asEpochMs(acc.credentialRejectedUntil),
      switchThresholdPct,
      windows: extractWindows(acc, fleetTable, fleetScalar, fetchedAt)
    }

    parsedEntries.push({ order: asFiniteNumber(acc.displayOrder), summary })
  })

  parsedEntries.sort((a, b) => {
    if (a.order !== null && b.order !== null && a.order !== b.order) return a.order - b.order
    if (a.order !== null && b.order === null) return -1
    if (a.order === null && b.order !== null) return 1
    return a.summary.index - b.summary.index
  })

  const accounts = parsedEntries.map((e) => e.summary)

  let enabledCount = 0
  let readyCount = 0
  let errorCount = 0
  for (const a of accounts) {
    if (!a.disabled) enabledCount++
    const hasError = a.status === 'error' || a.credentialRejectedUntil !== null
    if (hasError) errorCount++
    if (!a.disabled && !a.cordoned && a.unavailable === null && !hasError) readyCount++
  }

  return {
    proxyUrl,
    fetchedAt,
    currentAccount,
    currentAccounts,
    defaultTarget: asString(root.defaultTarget),
    switchThresholdPct: fleetThresholdPct,
    distributionMode: asString(sessionsObj?.mode),
    draining: drainObj?.draining === true,
    activeSessions: asFiniteNumber(sessionsObj?.active) ?? asFiniteNumber(sessionsObj?.total) ?? 0,
    readyCount,
    enabledCount,
    errorCount,
    fleetOutageAt: asEpochMs(fleetForecastObj?.allOutAt),
    fleetRecoveryAt: asEpochMs(fleetForecastObj?.firstBackAt),
    accounts
  }
}

function buildHeaders(apiKey: string | null, hasBody: boolean): Record<string, string> {
  const headers: Record<string, string> = {}
  if (apiKey !== null) headers['x-api-key'] = apiKey
  if (hasBody) headers['Content-Type'] = 'application/json'
  return headers
}

function classifyFetchError(error: unknown, timedOut: boolean, proxyUrl: string): { kind: StatusErrorKind; error: string } {
  if (timedOut || (error instanceof Error && error.name === 'TimeoutError')) {
    return { kind: 'timeout', error: `TeamClaude proxy at ${proxyUrl} timed out` }
  }
  const msg = error instanceof Error ? error.message : String(error)
  const cause = error instanceof Error ? (error as Error & { cause?: { code?: string } }).cause : undefined
  const code = cause?.code ?? ''
  if (
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ENOTFOUND' ||
    /ECONNREFUSED|fetch failed|Unable to connect|ConnectionRefused/i.test(msg)
  ) {
    return { kind: 'offline', error: `Cannot connect to TeamClaude proxy at ${proxyUrl}` }
  }
  return { kind: 'error', error: msg }
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    const text = await response.text()
    const parsed = asRecord(JSON.parse(text))
    const errObj = asRecord(parsed?.error)
    return (
      asString(parsed?.error) ??
      asString(errObj?.message) ??
      asString(parsed?.message) ??
      `HTTP ${response.status} ${response.statusText}`.trim()
    )
  } catch {
    return `HTTP ${response.status} ${response.statusText}`.trim()
  }
}

async function runWithTimeout<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<{ result?: T; error?: unknown; timedOut: boolean }> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    return { result: await fn(controller.signal), timedOut: false }
  } catch (error) {
    return { error, timedOut }
  } finally {
    clearTimeout(timer)
  }
}

export function createTeamClaudeClient(fetchFn: FetchLike = fetch): TeamClaudeClient {
  async function postControl(
    conn: ProxyConnection,
    path: string,
    payload: Record<string, unknown>,
    formatSuccess: (data: Record<string, unknown> | null) => string | null
  ): Promise<ActionAnswer> {
    const url = `${conn.baseUrl}${path}`
    const outcome = await runWithTimeout(ACTION_TIMEOUT_MS, (signal) =>
      fetchFn(url, {
        method: 'POST',
        headers: buildHeaders(conn.apiKey, true),
        body: JSON.stringify(payload),
        signal
      })
    )
    if (outcome.error !== undefined) {
      const classified = classifyFetchError(outcome.error, outcome.timedOut, conn.baseUrl)
      return { ok: false, error: classified.error }
    }
    const response = outcome.result!
    if (!response.ok) {
      return { ok: false, error: await readErrorBody(response) }
    }
    try {
      const json = asRecord(await response.json())
      if (json?.ok === false) {
        return { ok: false, error: asString(json.error) ?? 'Control request rejected' }
      }
      return { ok: true, message: formatSuccess(json) }
    } catch {
      return { ok: true, message: null }
    }
  }

  return {
    async fetchStatus(
      conn: ProxyConnection,
      now: number,
      alertOverridePct: number | null
    ): Promise<StatusAnswer> {
      const url = `${conn.baseUrl}/teamclaude/status`
      const outcome = await runWithTimeout(REQUEST_TIMEOUT_MS, (signal) =>
        fetchFn(url, {
          method: 'GET',
          headers: buildHeaders(conn.apiKey, false),
          signal
        })
      )

      if (outcome.error !== undefined) {
        const classified = classifyFetchError(outcome.error, outcome.timedOut, conn.baseUrl)
        return {
          ok: false,
          kind: classified.kind,
          error: classified.error,
          proxyUrl: conn.baseUrl,
          fetchedAt: now
        }
      }

      const response = outcome.result!
      if (response.status === 401 || response.status === 403) {
        const detail = await readErrorBody(response)
        return {
          ok: false,
          kind: 'auth',
          error: `Authentication failed (${response.status}): ${detail}`,
          proxyUrl: conn.baseUrl,
          fetchedAt: now
        }
      }

      if (!response.ok) {
        const detail = await readErrorBody(response)
        return {
          ok: false,
          kind: 'error',
          error: detail,
          proxyUrl: conn.baseUrl,
          fetchedAt: now
        }
      }

      try {
        const json: unknown = await response.json()
        const snapshot = parseStatusPayload(json, conn.baseUrl, now)
        const alertThresholdPct = alertOverridePct ?? snapshot.switchThresholdPct
        return { ok: true, snapshot, alertThresholdPct }
      } catch (error) {
        return {
          ok: false,
          kind: 'error',
          error: error instanceof Error ? error.message : String(error),
          proxyUrl: conn.baseUrl,
          fetchedAt: now
        }
      }
    },

    setDisabled(conn: ProxyConnection, input: SetDisabledInput): Promise<ActionAnswer> {
      const payload: Record<string, unknown> = {
        account: input.account,
        disabled: input.disabled,
        ...(input.org !== null ? { org: input.org } : {})
      }
      return postControl(conn, '/teamclaude/disable', payload, (data) => {
        const name = asString(data?.name) ?? input.account
        const disabled = typeof data?.disabled === 'boolean' ? data.disabled : input.disabled
        return `${disabled ? 'Disabled' : 'Enabled'} ${name}`
      })
    },

    setCordoned(conn: ProxyConnection, input: SetCordonedInput): Promise<ActionAnswer> {
      const payload: Record<string, unknown> = {
        account: input.account,
        cordoned: input.cordoned,
        ...(input.org !== null ? { org: input.org } : {})
      }
      return postControl(conn, '/teamclaude/account-cordon', payload, (data) => {
        const name = asString(data?.name) ?? input.account
        const cordoned = typeof data?.cordoned === 'boolean' ? data.cordoned : input.cordoned
        return `${cordoned ? 'Cordoned' : 'Uncordoned'} ${name}`
      })
    },

    probe(conn: ProxyConnection): Promise<ActionAnswer> {
      return postControl(conn, '/teamclaude/probe', {}, () => 'Quota probe completed')
    }
  }
}
