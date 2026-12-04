# Project instructions

Draft-day companion for one private fantasy football keeper league. pnpm workspaces: `shared` (domain), `web-app`, `cli`, `server`, `extension`, `scripts`.

- `pnpm verify` is the full gate (typecheck, lint, tests, build). Lint and test failures name their own fix.
- Effect 4 only (`effect@^4`): use https://effect.website/docs/v4/. Effect 3 examples do not apply.
- Tests are offline. Do not run live provider refreshes (`pnpm dev:live`, `refresh:*`) or use provider credentials unless the task needs them.
