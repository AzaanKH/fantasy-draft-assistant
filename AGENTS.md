# Project instructions

Draft-day companion for one private fantasy football keeper league. pnpm workspaces: `shared` (domain), `web-app`, `cli`, `server`, `extension`, `scripts`.

- Check a change with the affected workspace's tests (`pnpm --filter <workspace> test <file>`). Run `pnpm verify` (typecheck, lint, all tests, build) only when a change spans packages. Lint and test failures name their own fix.
- Effect 4 only (`effect@^4`): use https://effect.website/docs/v4/. Effect 3 examples do not apply.
- Tests are offline. Do not run live provider refreshes (`pnpm dev:live`, `refresh:*`) or use provider credentials unless the task needs them.
- Before UI work, read the canvas in taste/fantasy-draft: its :root values, header rules and the pieces of the kinds the work needs.
