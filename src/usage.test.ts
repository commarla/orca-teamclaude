import { assert, test } from 'orca/testing'
import {
  FIXTURE_NOW,
  FIXTURE_PROXY_URL,
  RAW_DRAINING_AND_OVERAGE,
  RAW_HEALTHY_POOL,
  RAW_WARNING_AND_ERROR,
  statusAnswerFrom
} from './fixtures.ts'
import { parseStatusPayload } from './teamclaude-client.ts'
import {
  clampProgress,
  clip,
  compactAccountNames,
  countdownText,
  EMPTY_ALERT_STATE,
  evaluateAlerts,
  formatStatusBar,
  highestTone,
  MAX_STATUS_TEXT,
  MAX_STATUS_TOOLTIP,
  percentText,
  toneOfWindow
} from './usage.ts'

test('toneOfWindow, clampProgress, percentText, and countdownText handle edge cases', () => {
  assert.equal(clampProgress(null), 0)
  assert.equal(clampProgress(-5), 0)
  assert.equal(clampProgress(42.4), 42)
  assert.equal(clampProgress(114), 100)

  assert.equal(percentText(null), '-')
  assert.equal(percentText(87.6), '88%')

  assert.equal(countdownText(null, FIXTURE_NOW), null)
  assert.equal(countdownText(FIXTURE_NOW - 1000, FIXTURE_NOW), null)
  assert.equal(countdownText(FIXTURE_NOW + 20_000, FIXTURE_NOW), '<1m')
  assert.equal(countdownText(FIXTURE_NOW + 45 * 60_000, FIXTURE_NOW), '45m')
  assert.equal(countdownText(FIXTURE_NOW + 2 * 3_600_000 + 15 * 60_000, FIXTURE_NOW), '2h 15m')
  assert.equal(countdownText(FIXTURE_NOW + 3 * 86_400_000 + 4 * 3_600_000, FIXTURE_NOW), '3d 4h')

  const neutralWin = {
    id: 'fiveHour',
    kind: 'session' as const,
    short: '5h',
    title: '5h',
    pct: 50,
    resetAt: null,
    thresholdPct: 90,
    reachesThresholdAt: null
  }
  const warnWin = { ...neutralWin, pct: 90 }
  const dangerWin = { ...neutralWin, pct: 96 }
  assert.equal(toneOfWindow(neutralWin), 'neutral')
  assert.equal(toneOfWindow(warnWin), 'warning')
  assert.equal(toneOfWindow(dangerWin), 'danger')
  assert.equal(highestTone([neutralWin, warnWin, dangerWin]), 'danger')
})

test('formatStatusBar respects single-line and character length constraints across states', () => {
  const offline = formatStatusBar(
    {
      ok: false,
      kind: 'offline',
      error: 'Cannot connect',
      proxyUrl: FIXTURE_PROXY_URL,
      fetchedAt: FIXTURE_NOW
    },
    FIXTURE_NOW
  )
  assert.equal(offline.text, 'TeamClaude: offline')
  assert.equal(offline.icon, 'plug')
  assert.equal(offline.tone, 'neutral')

  const healthy = formatStatusBar(statusAnswerFrom(RAW_HEALTHY_POOL), FIXTURE_NOW)
  assert.equal(healthy.tone, 'neutral')
  assert.match(healthy.text, /primary-max: 5h 42%, Week 31% \(2\/2\)/)
  assert.ok(healthy.text.length <= MAX_STATUS_TEXT)
  assert.ok(healthy.tooltip.length <= MAX_STATUS_TOOLTIP)
  assert.equal(/[\r\n]/.test(healthy.tooltip), false)

  const warnErr = formatStatusBar(statusAnswerFrom(RAW_WARNING_AND_ERROR, 85), FIXTURE_NOW)
  assert.equal(warnErr.tone, 'danger')
  assert.equal(warnErr.icon, 'warning')
  assert.match(warnErr.text, /^! 1 err \| /)

  const draining = formatStatusBar(statusAnswerFrom(RAW_DRAINING_AND_OVERAGE), FIXTURE_NOW)
  assert.equal(draining.tone, 'danger')
  assert.match(draining.text, /^Draining \| /)

  const clipped = clip('line1\nline2\t' + 'x'.repeat(80), MAX_STATUS_TEXT)
  assert.equal(clipped.length, MAX_STATUS_TEXT)
  assert.equal(clipped.endsWith('...'), true)
  assert.equal(/[\r\n\t]/.test(clipped), false)
})

test('compactAccountNames progressively strips shared domains and prefixes while keeping names unique', () => {
  const emails = [
    'acme-sub1@example.com',
    'acme-sub2@example.com',
    'acme-sub3@example.com'
  ]
  assert.deepEqual(compactAccountNames(emails, 0), emails)
  assert.deepEqual(compactAccountNames(emails, 1), [
    'acme-sub1',
    'acme-sub2',
    'acme-sub3'
  ])
  assert.deepEqual(compactAccountNames(emails, 2), ['sub1', 'sub2', 'sub3'])

  // Mixed domains keep domain at level 1, still strip shared prefix at level 2 if unique.
  const mixedDomains = ['team-a@one.io', 'team-b@two.io']
  assert.deepEqual(compactAccountNames(mixedDomains, 1), mixedDomains)
  assert.deepEqual(compactAccountNames(mixedDomains, 2), ['a@one.io', 'b@two.io'])

  // Would collide if domain stripped -> preserved untouched.
  const collision = ['alice@one.io', 'alice@two.io']
  assert.deepEqual(compactAccountNames(collision, 1), collision)
  assert.deepEqual(compactAccountNames(collision, 2), collision)
})

test('formatStatusBar tooltip shows all accounts, state tags, and fits 256 chars cleanly', () => {
  // 3 accounts with shared email/prefix
  const threeRaw = {
    currentAccount: 'acme-sub1@example.com',
    currentAccounts: { anthropic: 'acme-sub1@example.com' },
    currentIndexes: { anthropic: 0 },
    accounts: [
      {
        name: 'acme-sub1@example.com',
        type: 'oauth',
        provider: 'anthropic',
        status: 'active',
        unavailable: null,
        quota: { unified5h: 0.33, unified7d: 0.19 }
      },
      {
        name: 'acme-sub2@example.com',
        type: 'oauth',
        provider: 'anthropic',
        status: 'active',
        cordoned: true,
        unavailable: null,
        quota: { unified5h: 0.08, unified7d: 0.44 }
      },
      {
        name: 'acme-sub3@example.com',
        type: 'oauth',
        provider: 'anthropic',
        status: 'error',
        disabled: true,
        unavailable: 'disabled',
        quota: { unified5h: null, unified7d: null }
      }
    ]
  }
  const threeBar = formatStatusBar(statusAnswerFrom(threeRaw), FIXTURE_NOW)
  assert.ok(threeBar.tooltip.length <= MAX_STATUS_TOOLTIP)
  assert.equal(/[\r\n]/.test(threeBar.tooltip), false)
  assert.match(threeBar.tooltip, /★ .*sub1.*33%.*19%/)
  assert.match(threeBar.tooltip, /sub2.*8%.*44%.*\[CRD\]/)
  assert.match(threeBar.tooltip, /sub3.*OFF/)
  assert.match(threeBar.tooltip, /1\/3 ready/)

  // Error + rate-limited tags and 8+ accounts overflow fallback
  const manyRaw = {
    currentAccount: 'acme-sub1@example.com',
    currentAccounts: { anthropic: 'acme-sub1@example.com' },
    currentIndexes: { anthropic: 0 },
    accounts: Array.from({ length: 10 }, (_, idx) => ({
      name: `acme-sub${idx + 1}@example.com`,
      type: 'oauth',
      provider: 'anthropic',
      status: idx === 1 ? 'error' : 'active',
      rateLimitedUntil: idx === 2 ? new Date(FIXTURE_NOW + 60_000).toISOString() : null,
      unavailable: idx === 1 ? 'error' : idx === 2 ? 'rate-limit' : null,
      quota: {
        unified5h: idx === 1 ? null : (idx * 7) / 100,
        unified7d: idx === 1 ? null : (idx * 9) / 100
      }
    }))
  }
  const manyBar = formatStatusBar(statusAnswerFrom(manyRaw), FIXTURE_NOW)
  assert.ok(manyBar.tooltip.length <= MAX_STATUS_TOOLTIP)
  assert.equal(/[\r\n]/.test(manyBar.tooltip), false)
  assert.match(manyBar.tooltip, /★ sub1/)
  assert.match(manyBar.tooltip, /sub2:? ERR/)
  assert.match(manyBar.tooltip, /sub3.*\[LIM\]/)
  assert.match(manyBar.tooltip, /8\/10 ready/)

  // Truly overflowing fleet triggers compact format and +N more truncation cleanly.
  const overflowRaw = {
    currentAccount: 'alpha-prod-account',
    currentAccounts: { anthropic: 'alpha-prod-account' },
    currentIndexes: { anthropic: 0 },
    accounts: Array.from({ length: 18 }, (_, idx) => ({
      name: `acct${idx + 1}-workspace-org${idx + 1}`,
      type: 'oauth',
      provider: 'anthropic',
      status: 'active',
      unavailable: null,
      quota: { unified5h: 0.25, unified7d: 0.5 }
    }))
  }
  const overflowBar = formatStatusBar(statusAnswerFrom(overflowRaw), FIXTURE_NOW)
  assert.ok(overflowBar.tooltip.length <= MAX_STATUS_TOOLTIP)
  assert.match(overflowBar.tooltip, /25\/50%/)
  assert.match(overflowBar.tooltip, /\+\d+ more/)
  assert.match(overflowBar.tooltip, /18\/18 ready/)
})

test('evaluateAlerts emits notifications only on state transitions', () => {
  const snapshot1 = parseStatusPayload(RAW_WARNING_AND_ERROR, FIXTURE_PROXY_URL, FIXTURE_NOW)
  const first = evaluateAlerts(EMPTY_ALERT_STATE, snapshot1, null)

  assert.equal(first.notifications.length, 3)
  assert.equal(first.notifications[0].title, 'TeamClaude account error: expired-oauth')
  assert.equal(first.notifications[1].title, 'TeamClaude 5h quota at 88%')
  assert.equal(first.notifications[2].title, 'TeamClaude Week quota at 96%')

  // Polling the same state again does not duplicate notifications.
  const second = evaluateAlerts(first.nextState, snapshot1, null)
  assert.equal(second.notifications.length, 0)

  // Override threshold to 95 suppresses 88% alert on 5h window.
  const overridden = evaluateAlerts(EMPTY_ALERT_STATE, snapshot1, 95)
  assert.equal(
    overridden.notifications.some((n) => n.title.includes('5h quota')),
    false
  )

  // Pool exhaustion emits once.
  const exhaustedSnapshot = parseStatusPayload(
    {
      ...RAW_HEALTHY_POOL,
      accounts: RAW_HEALTHY_POOL.accounts.map((a) => ({ ...a, unavailable: 'quota' }))
    },
    FIXTURE_PROXY_URL,
    FIXTURE_NOW
  )
  const third = evaluateAlerts(EMPTY_ALERT_STATE, exhaustedSnapshot, null)
  assert.equal(third.nextState.poolExhausted, true)
  assert.equal(third.notifications.some((n) => n.title === 'TeamClaude pool exhausted'), true)
})
