# Workspace gates

Run `pnpm verify` for type checking, lint, tests, and builds. Install the local demo fixtures with `pnpm data:demo:install` in a fresh checkout.

`eslint.config.js` owns lint policy. `vitest.config.js` owns test projects and the shared `restoreMocks`, `unstubGlobals`, and `unstubEnvs` policy. `gate-workspaces.js` records the package environments. Browser and extension globals, React hooks, and Node test relaxations remain separate config blocks.

`pnpm lint` checks generated documentation drift, tracked-tree leaks and tracked-data policy, then checks every package selected by `pnpm-workspace.yaml` for `lint`, `typecheck`, `test`, and `build` scripts. It also checks effective ESLint coverage and test discovery. Add a new workspace to `gate-workspaces.js` and supply all four scripts. Each lint command must execute `node ../scripts/lint.mjs <workspace>` directly or through `pnpm [exec] node` with the expected workspace. Echo stubs, shell combinations and mismatched workspaces fail.

Package commands still work, for example `pnpm --filter @fantasy-draft/cli lint` and `pnpm --filter extension test`. Each command checks only that workspace.

## Source and built package resolution

TypeScript, Vite, Vitest, and the package scripts that use tsx select `@fantasy-draft/source`. Consumers read the selected `shared/src/<subpath>/index.ts` even when `shared/dist` is absent or stale. For an ad hoc tsx command, pass `--conditions=@fantasy-draft/source`.

`pnpm test` runs ordinary suites without a build. The shared package contract tests deliberately use plain Node and the published declarations. `pnpm build` runs them after all builds through `pnpm test:contracts`. Run `pnpm test:contracts` directly only after building shared.

Server and scripts builds use separate TypeScript configs with the source condition disabled, so emitted Node imports still resolve the built shared package. Shared build forces emission to recover when dist was deleted but TypeScript's incremental metadata remains.

## Existing lint violations

`eslint-baseline.json` records occurrence fingerprints by source file and rule, with a reason for each entry. Fingerprints hash the diagnostic identity, its source range and enclosing declaration names from the TypeScript AST without line numbers; duplicates retain their multiplicity. `scripts/lint.mjs` checks each workspace with the root ESLint config, compares those occurrence multisets, and reports ordinary lint errors. The root command keeps pnpm's parallel workspace scheduling. The baseline covers existing JSON casts, cross-package imports including the CLI's web-app alias, and exported functions without boundary annotations. Tests keep their existing fixture relaxations and do not use these production baselines.

When you remove a violation, remove its occurrence from the baseline entry. Deleted and renamed files also require updates. A new occurrence in any file or rule fails, even if another occurrence disappears. Accepted occurrences remain hidden when another rule or file fails. If identical fingerprints exceed their allowance, every ambiguous occurrence stays visible. Agent-rule and blanket suppression comments require a written `-- reason`, even when ESLint suppresses the diagnostic. Fix the new violation. Decode external JSON with a shared decoder and import packages through public exports.

Rules, baseline policy and config scopes: [reference/lint-rules.md](reference/lint-rules.md).

For production visual mocks, inject a transport through `HttpOptions` instead of replacing `window.fetch`.

Name position groups from `@fantasy-draft/shared/league` (`POSITIONS`, `OFFENSIVE_POSITIONS`, `KICKER_DEFENSE_POSITIONS`, `FLEX_GROUPS`). Read FLEX eligibility from the league's roster requirements with `isFlexEligible`, so superflex leagues admit QBs. Build SQL position lists with `sqlPositionList`. The league bonus rule has one TypeScript source and a generated DuckDB expression, `leagueScoringAdjustmentSql`; `scripts/src/model/league-scoring-sql.test.ts` checks that both agree on a fixed corpus.

`@fantasy-draft/shared/units` brands `Probability` (0 to 1), `Percent` (0 to 100), `Rank` (1 is best) and `Vor`. They are numbers at runtime, but TypeScript rejects mixing them and rejects an unbranded number where a unit is expected. Create them with `asProbability`, `asPercent`, `asRank` or `asVor` where decoded data becomes domain data, such as `mergePlayerData`, and show a probability as a percent with `toWholePercent`. Readiness minimums live in `READINESS_MINIMUMS` from `@fantasy-draft/shared/catalog`; the browser check, the CLI readiness report and the data-quality script read them.

Domain code takes a `now` value or a `Clock` from `@fantasy-draft/shared/units`, defaulting to `systemClock`. `currentSeason(clock)` in `@fantasy-draft/shared/league` gives the UTC calendar season. The web app's `useNow` reads `systemClock`.

`agent/no-pill-shape` and `agent/no-accent-stripe` cover web-app and extension production source under the same ratchet: TSX class strings, and CSS through a text-only parser, which is why `scripts/lint.mjs` includes `.css` files. [docs/design-system/README.md](design-system/README.md#banned-decorations) lists what they reject and what stays valid.

Run `node scripts/probe-agent-gates.mjs` to check all new rules against a scratch source file. Run `node scripts/probe-workspace-gates.mjs` to check missing scripts and missing config coverage. After building shared, `node scripts/probe-source-condition.mjs` checks that a temporary shared signature change fails consumer typecheck without rebuilding dist. The probes restore their inputs and remove their scratch files. Run `node scripts/probe-agent-gates.mjs --replay` to replay the native fetch check against `a4696c0^:server/src/sync-server.ts` and global, computed, and alias fixtures without making requests.

Import shared contracts through exact subpaths: `/league` for players, positions, scoring and rosters; `/draft` for draft order and recommendations; `/catalog` for data and readiness; `/sync` for provider sync and draft URLs; `/units` for limits; `/node` for local process configuration; `/http` for HTTP requests. The `/http` entry point and its dependencies stay Effect-free; the built package contract checks this under plain Node. The bare `@fantasy-draft/shared` root and temporary `/draft-url` path are not exported. See the generated rule table above for closed-import checks.

## HTTP requests

`http.json(url, decode, policy, options)` and `http.events(url, decode, policy, options)` require a decoder from unknown JSON to the caller's value. `http.text` and `http.bytes` handle non-JSON bodies. Every policy supplies `timeoutMs`, `retries` and `retryAfter`. The timeout covers headers and body per attempt. Events also require `idleMs` and `maxEventBytes`. The idle deadline pauses while the consumer processes a yielded event and resets when the consumer pulls again. Incomplete frames and comments do not reset it. Caller abort remains active during consumer processing. Their owner cancels the stream on consumer return.

The runner retries 429 and 503 by default when the explicit retry count permits it. The default backoff is 1,500 ms times the retry number. Retry-After accepts seconds and HTTP dates, keeps the existing 500 ms minimum, and stops rather than retrying early when the requested delay exceeds the default 10,000 ms limit. Retries add positive jitter below 10% of the delay, capped at 250 ms. Options allow injected fetch, time and randomness for tests. Caller abort cancels body reads and retry waits. `HttpError` distinguishes timeout, abort, network, status, invalid JSON and invalid stream failures, and strips credentials, query and fragment from its URL.

## Best Pick regression gate

The recommendation backtest needs private league data, so CI checks its
committed result instead. `scripts/src/best-pick-backtest-gate.test.ts` runs in
`pnpm test` (and so `pnpm verify`) against two blocks in
[recommendation-backtest.md](recommendation-backtest.md): the gate block that
`pnpm model:backtest` writes and the accepted baseline block. It fails when
either block is missing, when the recommendation entry point, Best Pick policy
or any shared/src module they reach through runtime imports no longer match the
gate block's hash, when the gate block does not cover the 2022–2025 folds with
the baseline's draft pick numbers, or
when Best Pick's margin over roster-aware ECR is more than 25 VOR or 1 average
regret worse than the baseline's. The hash walk follows static
imports, re-exports and string-literal dynamic `import()` calls (type-only
imports emit no code and are skipped), resolving relative specifiers and
`@fantasy-draft/shared/<subpath>` self-imports through the `@fantasy-draft/source`
condition of `shared/package.json` `exports`. An import it cannot resolve to a
shared/src file, an import of another workspace package, or a dynamic `import()`
with a computed specifier makes `pnpm model:backtest` exit non-zero without
writing the report. The backtest hashes the sources before the replay and again
before writing, and refuses to write if they differ. After a policy change, run
`pnpm model:backtest` in the real-data checkout and commit the regenerated
report. A replay that cannot be recorded (a missing fold, Best Pick and ECR
scored on different picks, or picks that differ from the baseline's) exits
non-zero without writing the report. Regeneration never moves the baseline; accepting a new one is an
explicit `pnpm model:backtest:accept-best-pick` whose diff is reviewed with the
change. The tolerance lives in `scripts/src/best-pick-backtest-gate.ts`.

## Repository content and emitted bundles

Leak scan, tracked-file limits, PR size and bundle checks: [reference/repository-policy.md](reference/repository-policy.md).

The `no-node-in-browser-bundle` Vite plugin in `scripts/no-node-in-browser-bundle.ts` fails web-app and extension builds, their dev servers and their worker builds when a module or asset resolves into `server/` or `shared/src/node` after symlinks, query suffixes and `/@fs/` prefixes are removed. It checks every loaded module, the final module graph, emitted asset origins and inlined data URLs, so `?raw` imports, `import.meta.glob`, template-literal imports and `new URL` assets all fail. `agent/no-node-in-browser` reports imports that TypeScript resolves earlier, in the editor and lint; the build is the gate.
