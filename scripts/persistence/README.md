# Draft storage proofs

This browser proof exercises draft storage in the real app. It does not run in `pnpm verify`.

| Script | What it proves | Runs in CI |
| --- | --- | --- |
| `flip-demo.mjs` | A hosted static demo build opens on IndexedDB only, writes no version 1 keys, sets the marker and survives a reload. | yes |

The runner that characterised the localStorage writer (`pnpm test:persistence`, its loss bands and audits) was removed with that writer on 2026-11-12, as were the rollback and old-reader proofs. The cross-tab UI activation proof (`ui-activation.mjs`, its smoke driver and its tests) was removed on 2026-11-14; it had no package script or CI step. The hidden-tab proof (`native-visibility.mjs` and its `ui-*.mjs` helpers) was removed on 2026-12-25: it clicked a setup screen the app no longer has. Unit tests cover re-reading storage when a tab becomes visible.

The development switch `VITE_PERSISTENCE_HARNESS=idb` and `web-app/src/workspace/harness-workspace.ts` were driven only by that runner. Nothing sets the switch now; they are left in place and can be removed in a separate change.
