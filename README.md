# orca-teamclaude

An [Orca](https://orca.dev) plugin to monitor and control a local or remote [`KarpelesLab/teamclaude`](https://github.com/KarpelesLab/teamclaude) (**TeamClaude** / **TeamRouter**) multi-account proxy pool directly from Orca's status bar and sidebar.

- **Orca:** `>= 1.4.248`
- **License:** [MIT](./LICENSE)
- **Dependencies:** Zero runtime npm dependencies (uses Orca's built-in TypeScript/TSX loader)

---

## Features

### Status Bar & All-Accounts Hover Popup
- Shows the currently active account, its 5-hour and weekly utilization, pool readiness (`ready/total`), draining indicator, and account error count (`! N err`).
- **Hover tooltip popup** lists **every account in the pool** with its quotas and state tags (`★` active, `OFF` disabled, `ERR` error/credential rejected, `CRD` cordoned, `LIM` rate-limited, `OUT` unavailable). When a fleet has many accounts or long emails, shared domains and prefixes are progressively compacted so everything fits cleanly within Orca's 256-character tooltip limit.
- **Click the status bar item** to open the full TeamClaude panel in Orca's right sidebar.

### Sidebar Panel
- **Pool banners:** Highlights proxy draining (`503` to new requests), pool exhaustion (`0/N` ready), projected fleet-wide outages (`fleetForecast`), and quota probe feedback.
- **Multi-provider tabs:** Automatically renders `All`, `Claude`, `Codex`, etc. tabs whenever your pool spans multiple providers.
- **Account cards** (sorted by `displayOrder`, keeping priority order):
  - Displays priority (`P0`, `P1`, ...), organization, provider/type, active sessions, and status badges (`Active`, `Extra usage`, `Cordoned`, `Off`).
  - **Responsive usage gauges** with countdown timers (`in Xh Ym`) for 5-hour (`5h`), 7-day (`Week`), Sonnet, Fable, extra `scopedWeekly` models, monthly backend limits, and API credit/token/request fallbacks. Over-100% extra-usage percentages are shown accurately while progress bars clamp to `0–100%`.
  - **Burn-rate warnings** when a window is projected to hit its `switchThreshold` before its scheduled reset.
  - **Live controls:** Toggle an account on/off (`Switch`), `Cordon`/`Uncordon` an account from new sessions, run a zero-spend quota probe (`Probe quotas`), or manually `Refresh status`.

### Desktop Notifications
- Sends deduplicated, edge-triggered desktop notifications (with state persisted across restarts in plugin storage) when:
  - All enabled accounts become unavailable (**pool exhausted**).
  - An account enters an `error` or credential-rejected state.
  - An active account reaches its 5-hour or weekly alert threshold (or your custom `usageThreshold` override).

---

## Requirements

- [Orca](https://orca.dev) `1.4.248` or newer
- [`KarpelesLab/teamclaude`](https://github.com/KarpelesLab/teamclaude) (`teamclaude` / `teamrouter`) running locally or reachable over HTTP

---

## Installation

1. Start your TeamClaude proxy in a terminal (if it is not already running):
   ```sh
   teamclaude server
   ```
2. **Via Orca Community Marketplace (recommended once indexed):**
   - Check the live listing status at [orca.dev/plugins/commarla/orca-teamclaude](https://orca.dev/plugins/commarla/orca-teamclaude).
   - In Orca, open **Settings → Plugins → Add marketplace**, add `https://github.com/stablyai/orca-community-plugins.git` (ref `main`), search for **TeamClaude**, and click **Install**.
3. **Or install directly from GitHub via CLI:**
   ```sh
   orca plugin install commarla/orca-teamclaude
   # Or pin a specific release tag:
   orca plugin install commarla/orca-teamclaude@v0.1.0
   ```
   Orca prints the exact re-run command with `--approve <fingerprint>` for the declared worker capabilities; run that command to approve and enable the plugin.
4. **Or load a local clone for development:**
   ```sh
   git clone https://github.com/commarla/orca-teamclaude.git
   orca plugin dev load ./orca-teamclaude
   ```
   *(Confirm with the printed `--approve <fingerprint>` command when prompted.)*
5. Open the panel by clicking the **TeamClaude** item in Orca's bottom status bar, or via CLI:
   ```sh
   orca plugin open commarla.teamclaude
   ```
   *(Use `orca plugin open local.teamclaude` if loaded with `orca plugin dev load`.)*

---

## Configuration & Proxy Discovery

With default settings, the worker automatically discovers your TeamClaude / TeamRouter proxy in this order:

1. `TEAMROUTER_CONFIG` environment variable
2. `TEAMCLAUDE_CONFIG` environment variable
3. `$XDG_CONFIG_HOME/teamrouter.json` (or `~/.config/teamrouter.json`) if present
4. `$XDG_CONFIG_HOME/teamclaude.json` (or `~/.config/teamclaude.json`)
5. Fallback to `http://127.0.0.1:3456` with no API key

To override discovery (for example, to monitor a remote proxy), configure the plugin under **Orca Settings → Plugins → TeamClaude**:

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `proxyUrl` | `string` | *(auto-discovered)* | Base URL of the TeamClaude / TeamRouter proxy (e.g. `http://127.0.0.1:3456`). |
| `apiKey` | `string` | *(auto-discovered)* | Optional `x-api-key` override when connecting to a remote proxy. |
| `pollIntervalSeconds` | `integer` (`5–300`) | `30` | Status polling interval in seconds. |
| `usageThreshold` | `integer` (`1–100`) | *(unset)* | Optional 5-hour alert percentage override. When unset, alerts follow TeamClaude's configured `switchThreshold`. |

---

## How It Works & Security

### Proxy Endpoints Used
The worker talks exclusively to TeamClaude's control plane on your configured `proxyUrl`:
- `GET /teamclaude/status` — Reads fleet status, active accounts, quota windows, forecasts, and drain state.
- `POST /teamclaude/disable` — Enables or disables an account from the panel switch.
- `POST /teamclaude/account-cordon` — Cordons or uncordons an account from the panel button.
- `POST /teamclaude/probe` — Triggers a zero-spend quota probe when clicking **Probe quotas**.

> **Privacy note:** The plugin never reads, stores, or transmits your Claude/Codex OAuth tokens or upstream Anthropic API keys. When reading your local config file, it extracts only `proxy.host`, `proxy.port`, and `proxy.apiKey` to authenticate requests to your own proxy.

### Execution Profile & Capabilities
The plugin uses Orca's `trusted-worker` profile (required to read your local proxy config, poll localhost HTTP, update the status bar, and handle click commands) and requests only:
- `notifications:show` — Display quota and account-error alerts.
- `settings:own` — Read plugin settings configured in Orca.
- `storage:own` — Persist deduplicated alert state across restarts.

---

## Development & Project Structure

```text
orca-teamclaude/
├── orca-plugin.json           # Plugin manifest (v2), panel, command, status bar & settings
├── tsconfig.json              # Extends .orca/types/tsconfig.json
├── src/
│   ├── config.ts              # TeamClaude/TeamRouter config & connection discovery
│   ├── protocol.ts            # Shared Panel <-> Worker request & event types
│   ├── teamclaude-client.ts   # HTTP client & /teamclaude/status payload parser
│   ├── usage.ts               # Gauges, status bar & all-accounts tooltip formatting, alerts
│   ├── worker.ts              # Background polling worker, commands & panel handlers
│   ├── panel.tsx              # Orca components sidebar UI
│   ├── fixtures.ts            # Realistic mock payloads for checks and tests
│   ├── panel.check.ts         # Scenarios for `orca plugin check`
│   └── *.test.ts(x)           # Unit & integration tests (`orca/testing`)
└── LICENSE
```

### Verification Commands

Run Orca's built-in tooling from the repository root:

```sh
orca plugin types .      # Generate .orca/types TypeScript definitions
orca plugin validate .   # Validate manifest, schemas, and engine requirements
orca plugin check .      # Render all panel scenarios in src/panel.check.ts
orca plugin test .       # Run all unit/worker/panel tests
orca plugin inspect .    # Inspect capabilities, contributions, and content hash
orca plugin dev watch .  # Live-reload during development
```

---

## License

[MIT](./LICENSE)
