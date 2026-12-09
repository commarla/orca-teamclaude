# orca-teamclaude

An [Orca](https://orca.dev) plugin that monitors and controls a local or remote [`KarpelesLab/teamclaude`](https://github.com/KarpelesLab/teamclaude) (and `teamrouter`) multi-account proxy pool.

## Features

- **Live status bar indicator**: Shows the active account, 5-hour and weekly usage percentages, pool readiness (`ready/total`), draining state, and account errors. Hover to see **all accounts and their quotas** in the tooltip popup, or click it to open the full TeamClaude right-sidebar panel.
- **Sidebar panel**:
  - Multi-provider tabs (`All`, `Claude`, `Codex`, etc.) when your pool spans multiple providers.
  - Per-account cards sorted by `displayOrder`, showing priority, org/provider metadata, active/extra-usage/cordoned/off badges, and usage gauges (5h, 7d, Sonnet, Fable, extra `scopedWeekly` models, monthly backend quotas, API credit/limits).
  - Burn-rate forecast warnings when a window is projected to hit its switch threshold before reset, plus pool exhaustion and fleet outage banners.
  - Controls to enable/disable an account, cordon/uncordon an account, and trigger an on-demand zero-spend quota probe (`POST /teamclaude/probe`).
- **Desktop notifications**: Edge-triggered notifications when the pool is exhausted, an account enters an error state, or an active account crosses its 5h/weekly alert threshold.
- **Zero build step**: Uses Orca's native TypeScript/TSX plugin loader with zero runtime npm dependencies.

## Connection & Settings

By default, the worker discovers your local proxy automatically in this order:
1. `TEAMROUTER_CONFIG` or `TEAMCLAUDE_CONFIG` environment variable
2. `$XDG_CONFIG_HOME/teamrouter.json` (or `~/.config/teamrouter.json`) if present
3. `$XDG_CONFIG_HOME/teamclaude.json` (or `~/.config/teamclaude.json`)
4. Fallback to `http://127.0.0.1:3456` with no API key

In Orca **Settings → Plugins → TeamClaude**, you can optionally override:
- **Proxy URL** (`proxyUrl`): Base URL of a local or remote TeamClaude/TeamRouter proxy.
- **Proxy API key** (`apiKey`): `x-api-key` header override.
- **Poll interval (seconds)** (`pollIntervalSeconds`): Default `30` (range `5–300`).
- **5-hour usage alert (%)** (`usageThreshold`): Optional override for the 5-hour alert threshold.

## Installation & Usage in Orca

1. Start your TeamClaude proxy in a terminal (if not already running):
   ```sh
   teamclaude server
   ```
2. Install directly from GitHub:
   ```sh
   orca plugin install commarla/orca-teamclaude
   ```
   Orca will print the exact re-run command with `--approve <fingerprint>` for the declared capabilities (`notifications:show`, `settings:own`, `storage:own`); run that command to approve and enable it.
3. Or load a local clone for development:
   ```sh
   git clone https://github.com/commarla/orca-teamclaude.git
   orca plugin dev load ./orca-teamclaude
   ```
   *(Confirm with the printed `--approve <fingerprint>` command when prompted.)*
4. Open the panel in Orca (or click the status bar item):
   ```sh
   orca plugin open commarla.teamclaude
   ```
   *(Use `orca plugin open local.teamclaude` if loaded via `dev load`.)*

## Development & Testing

Run Orca's built-in validation, component checks, and test suite from this folder:

```sh
orca plugin types .
orca plugin validate .
orca plugin check .
orca plugin test .
orca plugin inspect .
```
