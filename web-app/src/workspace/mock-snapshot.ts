import { decodeRunningMockSnapshot } from '@fantasy-draft/shared/catalog';
import type { DraftState } from '@/stores/draft/types';
import { sessionFromState } from './draft-reducer';
import { decodeIndexedSession } from './idb-session';

/**
 * A running mock lives only in this tab's memory and is never written to the IndexedDB draft records, which hold
 * live drafts by provider identity. This sessionStorage copy lets the mock survive a reload of the same tab
 * (pull-to-refresh, a phone evicting a background tab) while other tabs keep their own mocks, as before.
 */
export const RUNNING_MOCK_STORAGE_KEY = 'fantasy-draft-running-mock-v1';
export type MockSnapshotStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Snapshot = Pick<DraftState, 'config' | 'leagueSettings' | 'draftProgress' | 'draftHistory' | 'shortlistedPlayerIds' |
  'preloadedKeepers' | 'keepersInitialized' | 'decisionLens' | 'mockSettings'> & { readonly paused: boolean };

// The session codec needs an identity; this one only labels the tab-local copy and never reaches liveSession or IndexedDB.
const SNAPSHOT_IDENTITY = { provider: 'sleeper', draftId: 'running-mock' } as const;

export function sessionTabStorage(): MockSnapshotStorage | null {
  try { return typeof window !== 'undefined' && 'sessionStorage' in window ? window.sessionStorage : null; } catch { return null; }
}

/** The saved mock, or null when there is none or it no longer decodes (the unusable copy is dropped). */
export function readMockSnapshot(storage: MockSnapshotStorage | null): Snapshot | null {
  if (!storage) return null;
  try {
    const text = storage.getItem(RUNNING_MOCK_STORAGE_KEY);
    if (text === null) return null;
    const value = decodeRunningMockSnapshot(JSON.parse(text));
    const session = decodeIndexedSession(value.session);
    const cpuPicks = new Set(value.cpuPicks);
    return { config: session.config, leagueSettings: session.leagueSettings, draftProgress: session.draftProgress,
      draftHistory: session.draftHistory.map(pick => pick.source === 'manual' && cpuPicks.has(pick.pickNumber) ? { ...pick, source: 'cpu' } : pick),
      shortlistedPlayerIds: session.shortlistedPlayerIds, preloadedKeepers: session.preloadedKeepers,
      keepersInitialized: session.keepersInitialized, decisionLens: session.decisionLens,
      mockSettings: { randomness: value.mockSettings.randomness, seed: value.mockSettings.seed,
        survivalIterations: value.mockSettings.survivalIterations, cpuPickPace: value.mockSettings.cpuPickPace }, paused: value.paused };
  } catch {
    clearMockSnapshot(storage);
    return null;
  }
}

function writeMockSnapshot(storage: MockSnapshotStorage | null, state: DraftState): void {
  // The session codec reads saved live drafts, which never hold CPU picks, so those travel as manual picks plus a list.
  const draftHistory = state.draftHistory.map(pick => pick.source === 'cpu' ? { ...pick, source: 'manual' as const } : pick);
  // A full or blocked sessionStorage only costs reload survival; the mock keeps running in memory.
  try {
    storage?.setItem(RUNNING_MOCK_STORAGE_KEY, JSON.stringify({ version: 1,
      session: sessionFromState({ ...state, draftHistory, unresolvedProviderPicks: [], manualContinuityBaselineAt: null, lastConfirmedSyncAt: null,
        lastConfirmedPickNumber: 0 }, SNAPSHOT_IDENTITY, 0),
      cpuPicks: state.draftHistory.filter(pick => pick.source === 'cpu').map(pick => pick.pickNumber),
      mockSettings: state.mockSettings, paused: state.mockAutoAdvance.paused }));
  } catch { /* See above. */ }
}

export function clearMockSnapshot(storage: MockSnapshotStorage | null): void {
  try { storage?.removeItem(RUNNING_MOCK_STORAGE_KEY); } catch { /* Nothing more to clear. */ }
}

/** Mirrors the running mock into storage and drops the copy once the tab leaves mock mode. Returns the unsubscribe. */
export function mirrorRunningMock(store: { getState(): DraftState; subscribe(listener: (state: DraftState) => void): () => void },
  storage: MockSnapshotStorage | null, saved: boolean): () => void {
  let written: DraftState | null = null;
  let stored = saved;
  const changed = (state: DraftState): boolean => written === null || state.config !== written.config ||
    state.leagueSettings !== written.leagueSettings || state.draftProgress !== written.draftProgress ||
    state.draftHistory !== written.draftHistory || state.shortlistedPlayerIds !== written.shortlistedPlayerIds ||
    state.preloadedKeepers !== written.preloadedKeepers || state.keepersInitialized !== written.keepersInitialized ||
    state.decisionLens !== written.decisionLens || state.mockSettings !== written.mockSettings ||
    state.mockAutoAdvance.paused !== written.mockAutoAdvance.paused;
  const sync = (state: DraftState): void => {
    if (state.sessionMode !== 'mock') {
      written = null;
      if (stored) { clearMockSnapshot(storage); stored = false; }
      return;
    }
    if (!changed(state)) return;
    writeMockSnapshot(storage, state);
    written = state; stored = true;
  };
  sync(store.getState());
  return store.subscribe(sync);
}
