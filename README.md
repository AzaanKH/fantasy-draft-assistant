# Fantasy Draft Assistant

A local fantasy football draft assistant for Sleeper, Yahoo, and ESPN. Track
picks, compare available players, and see how each choice fits your roster.
A Chrome extension puts the companion beside the provider's draft room.
Submit your picks in the provider's own draft room.

![Draft workspace with a round-by-round board, current pick, recommendation, and player filters](docs/images/draft-workspace.png)

*Screenshots show the current interface with fictional players and a fixed demo draft.*

## What it does

- **Draft workspace.** Follow the snake draft board, search the player pool, keep a shortlist, and track your roster.
- **Draft decisions.** Compare three decision lenses. Ranked Fit, the default, follows expert rankings among players who keep a legal roster possible. Best Pick also weighs league value, roster fit, and draft timing. Best Player follows the rankings alone. A separate Best Value list shows actionable Sleeper market discounts. Explanations cover positional depth, tiers, and the chance a player lasts until your next pick.
- **Assistant.** Inspect a recommendation, compare alternatives, ask whether you can wait, and review roster needs. Its answers come from the app's ranking and draft calculations.
- **Live sync.** Connect a provider draft by URL or ID. Sleeper and Yahoo use the local server; ESPN uses observations from your signed-in browser tab.
- **Mock drafts and recovery.** Practice locally. During a live sync outage, record provisional picks and reconcile them when the provider returns.
- **Data readiness.** Missing or stale core inputs block live recommendations. Optional signals can become unavailable without blocking the draft.

![Assistant analyzing whether a player can wait until the next pick, with a side-by-side alternative and ranked player pool](docs/images/assistant.png)

## Get started

Requires Node 22.18+, pnpm 9.15.0, and Chrome or Chromium for the extension.
Run these commands from the repository root:

```bash
pnpm install --frozen-lockfile
pnpm dev:live
```

If you have FantasyPros API credentials, first copy `.env.example` to
`.env.local` and set `FANTASYPROS_API_KEY`. The
[data catalog](docs/reference/data-catalog.md) lists every input and its source.

`pnpm dev:live` refreshes Sleeper and FantasyPros inputs, rebuilds player
identities, validates Core Draft Data, and updates local reports before starting
all development services. Open [localhost:3000](http://localhost:3000), choose
**Connect draft**, and enter the provider draft URL or ID. Confirm your slot,
scoring, roster settings, and keepers against the connected draft.

For development with cached inputs, run `pnpm dev`. It checks the local data
without refreshing source snapshots. FantasyPros, sportsbook, and league files
stay local and are not in the repository; a fresh clone can run
`pnpm data:demo:install` to fill `data/` with the publishable demo dataset.
Always run the live preflight before drafting.

## CLI

Build with `pnpm build:cli`, then run `pnpm --silent draft --help`. The CLI covers
session discovery, readiness, rosters, player search, recommendations, comparison,
waiting analysis, an NDJSON watch stream, and offline replay of exported sessions.
Advice uses the same calculations and readiness gates as the app. Connected
commands use the running local server and its pairing token. See the
[CLI command reference](docs/reference/cli-commands.md).

## Chrome extension

1. With the development watchers running, open `chrome://extensions` and enable Developer Mode.
2. Choose **Load unpacked** and select `extension/dist`.
3. Run `pnpm sync:pair`, open the extension's **Options**, and paste the displayed token to pair it with the local server.
4. Open the provider draft room, then open the extension side panel.
5. After rebuilding or reloading the extension, refresh the provider tab. For ESPN, the observer must start before the page opens its live draft connection.

If the panel shows an old draft, reload the extension, refresh the provider
tab, and reopen the panel. ESPN needs the signed-in draft tab to stay open.
The extension sends sanitized draft state without forwarding account credentials.

## Provider support and current limits

| Provider | Connection | Requirement |
| --- | --- | --- |
| Sleeper | Local server polling | Connect the draft and verify its live settings. The Primary League is the current acceptance profile. |
| Yahoo | Local server polling | Public-read endpoints must expose the draft. Provider changes may require adapter updates. |
| ESPN | Chrome extension observations | Keep the signed-in draft tab open and pair the extension with the local server. |

The server keeps canonical draft snapshots in memory. Both local services bind
to loopback, and API requests require a pairing token.

## Development

```bash
pnpm test                 # Local fixture and mock-based suites
pnpm verify               # Type checks, lint, tests, and builds
pnpm browser:gate         # Visual fixtures and a draft flow in headless Chromium
pnpm draft:readiness      # Current data blockers
```

Code checks do not refresh live data or establish live draft readiness.
See [AGENTS.md](AGENTS.md) for contributor instructions.

## Workspace

| Directory | Responsibility |
| --- | --- |
| `web-app/` | React, Vite, TanStack Query, and Zustand draft interface. |
| `extension/` | Provider-tab detection, ESPN observation, pairing options, and companion panel. |
| `server/` | Local provider adapters, canonical draft snapshots, and SSE updates on port 3001. |
| `shared/` | Domain types, input validation, and the shared sync engine. |
| `scripts/` | Data refreshes, modeling, reports, and release checks. |
| `cli/` | Authenticated terminal reads, draft advice, and NDJSON updates. |
| `data/` | Local source snapshots, league configuration, and generated evidence; licensed and league files are gitignored. |
| `demo-data/` | Publishable FantasyPros-free data with real players, used by CI and the demo. |
| `docs/` | Generated reference, design system, and generated model and preparation reports. |

Vite serves an explicit allowlist of browser data from `data/` during development
and copies those files into production builds. Private league history stays
behind the local API. Local audit files and scratch notes are ignored.

## Further reading

| Task | Guide |
| --- | --- |
| Look up CLI commands and output fields | [CLI commands](docs/reference/cli-commands.md) |
| Trace data inputs and generated artifacts | [Data catalog](docs/reference/data-catalog.md) |
| Review preparation evidence | [Draft prep report](docs/draft-prep-report.md), [decision experiments](docs/primary-league-experiments.md) |

The acceptance profile lives in Primary League settings (`data/primary-league-settings.json`)
and the keeper list (`data/league-history/current-keepers.json`). Verify both
against the connected provider before use.
