import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Code,
  EmptyState,
  env,
  Grid,
  Heading,
  IconButton,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  type IconName,
  type PanelContext,
  type Tone
} from 'orca'
import type {
  AccountSummary,
  ActionAnswer,
  StatusAnswer,
  StatusSnapshot,
  UsageWindow,
  WindowKind
} from './protocol.ts'
import {
  clampProgress,
  countdownText,
  formatResetTime,
  highestTone,
  percentText,
  toneOfWindow
} from './usage.ts'

const statusAtom = atom<StatusAnswer | null>(null)
const busyAtom = atom(false)
const probingAtom = atom(false)
const actionErrorAtom = atom<{ account: string; message: string } | null>(null)
const poolNoticeAtom = atom<{ tone: Tone; text: string } | null>(null)
const selectedProviderAtom = atom<string>('all')

const WINDOW_ICONS: Record<WindowKind, IconName> = {
  session: 'activity',
  week: 'calendar',
  scoped: 'star',
  api: 'database'
}

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'Claude',
  codex: 'Codex',
  openai: 'OpenAI'
}

function providerLabel(provider: string): string {
  const known = PROVIDER_LABELS[provider.toLowerCase()]
  if (known) return known
  return provider.length > 0 ? provider[0].toUpperCase() + provider.slice(1) : 'Other'
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function refresh(): Promise<void> {
  set(actionErrorAtom, null)
  set(poolNoticeAtom, null)
  set(busyAtom, true)
  try {
    const answer = await plugin.request('teamclaude.status')
    set(statusAtom, answer)
  } catch (error) {
    set(statusAtom, {
      ok: false,
      kind: 'error',
      error: errorText(error),
      proxyUrl: 'http://127.0.0.1:3456',
      fetchedAt: Date.now()
    })
  } finally {
    set(busyAtom, false)
  }
}

async function runProbe(): Promise<void> {
  set(probingAtom, true)
  set(poolNoticeAtom, null)
  try {
    const res: ActionAnswer = await plugin.request('teamclaude.probe')
    if (!res.ok) {
      set(poolNoticeAtom, { tone: 'danger', text: res.error })
    } else if (res.message) {
      set(poolNoticeAtom, { tone: 'success', text: res.message })
    }
  } catch (error) {
    set(poolNoticeAtom, { tone: 'danger', text: errorText(error) })
  } finally {
    set(probingAtom, false)
  }
}

async function toggleDisabled(account: AccountSummary, enabled: boolean): Promise<void> {
  set(busyAtom, true)
  set(actionErrorAtom, null)
  try {
    const res = await plugin.request('teamclaude.setDisabled', {
      account: account.name,
      disabled: !enabled,
      org: account.orgName
    })
    if (!res.ok) {
      set(actionErrorAtom, { account: account.name, message: res.error })
    }
  } catch (error) {
    set(actionErrorAtom, { account: account.name, message: errorText(error) })
  } finally {
    set(busyAtom, false)
  }
}

async function toggleCordoned(account: AccountSummary): Promise<void> {
  set(busyAtom, true)
  set(actionErrorAtom, null)
  try {
    const res = await plugin.request('teamclaude.setCordoned', {
      account: account.name,
      cordoned: !account.cordoned,
      org: account.orgName
    })
    if (!res.ok) {
      set(actionErrorAtom, { account: account.name, message: res.error })
    }
  } catch (error) {
    set(actionErrorAtom, { account: account.name, message: errorText(error) })
  } finally {
    set(busyAtom, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('teamclaude.updated', (payload) => {
      set(statusAtom, payload)
    })
  )
  void refresh()
}

function windowTooltip(window: UsageWindow, now: number): string {
  const used = window.pct === null ? 'No reading yet' : `${percentText(window.pct)} used (switch at ${window.thresholdPct}%)`
  const cd = countdownText(window.resetAt, now)
  const resetLine =
    window.resetAt === null
      ? 'Reset time unknown'
      : `Resets ${formatResetTime(window.resetAt, env.locale)}${cd ? ` (in ${cd})` : ''}`
  return `${window.title} — ${used} — ${resetLine}`
}

function Gauge({ window, now }: { window: UsageWindow; now: number }) {
  const tone = toneOfWindow(window)
  const tinted = tone !== 'neutral'
  const cd = countdownText(window.resetAt, now)
  return (
    <Box
      gap="xs"
      padding="xs"
      radius="md"
      border={tinted ? tone : false}
      background={tinted ? tone : 'none'}
    >
      <Row justify="between" align="center" gap="xs" wrap>
        <Button
          variant="ghost"
          size="xs"
          icon={WINDOW_ICONS[window.kind]}
          tone={tone}
          tooltip={windowTooltip(window, now)}
        >
          {window.short}
        </Button>
        <Text weight="semibold" tone={tone}>
          {percentText(window.pct)}
        </Text>
      </Row>
      {window.pct === null ? null : (
        <Progress label={window.title} labelHidden value={clampProgress(window.pct)} />
      )}
      <Text muted size="xs" truncate>
        {cd === null ? '-' : `in ${cd}`}
      </Text>
    </Box>
  )
}

function cardBorderTone(account: AccountSummary): Tone | true {
  if (account.status === 'error' || account.credentialRejectedUntil !== null) return 'danger'
  if (account.isCurrent) return 'accent'
  const winTone = highestTone(account.windows)
  return winTone === 'neutral' ? true : winTone
}

function AccountStatusCallout({ account, now }: { account: AccountSummary; now: number }) {
  if (account.status === 'error' || account.credentialRejectedUntil !== null) {
    return (
      <Callout tone="danger" icon="warning" title="Account error">
        {account.errorMessage ?? 'Credentials rejected or token refresh failed. Re-authenticate with '}
        {account.errorMessage ? null : <Code>teamclaude login</Code>}
      </Callout>
    )
  }

  const limitAt = account.rateLimitedUntil ?? account.pausedUntil ?? account.billingRejectedUntil
  if (limitAt !== null && limitAt > now) {
    const cd = countdownText(limitAt, now)
    const label = account.billingRejectedUntil ? 'Billing hold' : account.pausedUntil ? 'Paused' : 'Rate limited'
    return (
      <Text tone="warning" size="sm">
        {cd ? `${label} (clears in ${cd})` : label}
      </Text>
    )
  }

  if (account.unavailable !== null && !account.disabled) {
    return (
      <Text muted size="sm">
        {`Out of rotation: ${account.unavailable.replaceAll('-', ' ')}`}
      </Text>
    )
  }

  return null
}

function ForecastNotes({ windows, now }: { windows: readonly UsageWindow[]; now: number }) {
  const notes = windows.flatMap((window) => {
    if (
      window.reachesThresholdAt === null ||
      window.resetAt === null ||
      window.reachesThresholdAt >= window.resetAt
    ) {
      return []
    }
    return [
      {
        id: window.id,
        text: `${window.title} projected to hit ${window.thresholdPct}% ${formatResetTime(
          window.reachesThresholdAt,
          env.locale
        )}, before reset.`
      }
    ]
  })

  return notes.map((note) => (
    <Text key={note.id} tone="warning" size="sm">
      {note.text}
    </Text>
  ))
}

function AccountCard({ account, now }: { account: AccountSummary; now: number }) {
  const busy = read(busyAtom) || read(probingAtom)
  const actionError = read(actionErrorAtom)
  const metaParts = [providerLabel(account.provider), account.type]
  if (account.orgName) metaParts.unshift(account.orgName)
  if (account.sessions > 0) metaParts.push(`${account.sessions} sess`)

  return (
    <Box
      border={cardBorderTone(account)}
      radius="lg"
      padding="sm"
      gap="sm"
      background={account.disabled ? 'muted' : 'card'}
    >
      <Row gap="sm" align="center">
        <Badge>{`P${account.priority}`}</Badge>
        <Box grow gap="none" minWidth={0}>
          <Text weight="semibold" truncate>
            {account.name}
          </Text>
          <Text muted size="sm" truncate>
            {metaParts.join(' · ')}
          </Text>
        </Box>
        {account.isCurrent ? <Badge tone="accent">Active</Badge> : null}
        {account.onExtraUsage ? <Badge tone="warning">Extra usage</Badge> : null}
        {account.cordoned ? (
          <Badge tone="warning">
            {account.cordonRemaining !== null ? `Cordoned (${account.cordonRemaining})` : 'Cordoned'}
          </Badge>
        ) : null}
        {account.disabled ? <Badge>Off</Badge> : null}
      </Row>

      <Row gap="sm" align="center" justify="between" wrap>
        <Switch
          label={`${account.name} enabled`}
          checked={!account.disabled}
          disabled={busy}
          onChange={(enabled) => void toggleDisabled(account, enabled)}
        />
        {account.disabled ? null : (
          <Button
            variant="outline"
            size="xs"
            icon={account.cordoned ? 'play' : 'pause'}
            disabled={busy}
            onPress={() => void toggleCordoned(account)}
          >
            {account.cordoned ? 'Uncordon' : 'Cordon'}
          </Button>
        )}
      </Row>

      {actionError?.account === account.name ? (
        <Text tone="danger" size="sm">
          {actionError.message}
        </Text>
      ) : null}

      <AccountStatusCallout account={account} now={now} />

      {account.disabled && !account.isCurrent ? null : (
        <Grid minItemWidth="sm" gap="sm">
          {account.windows.map((window) => (
            <Gauge key={window.id} window={window} now={now} />
          ))}
        </Grid>
      )}

      <ForecastNotes windows={account.windows} now={now} />
    </Box>
  )
}

function PoolBanners({ snapshot }: { snapshot: StatusSnapshot }) {
  const poolNotice = read(poolNoticeAtom)
  return (
    <Stack gap="xs">
      {poolNotice ? (
        <Callout tone={poolNotice.tone} icon="info">
          {poolNotice.text}
        </Callout>
      ) : null}
      {snapshot.draining ? (
        <Callout tone="warning" icon="pause" title="Proxy draining">
          New inference requests receive 503 until undrained while in-flight requests finish.
        </Callout>
      ) : null}
      {snapshot.enabledCount > 0 && snapshot.readyCount === 0 ? (
        <Callout tone="danger" icon="warning" title="Pool exhausted">
          {`All ${snapshot.enabledCount} enabled account(s) are currently unavailable or rate-limited.`}
        </Callout>
      ) : null}
      {snapshot.fleetOutageAt !== null ? (
        <Callout tone="warning" icon="warning" title="Projected fleet outage">
          {`Pool projected to run out ${formatResetTime(snapshot.fleetOutageAt, env.locale)}${
            snapshot.fleetRecoveryAt !== null
              ? `, recovering ${formatResetTime(snapshot.fleetRecoveryAt, env.locale)}`
              : ''
          }.`}
        </Callout>
      ) : null}
    </Stack>
  )
}

function AccountList({ accounts, now }: { accounts: readonly AccountSummary[]; now: number }) {
  return (
    <Stack gap="sm">
      {accounts.map((account) => (
        <AccountCard key={`${account.index}:${account.name}`} account={account} now={now} />
      ))}
    </Stack>
  )
}

function Body({ current }: { current: StatusAnswer | null }) {
  if (current === null) {
    return <Spinner label="Connecting to TeamClaude proxy" />
  }

  if (!current.ok) {
    if (current.kind === 'offline') {
      return (
        <EmptyState
          icon="plug"
          title="TeamClaude proxy is offline"
          description={`Could not reach ${current.proxyUrl}. Start the proxy in a terminal:`}
        >
          <Code block>teamclaude server</Code>
        </EmptyState>
      )
    }

    return (
      <Callout
        tone="danger"
        icon="error"
        title={current.kind === 'auth' ? 'Proxy authentication failed' : 'TeamClaude status error'}
      >
        {current.error}
      </Callout>
    )
  }

  const { snapshot } = current
  if (snapshot.accounts.length === 0) {
    return (
      <EmptyState
        icon="gauge"
        title="No accounts configured"
        description="Add an account with teamclaude login or configure ~/.config/teamclaude.json."
      />
    )
  }

  const providers = Array.from(new Set(snapshot.accounts.map((a) => a.provider)))
  const selected = read(selectedProviderAtom)
  const activeTab = selected === 'all' || providers.includes(selected) ? selected : 'all'

  return (
    <Stack gap="md">
      <PoolBanners snapshot={snapshot} />
      {providers.length > 1 ? (
        <Tabs
          label="Account providers"
          value={activeTab}
          onChange={(val) => set(selectedProviderAtom, val)}
        >
          <Tab value="all" label={`All (${snapshot.accounts.length})`}>
            <AccountList accounts={snapshot.accounts} now={snapshot.fetchedAt} />
          </Tab>
          {providers.map((provider) => {
            const filtered = snapshot.accounts.filter((a) => a.provider === provider)
            return (
              <Tab
                key={provider}
                value={provider}
                label={`${providerLabel(provider)} (${filtered.length})`}
              >
                <AccountList accounts={filtered} now={snapshot.fetchedAt} />
              </Tab>
            )
          })}
        </Tabs>
      ) : (
        <AccountList accounts={snapshot.accounts} now={snapshot.fetchedAt} />
      )}
    </Stack>
  )
}

function Subtitle({ current }: { current: StatusAnswer | null }) {
  if (current === null || !current.ok) return null
  const { snapshot } = current
  const parts = [`${snapshot.readyCount}/${snapshot.accounts.length} ready`]
  if (snapshot.activeSessions > 0) parts.push(`${snapshot.activeSessions} sessions`)
  parts.push(`alert ${percentText(current.alertThresholdPct)}`)
  return (
    <Text muted size="sm">
      Updated <RelativeTime at={snapshot.fetchedAt} /> · {parts.join(' · ')}
    </Text>
  )
}

export default function Panel() {
  const current = read(statusAtom)
  const busy = read(busyAtom)
  const probing = read(probingAtom)
  const online = current !== null && current.ok

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Box gap="none" grow minWidth={0}>
          <Heading>TeamClaude</Heading>
          <Subtitle current={current} />
        </Box>
        <Row gap="xs" align="center">
          <IconButton
            icon="zap"
            label="Probe quotas"
            variant="ghost"
            disabled={!online || busy || probing}
            onPress={runProbe}
          />
          <IconButton
            icon="refresh"
            label="Refresh status"
            variant="ghost"
            disabled={busy || probing}
            onPress={refresh}
          />
        </Row>
      </Row>
      <Body current={current} />
    </Stack>
  )
}
