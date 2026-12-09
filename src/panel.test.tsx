import { assert, mockHost, mount, test } from 'orca/testing'
import {
  FIXTURE_NOW,
  FIXTURE_PROXY_URL,
  RAW_HEALTHY_POOL,
  RAW_MULTI_PROVIDER,
  RAW_WARNING_AND_ERROR,
  statusAnswerFrom
} from './fixtures.ts'
import * as panel from './panel.tsx'
import type { SetCordonedInput, SetDisabledInput } from './protocol.ts'

test('panel renders healthy pool, handles disable/cordon/probe actions, and receives live posts', async () => {
  const disabledCalls: SetDisabledInput[] = []
  const cordonedCalls: SetCordonedInput[] = []
  let probeCalls = 0
  let currentAnswer = statusAnswerFrom(RAW_HEALTHY_POOL)

  const host = mockHost({
    requests: {
      'teamclaude.status': () => currentAnswer,
      'teamclaude.setDisabled': (input) => {
        disabledCalls.push(input)
        return { ok: true, message: `${input.disabled ? 'Disabled' : 'Enabled'} ${input.account}` }
      },
      'teamclaude.setCordoned': (input) => {
        cordonedCalls.push(input)
        return { ok: true, message: `${input.cordoned ? 'Cordoned' : 'Uncordoned'} ${input.account}` }
      },
      'teamclaude.probe': () => {
        probeCalls += 1
        return { ok: true, message: 'Quota probe completed' }
      }
    }
  })

  const view = await mount(panel, { host })

  assert.ok(view.find({ text: 'primary-max' }) !== null)
  assert.ok(view.find({ text: 'backup-max' }) !== null)
  assert.ok(view.find({ text: '42%' }) !== null)

  // Toggle switch for primary-max (currently enabled -> disable).
  await view.toggle({ label: 'primary-max enabled' })
  assert.equal(disabledCalls.length, 1)
  assert.deepEqual(disabledCalls[0], {
    account: 'primary-max',
    disabled: true,
    org: 'Acme Labs'
  })

  // Press Cordon on primary-max.
  await view.press({ text: 'Cordon' })
  assert.equal(cordonedCalls.length, 1)
  assert.deepEqual(cordonedCalls[0], {
    account: 'primary-max',
    cordoned: true,
    org: 'Acme Labs'
  })

  // Press Probe quotas button.
  await view.press({ label: 'Probe quotas' })
  assert.equal(probeCalls, 1)
  assert.ok(view.find({ text: 'Quota probe completed' }) !== null)

  // Live worker broadcast updates the rendered view.
  currentAnswer = statusAnswerFrom(RAW_WARNING_AND_ERROR, 85)
  await view.post('teamclaude.updated', currentAnswer)
  assert.ok(view.find({ text: 'expired-oauth' }) !== null)
  assert.ok(view.find({ text: /Refresh token expired or revoked/ }) !== null)

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('panel renders offline, auth error, and multi-provider tabs cleanly', async () => {
  const offlineHost = mockHost({
    requests: {
      'teamclaude.status': () => ({
        ok: false as const,
        kind: 'offline' as const,
        error: `Cannot connect to TeamClaude proxy at ${FIXTURE_PROXY_URL}`,
        proxyUrl: FIXTURE_PROXY_URL,
        fetchedAt: FIXTURE_NOW
      })
    }
  })
  const offlineView = await mount(panel, { host: offlineHost })
  assert.ok(offlineView.find({ label: 'TeamClaude proxy is offline' }) !== null)
  assert.ok(offlineView.find({ text: 'teamclaude server' }) !== null)
  assert.deepEqual(offlineView.errors, [])
  assert.deepEqual(offlineView.warnings, [])
  await offlineView.unmount()

  const authHost = mockHost({
    requests: {
      'teamclaude.status': () => ({
        ok: false as const,
        kind: 'auth' as const,
        error: 'Authentication failed (401): invalid key',
        proxyUrl: FIXTURE_PROXY_URL,
        fetchedAt: FIXTURE_NOW
      })
    }
  })
  const authView = await mount(panel, { host: authHost })
  assert.ok(authView.find({ text: /Proxy authentication failed/ }) !== null)
  assert.deepEqual(authView.errors, [])
  await authView.unmount()

  const multiHost = mockHost({
    requests: {
      'teamclaude.status': () => statusAnswerFrom(RAW_MULTI_PROVIDER, 95)
    }
  })
  const multiView = await mount(panel, { host: multiHost })
  assert.ok(multiView.find({ text: 'codex-pro' }) !== null)
  await multiView.select({ role: 'tablist' }, 'codex')
  assert.ok(multiView.find({ text: 'codex-pro' }) !== null)
  assert.equal(multiView.find({ text: 'claude-main' }), null)
  assert.deepEqual(multiView.errors, [])
  assert.deepEqual(multiView.warnings, [])
  assert.deepEqual(multiView.refusals, [])
  await multiView.unmount()
})
