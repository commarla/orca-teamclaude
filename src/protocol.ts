export type WindowKind = 'session' | 'week' | 'scoped' | 'api'

export type UsageWindow = {
  id: string
  kind: WindowKind
  short: string
  title: string
  pct: number | null
  resetAt: number | null
  thresholdPct: number
  reachesThresholdAt: number | null
}

export type AccountSummary = {
  index: number
  name: string
  type: string
  provider: string
  orgName: string | null
  priority: number
  isCurrent: boolean
  status: string
  disabled: boolean
  cordoned: boolean
  cordonRemaining: number | null
  onExtraUsage: boolean
  afterResets: boolean
  localAI: boolean
  unavailable: string | null
  errorMessage: string | null
  sessions: number
  recentRequests: number
  rateLimitedUntil: number | null
  pausedUntil: number | null
  billingRejectedUntil: number | null
  credentialRejectedUntil: number | null
  switchThresholdPct: number
  windows: UsageWindow[]
}

export type StatusSnapshot = {
  proxyUrl: string
  fetchedAt: number
  currentAccount: string | null
  currentAccounts: Record<string, string | null>
  defaultTarget: string | null
  switchThresholdPct: number
  distributionMode: string | null
  draining: boolean
  activeSessions: number
  readyCount: number
  enabledCount: number
  errorCount: number
  fleetOutageAt: number | null
  fleetRecoveryAt: number | null
  accounts: AccountSummary[]
}

export type StatusErrorKind = 'offline' | 'auth' | 'timeout' | 'error'

export type StatusAnswer =
  | { ok: true; snapshot: StatusSnapshot; alertThresholdPct: number }
  | { ok: false; kind: StatusErrorKind; error: string; proxyUrl: string; fetchedAt: number }

export type SetDisabledInput = {
  account: string
  disabled: boolean
  org: string | null
}

export type SetCordonedInput = {
  account: string
  cordoned: boolean
  org: string | null
}

export type ActionAnswer =
  | { ok: true; message: string | null }
  | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    'teamclaude.status': { output: StatusAnswer }
    'teamclaude.setDisabled': { input: SetDisabledInput; output: ActionAnswer }
    'teamclaude.setCordoned': { input: SetCordonedInput; output: ActionAnswer }
    'teamclaude.probe': { output: ActionAnswer }
  }
  interface PluginPanelEvents {
    'teamclaude.updated': StatusAnswer
  }
}
