import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { createDraftStore } from '@/stores/draftStore';
type DraftStoreState = ReturnType<ReturnType<typeof createDraftStore>['getState']>;
import { useKeeperPreload } from './useKeeperPreload';
import { clampName, MAX_PLAYER_NAME_LENGTH } from '@fantasy-draft/shared/units';
import type { Player } from '@fantasy-draft/shared/league';

let state: DraftStoreState;
vi.mock('@/workspace/WorkspaceProvider', () => ({ useDraftState: (select: (value: DraftStoreState) => unknown) => select(state), useWorkspace: () => ({}) }));

const fixture = vi.hoisted(() => ({ season: 2026, keepers: [] as unknown[] }));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({
  data: { season: fixture.season, updatedAt: '2026-09-01', keepers: fixture.keepers },
  isLoading: false, isError: false, error: null,
}) }));
afterEach(() => { vi.useRealTimers(); fixture.keepers = []; });

it.each([
  ['2027-02-28T23:59:59.999Z', 2026],
  ['2027-03-01T00:00:00.000Z', 2027],
])('accepts confirmed keeper supply for the NFL season at %s', (timestamp, season) => {
  vi.useFakeTimers({ now: Date.parse(timestamp) });
  fixture.season = season;
  const store = createDraftStore();
  state = { ...store.getState(), config: { ...store.getState().config, totalTeams: 0 }, keepersInitialized: true, preloadedKeepers: [] };
  let ready = false;
  function Probe() { ready = useKeeperPreload([], false).isMockReady; return null; }
  renderToStaticMarkup(createElement(Probe));
  expect(ready).toBe(true);
});

it('leaves a keeper with a clamped name unresolved instead of joining it to a same-prefix player', () => {
  const alice = clampName(`${'x'.repeat(79)} Alice`, MAX_PLAYER_NAME_LENGTH);
  const bob = clampName(`${'x'.repeat(79)} Bob`, MAX_PLAYER_NAME_LENGTH);
  fixture.keepers = [{ playerName: bob, position: 'WR', team: 1, round: 3 }];
  const store = createDraftStore();
  state = { ...store.getState(), keepersInitialized: true, preloadedKeepers: [] };
  const players = [{ id: 'a', name: alice, position: 'WR' }] as Player[];
  let unresolved: readonly string[] = [];
  let resolvedCount = -1;
  function Probe() {
    const status = useKeeperPreload(players, false);
    unresolved = status.unresolvedNames;
    resolvedCount = status.resolvedCount;
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  expect(resolvedCount).toBe(0);
  expect(unresolved).toEqual([bob]);
});
