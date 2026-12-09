import { assert, mockHost, mountWorker, test } from 'orca/testing'
import {
  FIXTURE_NOW,
  FIXTURE_PROXY_URL,
  RAW_HEALTHY_POOL,
  RAW_WARNING_AND_ERROR
} from './fixtures.ts'
import type { ActionAnswer, StatusAnswer } from './protocol.ts'
import { createTeamClaudeClient } from './teamclaude-client.ts'
import { createWorker } from './worker.ts'

test('worker polls status, updates status bar, posts to panels, and deduplicates alerts', async () => {
  let payload: unknown = RAW_HEALTHY_POOL
  let stopped = false
  let scheduledMs: number | null = null
  let tickTask: (() => Promise<void>) | null = null
  let openPanelCalls = 0

  const client = createTeamClaudeClient(async (url) => {
    if (url.endsWith('/teamclaude/status')) {
      return new Response(JSON.stringify(payload), { status: 200 })
    }
    if (url.endsWith('/teamclaude/disable')) {
      return new Response(JSON.stringify({ ok: true, name: 'backup-max', disabled: true }), { status: 200 })
    }
    if (url.endsWith('/teamclaude/account-cordon')) {
      return new Response(JSON.stringify({ ok: true, name: 'primary-max', cordoned: true }), { status: 200 })
    }
    if (url.endsWith('/teamclaude/probe')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    return new Response('not found', { status: 404 })
  })

  const instance = createWorker({
    client,
    configDeps: {
      env: { TEAMCLAUDE_CONFIG: '/tmp/nonexistent-tc.json' },
      readFile: async () => JSON.stringify({ proxy: { port: 3456, apiKey: 'tc-test-key' } })
    },
    every: (ms, task) => {
      scheduledMs = ms
      tickTask = task
      return () => {
        stopped = true
      }
    },
    openPanel: async () => {
      openPanelCalls += 1
    },
    now: () => FIXTURE_NOW
  })

  const host = mockHost({
    settings: {
      proxyUrl: FIXTURE_PROXY_URL,
      apiKey: 'tc-test-key',
      pollIntervalSeconds: 45
    }
  })

  const worker = await mountWorker(
    { default: instance.activate, deactivate: instance.deactivate },
    { host }
  )

  assert.equal(scheduledMs, 45_000)
  assert.equal(worker.refusals.length, 0)
  assert.equal(worker.posts.length, 1)
  assert.equal(worker.posts[0].event, 'teamclaude.updated')
  assert.equal(host.callsOf('statusBar.update').length, 1)
  assert.equal(host.callsOf('notifications.show').length, 0)

  // Switch payload to warning + error state and trigger timer tick.
  payload = RAW_WARNING_AND_ERROR
  assert.ok(tickTask !== null)
  await tickTask()

  assert.equal(host.callsOf('notifications.show').length, 3)
  assert.equal(host.callsOf('statusBar.update').length, 2)

  // Second tick on same state produces no duplicate notifications.
  await tickTask()
  assert.equal(host.callsOf('notifications.show').length, 3)

  // Panel requests work cleanly.
  const statusRes = (await worker.request('teamclaude.status')) as StatusAnswer
  assert.equal(statusRes.ok, true)

  const disableRes = (await worker.request('teamclaude.setDisabled', {
    account: 'backup-max',
    disabled: true,
    org: 'Personal'
  })) as ActionAnswer
  assert.deepEqual(disableRes, { ok: true, message: 'Disabled backup-max' })

  const cordonRes = (await worker.request('teamclaude.setCordoned', {
    account: 'primary-max',
    cordoned: true,
    org: 'Acme Labs'
  })) as ActionAnswer
  assert.deepEqual(cordonRes, { ok: true, message: 'Cordoned primary-max' })

  const probeRes = (await worker.request('teamclaude.probe')) as ActionAnswer
  assert.deepEqual(probeRes, { ok: true, message: 'Quota probe completed' })

  // Status bar click / command palette command opens the sidebar panel.
  await worker.command('teamclaude.openPanel')
  assert.equal(openPanelCalls, 1)

  // Invalid inputs fail safely without hitting proxy.
  const badDisable = (await worker.request('teamclaude.setDisabled', {
    account: '   ',
    disabled: true,
    org: null
  })) as ActionAnswer
  assert.equal(badDisable.ok, false)

  const badCordon = (await worker.request('teamclaude.setCordoned', {
    account: '',
    cordoned: true,
    org: null
  })) as ActionAnswer
  assert.equal(badCordon.ok, false)

  assert.equal(worker.refusals.length, 0)
  await worker.deactivate()
  assert.equal(stopped, true)
})
