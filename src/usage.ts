import type { IconName, Tone } from 'orca'
import type {
  AccountSummary,
  StatusAnswer,
  StatusSnapshot,
  UsageWindow
} from './protocol.ts'

export const DANGER_PCT = 95
export const MAX_STATUS_TEXT = 64
export const MAX_STATUS_TOOLTIP = 256

const TONE_RANK: Record<Tone, number> = {
  neutral: 0,
  accent: 0,
  success: 0,
  warning: 1,
  danger: 2
}

const PREFIX_DELIMITERS = new Set(['-', '_', '.', '/', ':', ' '])

export type StatusBarView = {
  text: string
  icon: IconName
  tone: Tone
  tooltip: string
}

export type AlertState = {
  poolExhausted: boolean
  errorAccounts: string[]
  aboveWindows: string[]
}

export type NotificationSpec = {
  title: string
  body: string
}

export const EMPTY_ALERT_STATE: AlertState = {
  poolExhausted: false,
  errorAccounts: [],
  aboveWindows: []
}

export function toneOfWindow(window: UsageWindow): Tone {
  if (window.pct === null) return 'neutral'
  if (window.pct >= DANGER_PCT) return 'danger'
  if (window.pct >= window.thresholdPct) return 'warning'
  return 'neutral'
}

export function highestTone(windows: readonly UsageWindow[]): Tone {
  let top: Tone = 'neutral'
  for (const w of windows) {
    const tone = toneOfWindow(w)
    if (TONE_RANK[tone] > TONE_RANK[top]) top = tone
  }
  return top
}

export function percentText(pct: number | null): string {
  return pct === null ? '-' : `${Math.round(pct)}%`
}

export function clampProgress(pct: number | null): number {
  if (pct === null || !Number.isFinite(pct)) return 0
  return Math.max(0, Math.min(100, Math.round(pct)))
}

export function countdownText(resetAt: number | null, now: number): string | null {
  if (resetAt === null || !Number.isFinite(resetAt)) return null
  const remainingMs = resetAt - now
  if (remainingMs <= 0) return null
  const totalMinutes = Math.floor(remainingMs / 60_000)
  if (totalMinutes < 1) return '<1m'
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const mins = totalMinutes % 60
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  return `${mins}m`
}

export function formatResetTime(ms: number | null, locale: string | undefined): string {
  if (ms === null || !Number.isFinite(ms)) return '-'
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(ms)
}

export function sanitizeOneLine(text: string): string {
  return text.replace(/[\r\n\t\v\f\u0085\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export function clip(text: string, max: number): string {
  const clean = sanitizeOneLine(text)
  if (clean.length <= max) return clean
  if (max <= 3) return clean.slice(0, max)
  return `${clean.slice(0, max - 3)}...`
}

function stripSharedEmailDomain(names: readonly string[]): string[] {
  const parsed = names.map((name) => {
    const at = name.lastIndexOf('@')
    if (at <= 0 || at === name.length - 1) return null
    return { local: name.slice(0, at), domain: name.slice(at + 1).toLowerCase() }
  })
  const emails = parsed.filter((item): item is { local: string; domain: string } => item !== null)
  if (emails.length < 2) return [...names]
  if (new Set(emails.map((e) => e.domain)).size !== 1) return [...names]

  const candidate = names.map((name, idx) => parsed[idx]?.local ?? name)
  if (candidate.some((s) => s.length === 0)) return [...names]
  if (new Set(candidate).size !== new Set(names).size) return [...names]
  return candidate
}

function stripSharedDelimiterPrefix(names: readonly string[]): string[] {
  const prefixCounts = new Map<string, number>()
  for (const name of names) {
    const seenForName = new Set<string>()
    for (let i = 0; i < name.length; i++) {
      if (!PREFIX_DELIMITERS.has(name[i])) continue
      const prefix = name.slice(0, i + 1)
      if (!seenForName.has(prefix)) {
        seenForName.add(prefix)
        prefixCounts.set(prefix, (prefixCounts.get(prefix) ?? 0) + 1)
      }
    }
  }

  let bestList: string[] | null = null
  let bestScore = 0
  let bestPrefixLen = 0
  const distinctInputCount = new Set(names).size

  for (const [prefix, count] of prefixCounts) {
    if (count < 2) continue
    const candidate = names.map((name) => (name.startsWith(prefix) ? name.slice(prefix.length) : name))
    if (candidate.some((s) => s.length === 0)) continue
    if (new Set(candidate).size !== distinctInputCount) continue

    const score = prefix.length * count
    if (score > bestScore || (score === bestScore && prefix.length > bestPrefixLen)) {
      bestScore = score
      bestPrefixLen = prefix.length
      bestList = candidate
    }
  }

  return bestList ?? [...names]
}

export function compactAccountNames(names: readonly string[], level: 0 | 1 | 2): string[] {
  if (level === 0) return [...names]
  const step1 = stripSharedEmailDomain(names)
  if (level === 1) return step1
  return stripSharedDelimiterPrefix(step1)
}

function primaryAccountOf(snapshot: StatusSnapshot): AccountSummary | null {
  return (
    snapshot.accounts.find((a) => a.isCurrent) ??
    snapshot.accounts.find((a) => !a.disabled && !a.cordoned) ??
    snapshot.accounts[0] ??
    null
  )
}

function primaryWindowsOf(account: AccountSummary): UsageWindow[] {
  const preferred = account.windows.filter((w) => w.kind === 'session' || w.kind === 'week')
  return (preferred.length > 0 ? preferred : account.windows).slice(0, 2)
}

function compactWindowSummary(account: AccountSummary): string {
  const list = primaryWindowsOf(account)
  if (list.length === 0) return account.status
  return list.map((w) => `${w.short} ${percentText(w.pct)}`).join(', ')
}

function accountTag(account: AccountSummary, now: number): string | null {
  if (account.disabled) return 'OFF'
  if (account.status === 'error' || account.credentialRejectedUntil !== null) return 'ERR'
  if (account.cordoned) return 'CRD'
  if (account.rateLimitedUntil !== null && account.rateLimitedUntil > now) return 'LIM'
  if (account.unavailable !== null) return 'OUT'
  return null
}

function shortWindowLabel(window: UsageWindow): string {
  return window.kind === 'week' && window.short === 'Week' ? '7d' : window.short
}

function formatTooltipAccount(
  account: AccountSummary,
  displayName: string,
  now: number,
  compact: boolean
): string {
  const marker = account.isCurrent ? '★ ' : ''
  const tag = accountTag(account, now)

  if (account.disabled) {
    return compact ? `${marker}${displayName} OFF` : `${marker}${displayName}: OFF`
  }

  const windows = primaryWindowsOf(account)
  const hasReading = windows.some((w) => w.pct !== null)

  if (!hasReading) {
    const label = tag ?? account.status
    return compact ? `${marker}${displayName} ${label}` : `${marker}${displayName}: ${label}`
  }

  const tagSuffix = tag !== null ? ` [${tag}]` : ''

  if (!compact) {
    const metrics = windows.map((w) => `${shortWindowLabel(w)} ${percentText(w.pct)}`).join(' ')
    return `${marker}${displayName}: ${metrics}${tagSuffix}`
  }

  const fiveHour = windows.find((w) => w.kind === 'session')
  const sevenDay = windows.find((w) => w.kind === 'week')
  if (fiveHour && sevenDay) {
    const p5 = fiveHour.pct === null ? '-' : String(Math.round(fiveHour.pct))
    const p7 = sevenDay.pct === null ? '-' : String(Math.round(sevenDay.pct))
    return `${marker}${displayName} ${p5}/${p7}%${tagSuffix}`
  }

  const single = windows.map((w) => `${shortWindowLabel(w)} ${percentText(w.pct)}`).join(' ')
  return `${marker}${displayName} ${single}${tagSuffix}`
}

export function formatAllAccountsTooltip(snapshot: StatusSnapshot, now: number): string {
  const rawNames = snapshot.accounts.map((a) => a.name)
  const shortFooterParts = [`${snapshot.readyCount}/${snapshot.accounts.length} ready`]
  if (snapshot.draining) shortFooterParts.push('Draining')
  const shortFooter = ` · ${shortFooterParts.join(' · ')}`
  const fullFooter = `${shortFooter} · Click for panel`

  const buildEntries = (level: 0 | 1 | 2, compact: boolean): string[] => {
    const names = compactAccountNames(rawNames, level)
    return snapshot.accounts.map((account, idx) =>
      formatTooltipAccount(account, names[idx], now, compact)
    )
  }

  const candidates: string[] = [
    `${buildEntries(0, false).join(' | ')}${fullFooter}`,
    `${buildEntries(1, false).join(' | ')}${fullFooter}`,
    `${buildEntries(2, false).join(' | ')}${fullFooter}`,
    `${buildEntries(2, false).join(' | ')}${shortFooter}`,
    `${buildEntries(2, true).join(' | ')}${shortFooter}`
  ]

  for (const raw of candidates) {
    const clean = sanitizeOneLine(raw)
    if (clean.length <= MAX_STATUS_TOOLTIP) return clean
  }

  const compactEntries = buildEntries(2, true)
  for (let count = compactEntries.length - 1; count >= 1; count--) {
    const hidden = compactEntries.length - count
    const candidate = sanitizeOneLine(
      `${compactEntries.slice(0, count).join(' | ')} | +${hidden} more${shortFooter}`
    )
    if (candidate.length <= MAX_STATUS_TOOLTIP) return candidate
  }

  return clip(candidates[candidates.length - 1], MAX_STATUS_TOOLTIP)
}

export function formatStatusBar(answer: StatusAnswer, now: number): StatusBarView {
  if (!answer.ok) {
    if (answer.kind === 'offline') {
      return {
        text: clip('TeamClaude: offline', MAX_STATUS_TEXT),
        icon: 'plug',
        tone: 'neutral',
        tooltip: clip(`TeamClaude proxy offline at ${answer.proxyUrl}. Start with: teamclaude server`, MAX_STATUS_TOOLTIP)
      }
    }
    const label = answer.kind === 'auth' ? 'TeamClaude: auth error' : 'TeamClaude: error'
    return {
      text: clip(label, MAX_STATUS_TEXT),
      icon: 'warning',
      tone: 'warning',
      tooltip: clip(answer.error, MAX_STATUS_TOOLTIP)
    }
  }

  const { snapshot } = answer
  if (snapshot.accounts.length === 0) {
    return {
      text: clip('TeamClaude: no accounts', MAX_STATUS_TEXT),
      icon: 'gauge',
      tone: 'neutral',
      tooltip: clip(`TeamClaude proxy connected (${snapshot.proxyUrl}) with no configured accounts`, MAX_STATUS_TOOLTIP)
    }
  }

  const exhausted = snapshot.enabledCount > 0 && snapshot.readyCount === 0
  const primary = primaryAccountOf(snapshot)
  const poolSuffix = snapshot.accounts.length > 1 ? ` (${snapshot.readyCount}/${snapshot.accounts.length})` : ''

  let body: string
  let tone: Tone = 'neutral'
  let icon: IconName = 'gauge'

  if (exhausted) {
    body = `Pool exhausted (0/${snapshot.enabledCount})`
    tone = 'danger'
    icon = 'warning'
  } else if (primary !== null) {
    body = `${primary.name}: ${compactWindowSummary(primary)}${poolSuffix}`
    tone = highestTone(primary.windows)
  } else {
    body = `TeamClaude (${snapshot.readyCount}/${snapshot.accounts.length})`
  }

  const prefixes: string[] = []
  if (snapshot.errorCount > 0) {
    prefixes.push(`! ${snapshot.errorCount} err`)
    if (tone === 'neutral') tone = 'warning'
    icon = 'warning'
  }
  if (snapshot.draining) {
    prefixes.push('Draining')
    if (tone === 'neutral') tone = 'warning'
  }

  const fullText = prefixes.length > 0 ? `${prefixes.join(' · ')} | ${body}` : body

  return {
    text: clip(fullText, MAX_STATUS_TEXT),
    icon,
    tone,
    tooltip: formatAllAccountsTooltip(snapshot, now)
  }
}

export function evaluateAlerts(
  prevState: AlertState,
  snapshot: StatusSnapshot,
  overrideThresholdPct: number | null
): { nextState: AlertState; notifications: NotificationSpec[] } {
  const notifications: NotificationSpec[] = []
  const prevErrorSet = new Set(prevState.errorAccounts)
  const prevWindowSet = new Set(prevState.aboveWindows)

  const poolExhausted = snapshot.enabledCount > 0 && snapshot.readyCount === 0
  if (poolExhausted && !prevState.poolExhausted) {
    notifications.push({
      title: 'TeamClaude pool exhausted',
      body: `All ${snapshot.enabledCount} enabled account(s) are currently unavailable or rate-limited.`
    })
  }

  const nextErrorAccounts: string[] = []
  for (const account of snapshot.accounts) {
    const isErr = account.status === 'error' || account.credentialRejectedUntil !== null
    if (!isErr) continue
    nextErrorAccounts.push(account.name)
    if (!prevErrorSet.has(account.name)) {
      notifications.push({
        title: `TeamClaude account error: ${account.name}`,
        body: account.errorMessage ?? 'Credentials rejected or refresh failed; re-login may be required.'
      })
    }
  }

  const nextAboveWindows: string[] = []
  for (const account of snapshot.accounts) {
    if (!account.isCurrent || account.disabled) continue
    for (const window of account.windows) {
      if (window.pct === null) continue
      const limit =
        window.kind === 'session' && overrideThresholdPct !== null
          ? overrideThresholdPct
          : window.thresholdPct
      if (window.pct < limit) continue
      const key = `${account.name}:${window.id}`
      nextAboveWindows.push(key)
      if (!prevWindowSet.has(key)) {
        notifications.push({
          title: `TeamClaude ${window.short} quota at ${Math.round(window.pct)}%`,
          body: `${account.name} (${window.title}) reached the ${limit}% alert threshold.`
        })
      }
    }
  }

  return {
    nextState: {
      poolExhausted,
      errorAccounts: nextErrorAccounts,
      aboveWindows: nextAboveWindows
    },
    notifications
  }
}
