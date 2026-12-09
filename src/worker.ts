import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { OrcaWorkerApi } from 'orca/worker'
import { loadProxyConnection, type ConfigDeps, type ProxySettings } from './config.ts'
import type {
  ActionAnswer,
  SetCordonedInput,
  SetDisabledInput,
  StatusAnswer
} from './protocol.ts'
import { createTeamClaudeClient, type TeamClaudeClient } from './teamclaude-client.ts'
import {
  EMPTY_ALERT_STATE,
  evaluateAlerts,
  formatStatusBar,
  type AlertState
} from './usage.ts'

const STATUS_ITEM = 'teamclaude-usage'
const OPEN_PANEL_COMMAND = 'teamclaude.openPanel'
const PANEL_ID = 'teamclaude'
const FALLBACK_PLUGIN_KEY = 'local.teamclaude'
const ALERT_STATE_KEY = 'alertState'
const DEFAULT_POLL_SECONDS = 30
const MIN_POLL_SECONDS = 5
const MAX_POLL_SECONDS = 300
const CLI_TIMEOUT_MS = 5_000
const CLI_MAX_BUFFER = 1024 * 1024

export type WorkerDeps = {
  client: TeamClaudeClient
  configDeps?: ConfigDeps
  openPanel?: () => Promise<void>
  every: (ms: number, task: () => Promise<void>) => () => void
  now: () => number
}

type ParsedSettings = ProxySettings & {
  pollIntervalMs: number
  usageThreshold: number | null
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function resolveOrcaBinary(): string {
  const candidates = [
    process.env.ORCA_CLI_COMMAND,
    '/Applications/Orca.app/Contents/Resources/bin/orca',
    '/opt/homebrew/bin/orca',
    '/usr/local/bin/orca'
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0 && existsSync(candidate)) {
      return candidate
    }
  }
  return 'orca'
}

function runCli(bin: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: CLI_TIMEOUT_MS, maxBuffer: CLI_MAX_BUFFER }, (err, stdout, stderr) => {
      if (err) {
        const detail = stderr.trim() || err.message
        reject(new Error(detail))
        return
      }
      resolve(stdout)
    })
  })
}

type PluginListEntry = {
  pluginKey?: string
  isDev?: boolean
  status?: string
}

function createDefaultOpenPanel(orca: OrcaWorkerApi): () => Promise<void> {
  let cachedPluginKey: string | null = null

  const findPluginKey = async (bin: string): Promise<string> => {
    if (cachedPluginKey !== null) return cachedPluginKey
    try {
      const stdout = await runCli(bin, ['plugin', 'list', '--json'])
      const parsed = JSON.parse(stdout) as { plugins?: PluginListEntry[] } | PluginListEntry[]
      const entries = Array.isArray(parsed) ? parsed : (parsed.plugins ?? [])
      const matches = entries.filter(
        (entry) =>
          typeof entry.pluginKey === 'string' &&
          (entry.pluginKey === FALLBACK_PLUGIN_KEY || entry.pluginKey.endsWith(`.${PANEL_ID}`))
      )
      const preferred =
        matches.find((entry) => entry.isDev === true) ??
        matches.find((entry) => entry.status === 'running' || entry.status === 'idle') ??
        matches[0]
      if (preferred?.pluginKey) {
        cachedPluginKey = preferred.pluginKey
        return preferred.pluginKey
      }
    } catch {
      // Fall back to default local plugin key if discovery fails.
    }
    return FALLBACK_PLUGIN_KEY
  }

  return async () => {
    const bin = resolveOrcaBinary()
    const pluginKey = await findPluginKey(bin)
    try {
      await runCli(bin, ['plugin', 'open', pluginKey, '--panel', PANEL_ID])
    } catch (error) {
      cachedPluginKey = null
      orca.log(`Failed to open TeamClaude panel (${pluginKey}): ${errorMessage(error)}`)
    }
  }
}

function parseSettings(raw: Record<string, unknown>): ParsedSettings {
  const proxyUrl = typeof raw.proxyUrl === 'string' ? raw.proxyUrl : null
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey : null

  const pollRaw = raw.pollIntervalSeconds
  const pollSeconds =
    typeof pollRaw === 'number' &&
    Number.isInteger(pollRaw) &&
    pollRaw >= MIN_POLL_SECONDS &&
    pollRaw <= MAX_POLL_SECONDS
      ? pollRaw
      : DEFAULT_POLL_SECONDS

  const thresholdRaw = raw.usageThreshold
  const usageThreshold =
    typeof thresholdRaw === 'number' &&
    Number.isInteger(thresholdRaw) &&
    thresholdRaw >= 1 &&
    thresholdRaw <= 100
      ? thresholdRaw
      : null

  return {
    proxyUrl,
    apiKey,
    pollIntervalMs: pollSeconds * 1000,
    usageThreshold
  }
}

function parseAlertState(raw: unknown): AlertState {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return EMPTY_ALERT_STATE
  }
  const obj = raw as Record<string, unknown>
  return {
    poolExhausted: obj.poolExhausted === true,
    errorAccounts: Array.isArray(obj.errorAccounts)
      ? obj.errorAccounts.filter((item): item is string => typeof item === 'string')
      : [],
    aboveWindows: Array.isArray(obj.aboveWindows)
      ? obj.aboveWindows.filter((item): item is string => typeof item === 'string')
      : []
  }
}

function isSetDisabledInput(input: unknown): input is SetDisabledInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return false
  const candidate = input as Partial<Record<keyof SetDisabledInput, unknown>>
  return (
    typeof candidate.account === 'string' &&
    candidate.account.trim().length > 0 &&
    typeof candidate.disabled === 'boolean' &&
    (candidate.org === null || typeof candidate.org === 'string')
  )
}

function isSetCordonedInput(input: unknown): input is SetCordonedInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return false
  const candidate = input as Partial<Record<keyof SetCordonedInput, unknown>>
  return (
    typeof candidate.account === 'string' &&
    candidate.account.trim().length > 0 &&
    typeof candidate.cordoned === 'boolean' &&
    (candidate.org === null || typeof candidate.org === 'string')
  )
}

export function createWorker(deps: WorkerDeps) {
  let stopTimer: (() => void) | undefined
  let stopSettingsListener: (() => void) | undefined
  let stopCommandListener: (() => void) | undefined

  return {
    activate: async (orca: OrcaWorkerApi): Promise<void> => {
      let currentPollMs = DEFAULT_POLL_SECONDS * 1000
      let alertState: AlertState = parseAlertState(
        await orca.storage.get(ALERT_STATE_KEY).catch(() => null)
      )

      let inFlight: Promise<StatusAnswer> | null = null
      let queued: Promise<StatusAnswer> | null = null

      const runOnce = async (): Promise<StatusAnswer> => {
        const rawSettings = await orca.settings.get().catch(() => ({}))
        const settings = parseSettings(rawSettings)
        const conn = await loadProxyConnection(settings, deps.configDeps)
        const now = deps.now()
        const answer = await deps.client.fetchStatus(conn, now, settings.usageThreshold)

        const bar = formatStatusBar(answer, now)
        try {
          await orca.host.call('statusBar.update', { id: STATUS_ITEM, ...bar })
        } catch (error) {
          orca.log(`statusBar.update failed: ${errorMessage(error)}`)
        }

        if (answer.ok) {
          const evaluated = evaluateAlerts(alertState, answer.snapshot, settings.usageThreshold)
          const stateChanged =
            evaluated.nextState.poolExhausted !== alertState.poolExhausted ||
            evaluated.nextState.errorAccounts.join('\0') !== alertState.errorAccounts.join('\0') ||
            evaluated.nextState.aboveWindows.join('\0') !== alertState.aboveWindows.join('\0')
          alertState = evaluated.nextState
          if (stateChanged) {
            await orca.storage.set(ALERT_STATE_KEY, alertState).catch((error) => {
              orca.log(`Failed to persist alertState: ${errorMessage(error)}`)
            })
          }
          for (const note of evaluated.notifications) {
            try {
              await orca.host.call('notifications.show', note)
            } catch (error) {
              orca.log(`notifications.show failed: ${errorMessage(error)}`)
            }
          }
        }

        try {
          orca.panels.post('teamclaude.updated', answer)
        } catch (error) {
          orca.log(`panels.post failed: ${errorMessage(error)}`)
        }

        return answer
      }

      const poll = (): Promise<StatusAnswer> => {
        if (queued !== null) return queued
        if (inFlight !== null) {
          const next = inFlight.then(runOnce, runOnce).finally(() => {
            if (queued === next) queued = null
          })
          queued = next
          return next
        }
        const run = runOnce().finally(() => {
          if (inFlight === run) inFlight = null
        })
        inFlight = run
        return run
      }

      const restartTimer = (ms: number): void => {
        stopTimer?.()
        currentPollMs = ms
        stopTimer = deps.every(ms, async () => {
          await poll()
        })
      }

      let actionQueue: Promise<unknown> = Promise.resolve()
      const enqueueAction = (fn: () => Promise<ActionAnswer>): Promise<ActionAnswer> => {
        const next = actionQueue.then(fn, fn)
        actionQueue = next.then(
          () => undefined,
          () => undefined
        )
        return next
      }

      const openPanel = deps.openPanel ?? createDefaultOpenPanel(orca)
      const commandSub = orca.commands.register(OPEN_PANEL_COMMAND, async () => {
        await openPanel()
      })
      stopCommandListener = () => commandSub.dispose()

      orca.panels.handle('teamclaude.status', () => poll())

      orca.panels.handle('teamclaude.setDisabled', (input: unknown) =>
        enqueueAction(async (): Promise<ActionAnswer> => {
          if (!isSetDisabledInput(input)) {
            return { ok: false, error: 'Invalid account enable/disable payload' }
          }
          const rawSettings = await orca.settings.get().catch(() => ({}))
          const conn = await loadProxyConnection(parseSettings(rawSettings), deps.configDeps)
          const res = await deps.client.setDisabled(conn, input)
          await poll()
          return res
        })
      )

      orca.panels.handle('teamclaude.setCordoned', (input: unknown) =>
        enqueueAction(async (): Promise<ActionAnswer> => {
          if (!isSetCordonedInput(input)) {
            return { ok: false, error: 'Invalid account cordon payload' }
          }
          const rawSettings = await orca.settings.get().catch(() => ({}))
          const conn = await loadProxyConnection(parseSettings(rawSettings), deps.configDeps)
          const res = await deps.client.setCordoned(conn, input)
          await poll()
          return res
        })
      )

      orca.panels.handle('teamclaude.probe', () =>
        enqueueAction(async (): Promise<ActionAnswer> => {
          const rawSettings = await orca.settings.get().catch(() => ({}))
          const conn = await loadProxyConnection(parseSettings(rawSettings), deps.configDeps)
          const res = await deps.client.probe(conn)
          await poll()
          return res
        })
      )

      const settingsSub = orca.settings.onDidChange(() => {
        void (async () => {
          const rawSettings = await orca.settings.get().catch(() => ({}))
          const parsed = parseSettings(rawSettings)
          if (parsed.pollIntervalMs !== currentPollMs) {
            restartTimer(parsed.pollIntervalMs)
          }
          await poll()
        })()
      })
      stopSettingsListener = () => settingsSub.dispose()

      const initialSettings = parseSettings(await orca.settings.get().catch(() => ({})))
      restartTimer(initialSettings.pollIntervalMs)
      await poll()
    },

    deactivate: (): void => {
      stopTimer?.()
      stopTimer = undefined
      stopSettingsListener?.()
      stopSettingsListener = undefined
      stopCommandListener?.()
      stopCommandListener = undefined
    }
  }
}

const worker = createWorker({
  client: createTeamClaudeClient(),
  every: (ms, task) => {
    const timer = setInterval(() => {
      void task()
    }, ms)
    return () => clearInterval(timer)
  },
  now: () => Date.now()
})

export default worker.activate
export const deactivate = worker.deactivate
