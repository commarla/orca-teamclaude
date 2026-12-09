import { assert, test } from 'orca/testing'
import { loadProxyConnection, resolveConfigPath } from './config.ts'
import {
  FIXTURE_NOW,
  FIXTURE_PROXY_URL,
  RAW_DRAINING_AND_OVERAGE,
  RAW_HEALTHY_POOL,
  RAW_MULTI_PROVIDER,
  RAW_WARNING_AND_ERROR
} from './fixtures.ts'
import { createTeamClaudeClient, parseStatusPayload } from './teamclaude-client.ts'

test('resolveConfigPath honors TEAMROUTER_CONFIG, TEAMCLAUDE_CONFIG, and teamrouter.json fallback', () => {
  assert.equal(
    resolveConfigPath({ env: { TEAMROUTER_CONFIG: '/tmp/tr.json', TEAMCLAUDE_CONFIG: '/tmp/tc.json' } }),
    '/tmp/tr.json'
  )
  assert.equal(
    resolveConfigPath({ env: { TEAMCLAUDE_CONFIG: '/tmp/tc.json' } }),
    '/tmp/tc.json'
  )
  assert.equal(
    resolveConfigPath({
      env: { XDG_CONFIG_HOME: '/xdg' },
      existsSync: (p) => p === '/xdg/teamrouter.json'
    }),
    '/xdg/teamrouter.json'
  )
  assert.equal(
    resolveConfigPath({
      env: {},
      homedir: () => '/Users/tester',
      existsSync: () => false
    }),
    '/Users/tester/.config/teamclaude.json'
  )
})

test('loadProxyConnection reads local proxy settings and applies Orca setting overrides', async () => {
  const conn = await loadProxyConnection(
    {},
    {
      env: { TEAMCLAUDE_CONFIG: '/cfg/teamclaude.json' },
      readFile: async () =>
        JSON.stringify({
          proxy: { host: '0.0.0.0', port: 4444, apiKey: 'tc-secret' }
        })
    }
  )
  assert.deepEqual(conn, {
    baseUrl: 'http://127.0.0.1:4444',
    apiKey: 'tc-secret',
    configPath: '/cfg/teamclaude.json'
  })

  const overridden = await loadProxyConnection(
    { proxyUrl: 'http://192.168.1.50:9000/', apiKey: 'remote-key' },
    {
      env: { TEAMCLAUDE_CONFIG: '/cfg/teamclaude.json' },
      readFile: async () => JSON.stringify({ proxy: { port: 4444, apiKey: 'local-key' } })
    }
  )
  assert.deepEqual(overridden, {
    baseUrl: 'http://192.168.1.50:9000',
    apiKey: 'remote-key',
    configPath: '/cfg/teamclaude.json'
  })

  const fallback = await loadProxyConnection(
    {},
    {
      env: {},
      homedir: () => '/none',
      existsSync: () => false,
      readFile: async () => {
        throw new Error('ENOENT')
      }
    }
  )
  assert.deepEqual(fallback, {
    baseUrl: 'http://127.0.0.1:3456',
    apiKey: null,
    configPath: '/none/.config/teamclaude.json'
  })
})

test('parseStatusPayload parses unified windows, scoped models, forecasts, and displayOrder', () => {
  const healthy = parseStatusPayload(RAW_HEALTHY_POOL, FIXTURE_PROXY_URL, FIXTURE_NOW)
  assert.equal(healthy.readyCount, 2)
  assert.equal(healthy.enabledCount, 2)
  assert.equal(healthy.errorCount, 0)
  assert.equal(healthy.switchThresholdPct, 98)
  assert.equal(healthy.activeSessions, 3)

  const primary = healthy.accounts[0]
  assert.equal(primary.isCurrent, true)
  assert.equal(primary.windows.length, 4)
  assert.deepEqual(
    primary.windows.map((w) => [w.id, w.pct]),
    [
      ['fiveHour', 42],
      ['sevenDay', 31],
      ['sevenDaySonnet', 18],
      ['scoped:fable', 24]
    ]
  )

  const warnErr = parseStatusPayload(RAW_WARNING_AND_ERROR, FIXTURE_PROXY_URL, FIXTURE_NOW)
  assert.equal(warnErr.readyCount, 1)
  assert.equal(warnErr.errorCount, 1)
  assert.equal(warnErr.fleetOutageAt, RAW_WARNING_AND_ERROR.fleetForecast.allOutAt)
  assert.equal(warnErr.accounts[1].errorMessage, 'Refresh token expired or revoked')
  assert.equal(
    warnErr.accounts[0].windows[1].reachesThresholdAt,
    RAW_WARNING_AND_ERROR.accounts[0].quota.forecast.unified7d.reachesThresholdAt
  )

  const overage = parseStatusPayload(RAW_DRAINING_AND_OVERAGE, FIXTURE_PROXY_URL, FIXTURE_NOW)
  assert.equal(overage.draining, true)
  assert.equal(overage.accounts[0].cordoned, true)
  assert.equal(overage.accounts[0].onExtraUsage, true)
  assert.equal(overage.accounts[0].windows[0].pct, 114)

  const multi = parseStatusPayload(RAW_MULTI_PROVIDER, FIXTURE_PROXY_URL, FIXTURE_NOW)
  assert.equal(multi.accounts[1].provider, 'codex')
  assert.equal(multi.accounts[1].isCurrent, true)
  assert.equal(multi.accounts[2].windows[0].id, 'credit')
  assert.equal(multi.accounts[2].windows[0].pct, 38)
})

test('parseStatusPayload sorts accounts by displayOrder while retaining original index', () => {
  const reordered = parseStatusPayload(
    {
      currentIndexes: { anthropic: 1 },
      accounts: [
        { name: 'second-visually', type: 'oauth', provider: 'anthropic', displayOrder: 2, quota: {} },
        { name: 'first-visually', type: 'oauth', provider: 'anthropic', displayOrder: 0, quota: {} }
      ]
    },
    FIXTURE_PROXY_URL,
    FIXTURE_NOW
  )
  assert.deepEqual(
    reordered.accounts.map((a) => [a.name, a.index, a.isCurrent]),
    [
      ['first-visually', 1, true],
      ['second-visually', 0, false]
    ]
  )
})

test('createTeamClaudeClient classifies offline, auth, timeout, and control actions', async () => {
  const conn = { baseUrl: FIXTURE_PROXY_URL, apiKey: 'tc-key', configPath: '/tmp/tc.json' }

  const offlineClient = createTeamClaudeClient(async () => {
    const err = new Error('fetch failed') as Error & { cause?: { code: string } }
    err.cause = { code: 'ECONNREFUSED' }
    throw err
  })
  const offline = await offlineClient.fetchStatus(conn, FIXTURE_NOW, null)
  assert.equal(offline.ok, false)
  if (!offline.ok) assert.equal(offline.kind, 'offline')

  const authClient = createTeamClaudeClient(async () => {
    return new Response(JSON.stringify({ error: { message: 'bad api key' } }), { status: 401 })
  })
  const auth = await authClient.fetchStatus(conn, FIXTURE_NOW, null)
  assert.equal(auth.ok, false)
  if (!auth.ok) {
    assert.equal(auth.kind, 'auth')
    assert.match(auth.error, /bad api key/)
  }

  const timeoutClient = createTeamClaudeClient(async () => {
    const err = new Error('timed out')
    err.name = 'TimeoutError'
    throw err
  })
  const timedOut = await timeoutClient.fetchStatus(conn, FIXTURE_NOW, null)
  assert.equal(timedOut.ok, false)
  if (!timedOut.ok) assert.equal(timedOut.kind, 'timeout')

  const seenRequests: { url: string; method: string; header: string | null; body: string | null }[] = []
  const okClient = createTeamClaudeClient(async (url, init) => {
    const headers = new Headers(init?.headers)
    seenRequests.push({
      url,
      method: init?.method ?? 'GET',
      header: headers.get('x-api-key'),
      body: typeof init?.body === 'string' ? init.body : null
    })
    if (url.endsWith('/teamclaude/status')) {
      return new Response(JSON.stringify(RAW_HEALTHY_POOL), { status: 200 })
    }
    return new Response(JSON.stringify({ ok: true, name: 'primary-max', disabled: true, cordoned: true }), {
      status: 200
    })
  })

  const ok = await okClient.fetchStatus(conn, FIXTURE_NOW, 80)
  assert.equal(ok.ok, true)
  if (ok.ok) assert.equal(ok.alertThresholdPct, 80)

  const disabledRes = await okClient.setDisabled(conn, {
    account: 'primary-max',
    disabled: true,
    org: 'Acme Labs'
  })
  assert.deepEqual(disabledRes, { ok: true, message: 'Disabled primary-max' })

  const cordonRes = await okClient.setCordoned(conn, {
    account: 'primary-max',
    cordoned: true,
    org: null
  })
  assert.deepEqual(cordonRes, { ok: true, message: 'Cordoned primary-max' })

  const probeRes = await okClient.probe(conn)
  assert.deepEqual(probeRes, { ok: true, message: 'Quota probe completed' })

  assert.equal(seenRequests.length, 4)
  assert.equal(seenRequests[0].header, 'tc-key')
  assert.equal(seenRequests[1].url, `${FIXTURE_PROXY_URL}/teamclaude/disable`)
  assert.equal(seenRequests[2].url, `${FIXTURE_PROXY_URL}/teamclaude/account-cordon`)
  assert.equal(seenRequests[3].url, `${FIXTURE_PROXY_URL}/teamclaude/probe`)
})
