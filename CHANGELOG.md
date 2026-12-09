# Changelog

## 0.1.0

Initial public release of **orca-teamclaude**.

- **Status bar & all-accounts hover popup**: Displays active account, 5-hour/weekly usage, pool readiness (`ready/total`), draining indicator, and error count. Hovering shows all accounts in the pool with active markers (`★`), state tags (`OFF`, `ERR`, `CRD`, `LIM`, `OUT`), and progressive name compaction within Orca's 256-character limit; clicking opens the TeamClaude sidebar panel.
- **Right-sidebar panel**: Multi-provider tabs (`All`, `Claude`, `Codex`, etc.), pool exhaustion / draining / fleet-outage banners, account cards sorted by `displayOrder`, responsive quota gauges (5h, 7d, Sonnet, Fable, `scopedWeekly`, backend monthly, and API credit/token/request fallbacks), reset countdowns, and burn-rate forecast warnings.
- **Account controls**: Enable/disable switch (`POST /teamclaude/disable`), cordon/uncordon toggle (`POST /teamclaude/account-cordon`), on-demand quota probe (`POST /teamclaude/probe`), and manual refresh.
- **Desktop notifications**: Edge-triggered, deduplicated alerts (persisted in `orca.storage`) for pool exhaustion, account errors, and threshold crossings.
- **Zero-config discovery**: Auto-discovers `TEAMROUTER_CONFIG`, `TEAMCLAUDE_CONFIG`, `~/.config/teamrouter.json`, and `~/.config/teamclaude.json`, with Orca settings overrides (`proxyUrl`, `apiKey`, `pollIntervalSeconds`, `usageThreshold`).
