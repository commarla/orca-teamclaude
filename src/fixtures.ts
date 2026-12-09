import { parseStatusPayload } from './teamclaude-client.ts'
import type { StatusAnswer } from './protocol.ts'

export const FIXTURE_NOW = 1_796_841_000_000
export const FIXTURE_PROXY_URL = 'http://127.0.0.1:3456'

const HOUR = 3_600_000
const DAY = 24 * HOUR

export const RAW_HEALTHY_POOL = {
  currentAccount: 'primary-max',
  currentAccounts: { anthropic: 'primary-max' },
  currentIndexes: { anthropic: 0 },
  defaultTarget: 'primary-max',
  switchThreshold: 0.98,
  sessions: { active: 3, total: 3, mode: 'burndown' },
  drain: { draining: false, since: null, inFlight: 0 },
  fleetForecast: null,
  accounts: [
    {
      name: 'primary-max',
      type: 'oauth',
      provider: 'anthropic',
      orgName: 'Acme Labs',
      priority: 0,
      displayOrder: 0,
      disabled: false,
      cordoned: false,
      onExtraUsage: false,
      afterResets: false,
      localAI: false,
      status: 'active',
      errorReason: null,
      unavailable: null,
      sessions: 2,
      recentRequests: 18,
      rateLimitedUntil: null,
      pausedUntil: null,
      billingRejectedUntil: null,
      credentialRejectedUntil: null,
      quota: {
        unified5h: 0.42,
        unified5hReset: FIXTURE_NOW + 2 * HOUR + 15 * 60_000,
        unified7d: 0.31,
        unified7dReset: FIXTURE_NOW + 4 * DAY + 6 * HOUR,
        unified7dSonnet: 0.18,
        unified7dSonnetReset: FIXTURE_NOW + 4 * DAY + 6 * HOUR,
        scopedWeekly: {
          fable: { utilization: 0.24, resetAt: FIXTURE_NOW + 4 * DAY + 6 * HOUR }
        },
        forecast: {}
      }
    },
    {
      name: 'backup-max',
      type: 'oauth',
      provider: 'anthropic',
      orgName: 'Personal',
      priority: 1,
      displayOrder: 1,
      disabled: false,
      cordoned: false,
      onExtraUsage: false,
      afterResets: false,
      localAI: false,
      status: 'active',
      errorReason: null,
      unavailable: null,
      sessions: 1,
      recentRequests: 4,
      rateLimitedUntil: null,
      pausedUntil: null,
      billingRejectedUntil: null,
      credentialRejectedUntil: null,
      quota: {
        unified5h: 0.12,
        unified5hReset: FIXTURE_NOW + 4 * HOUR,
        unified7d: 0.19,
        unified7dReset: FIXTURE_NOW + 5 * DAY,
        forecast: {}
      }
    }
  ]
}

export const RAW_WARNING_AND_ERROR = {
  currentAccount: 'primary-max',
  currentAccounts: { anthropic: 'primary-max' },
  currentIndexes: { anthropic: 0 },
  defaultTarget: 'primary-max',
  switchThreshold: 0.85,
  sessions: { active: 2, total: 2, mode: 'burndown' },
  drain: { draining: false, since: null, inFlight: 0 },
  fleetForecast: {
    allOutAt: FIXTURE_NOW + 18 * HOUR,
    firstBackAt: FIXTURE_NOW + 22 * HOUR,
    boundBy: 'weekly',
    ratePerDay: 0.55
  },
  accounts: [
    {
      name: 'primary-max',
      type: 'oauth',
      provider: 'anthropic',
      orgName: 'Acme Labs',
      priority: 0,
      disabled: false,
      cordoned: false,
      status: 'active',
      unavailable: null,
      sessions: 2,
      recentRequests: 31,
      quota: {
        unified5h: 0.88,
        unified5hReset: FIXTURE_NOW + 90 * 60_000,
        unified7d: 0.96,
        unified7dReset: FIXTURE_NOW + 3 * DAY,
        forecast: {
          unified7d: {
            ratePerHour: 0.04,
            threshold: 0.85,
            reachesThresholdAt: FIXTURE_NOW + 12 * HOUR,
            resetAt: FIXTURE_NOW + 3 * DAY
          }
        }
      }
    },
    {
      name: 'expired-oauth',
      type: 'oauth',
      provider: 'anthropic',
      orgName: 'Staging',
      priority: 2,
      disabled: false,
      cordoned: false,
      status: 'error',
      errorReason: { code: 'refresh_rejected', message: 'Refresh token expired or revoked' },
      unavailable: 'error',
      sessions: 0,
      recentRequests: 0,
      quota: {
        unified5h: null,
        unified7d: null
      }
    }
  ]
}

export const RAW_MULTI_PROVIDER = {
  currentAccount: 'claude-main',
  currentAccounts: { anthropic: 'claude-main', codex: 'codex-pro' },
  currentIndexes: { anthropic: 0, codex: 1 },
  defaultTarget: 'claude-main',
  switchThreshold: 0.95,
  sessions: { active: 4, total: 4, mode: 'spread' },
  drain: { draining: false, since: null, inFlight: 0 },
  accounts: [
    {
      name: 'claude-main',
      type: 'oauth',
      provider: 'anthropic',
      orgName: 'Acme Labs',
      priority: 0,
      disabled: false,
      cordoned: false,
      status: 'active',
      unavailable: null,
      sessions: 3,
      quota: {
        unified5h: 0.55,
        unified5hReset: FIXTURE_NOW + 3 * HOUR,
        unified7d: 0.44,
        unified7dReset: FIXTURE_NOW + 5 * DAY
      }
    },
    {
      name: 'codex-pro',
      type: 'oauth',
      provider: 'codex',
      priority: 0,
      disabled: false,
      cordoned: false,
      status: 'active',
      unavailable: null,
      sessions: 1,
      quota: {
        unified5h: 0.25,
        unified5hReset: FIXTURE_NOW + 4 * HOUR,
        unified7d: 0.62,
        unified7dReset: FIXTURE_NOW + 2 * DAY
      }
    },
    {
      name: 'api-credit-fallback',
      type: 'apikey',
      provider: 'anthropic',
      priority: 10,
      disabled: false,
      cordoned: false,
      status: 'active',
      unavailable: null,
      sessions: 0,
      credit: {
        usedFraction: 0.38,
        cycleEnd: '2026-12-31T23:59:59.000Z'
      },
      quota: {}
    }
  ]
}

export const RAW_DRAINING_AND_OVERAGE = {
  currentAccount: 'overage-max',
  currentAccounts: { anthropic: 'overage-max' },
  currentIndexes: { anthropic: 0 },
  defaultTarget: 'overage-max',
  switchThreshold: 0.98,
  sessions: { active: 1, total: 1, mode: 'burndown' },
  drain: { draining: true, since: '2026-12-09T18:00:00.000Z', inFlight: 1 },
  accounts: [
    {
      name: 'overage-max',
      type: 'oauth',
      provider: 'anthropic',
      orgName: 'Acme Labs',
      priority: 0,
      disabled: false,
      cordoned: true,
      cordonRemaining: 1,
      onExtraUsage: true,
      status: 'active',
      unavailable: null,
      sessions: 1,
      quota: {
        unified5h: 1.14,
        unified5hReset: FIXTURE_NOW + 45 * 60_000,
        unified7d: 1.02,
        unified7dReset: FIXTURE_NOW + 2 * DAY
      }
    },
    {
      name: 'disabled-backup',
      type: 'oauth',
      provider: 'anthropic',
      priority: 5,
      disabled: true,
      cordoned: false,
      status: 'disabled',
      unavailable: 'disabled',
      sessions: 0,
      quota: {
        unified5h: 0.05,
        unified5hReset: FIXTURE_NOW + 4 * HOUR
      }
    }
  ]
}

export const RAW_EMPTY_POOL = {
  currentAccount: null,
  currentAccounts: {},
  currentIndexes: {},
  defaultTarget: null,
  switchThreshold: 0.98,
  sessions: { active: 0, total: 0, mode: 'burndown' },
  drain: { draining: false, since: null, inFlight: 0 },
  accounts: []
}

export function statusAnswerFrom(raw: unknown, alertThresholdPct = 98): StatusAnswer {
  const snapshot = parseStatusPayload(raw, FIXTURE_PROXY_URL, FIXTURE_NOW)
  return { ok: true, snapshot, alertThresholdPct }
}
