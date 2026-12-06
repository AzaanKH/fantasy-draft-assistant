import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeIndexedSession } from './idb-session';
import { openDraftDatabase } from './indexed-db';
import { createDurableWorkspace } from './durable-workspace';
import { RUNNING_MOCK_STORAGE_KEY, type MockSnapshotStorage } from './mock-snapshot';

const identity = { provider: 'sleeper', draftId: '123' } as const;
type Owner = ReturnType<typeof createDurableWorkspace>;
const owners: Owner[] = [];
const memoryStorage = () => {
  const rows = new Map<string, string>();
  return { rows, getItem: (key: string) => rows.get(key) ?? null, setItem: (key: string, value: string) => { rows.set(key, value); },
    removeItem: (key: string) => { rows.delete(key); }, clear: () => { rows.clear(); } };
};
const localStorage = memoryStorage();
beforeEach(() => { vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage })); });
afterEach(() => { for (const owner of owners.splice(0)) owner.dispose(); vi.unstubAllGlobals(); localStorage.clear(); });

/** One page load: a fresh workspace over the same IndexedDB and the same tab's sessionStorage. */
async function load(factory: IDBFactory, mockStorage: MockSnapshotStorage, initialConnection: { provider: 'sleeper'; draftId: string; draftPosition: number | null } | null = null) {
  for (const owner of owners.splice(0)) owner.dispose();
  const report = vi.fn();
  const database = await openDraftDatabase({ factory, decode: decodeIndexedSession, report });
  const workspace = createDurableWorkspace({ database, search: '', initialConnection, resumeConfirmedConnection: true, mockStorage, onError: report });
  owners.push(workspace);
  await workspace.ready;
  return { workspace, database, report };
}
async function runMock(workspace: Owner) {
  await workspace.sendDurable(['setConfig', { totalTeams: 10, totalRounds: 14, myPickPosition: 2 }]);
  await workspace.sendDurable(['setSessionMode', 'mock']);
  await workspace.sendDurable(['setMockSettings', { cpuPickPace: 'fast' }]);
  await workspace.sendDurable(['markPlayerDrafted', 'cpu-one', 'Cpu One', 'RB', 0, 'Team 1', 1, 'cpu']);
  await workspace.sendDurable(['markPlayerDrafted', 'mine', 'Mine', 'WR', 1, 'Team 2', 2]);
  await workspace.sendDurable(['addShortlistedPlayer', 'queued']);
  await workspace.sendDurable(['setMockAutoAdvancePaused', true]);
}

describe('a running mock across a page reload', () => {
  it('comes back in mock mode with its picks, queue, rules, slot and pace', async () => {
    const factory = new IDBFactory(); const tab = memoryStorage();
    const first = await load(factory, tab);
    await runMock(first.workspace);
    const before = first.workspace.draft.getState();

    const { workspace, report } = await load(factory, tab);
    const after = workspace.draft.getState();
    expect(after.sessionMode).toBe('mock');
    expect(after.liveSession).toBeNull();
    expect(after.draftHistory).toEqual(before.draftHistory);
    expect(after.draftHistory.map(pick => pick.source)).toEqual(['cpu', 'manual']);
    expect(after.draftProgress).toEqual(before.draftProgress);
    expect(after.shortlistedPlayerIds).toEqual(['queued']);
    expect(after.config).toEqual(before.config);
    expect(after.config.myPickPosition).toBe(2);
    expect(after.leagueSettings).toEqual(before.leagueSettings);
    expect(after.mockSettings.cpuPickPace).toBe('fast');
    expect(after.mockAutoAdvance).toEqual({ paused: true, settingsOpen: false });
    expect(report).not.toHaveBeenCalled();
    // The restored mock keeps saving: a pick after the reload survives the next one.
    await workspace.sendDurable(['markPlayerDrafted', 'third', 'Third', 'TE', 2, 'Team 3', 3]);
    const again = (await load(factory, tab)).workspace.draft.getState();
    expect(again.draftHistory.map(pick => pick.playerId)).toEqual(['cpu-one', 'mine', 'third']);
  });

  it('stays in setup after Clear and exit, then a reload', async () => {
    const factory = new IDBFactory(); const tab = memoryStorage();
    await runMock((await load(factory, tab)).workspace);
    const { workspace } = await load(factory, tab);
    expect(workspace.draft.getState().sessionMode).toBe('mock');
    await workspace.sendDurable(['resetDraft']);
    await workspace.sendDurable(['setSessionMode', 'setup']);
    expect(tab.rows.has(RUNNING_MOCK_STORAGE_KEY)).toBe(false);

    const after = (await load(factory, tab)).workspace.draft.getState();
    expect(after.sessionMode).toBe('setup');
    expect(after.draftHistory).toEqual([]);
  });

  it('never writes mock picks into the connected draft record and resumes the mock beside it', async () => {
    const factory = new IDBFactory(); const tab = memoryStorage();
    const connection = { ...identity, draftPosition: null };
    const first = await load(factory, tab, connection);
    await runMock(first.workspace);
    expect(await first.database.read(identity)).toBeNull();

    const { workspace, database } = await load(factory, tab, connection);
    expect(workspace.draft.getState().sessionMode).toBe('mock');
    expect(workspace.draft.getState().draftHistory.map(pick => pick.playerId)).toEqual(['cpu-one', 'mine']);
    expect(workspace.connection.getState().connection).toMatchObject(identity);
    expect(await database.read(identity)).toBeNull();
  });

  it('restores a confirmed live draft as live, as before, and drops a mock saved beside it', async () => {
    const factory = new IDBFactory(); const tab = memoryStorage();
    const connection = { ...identity, draftPosition: 3 };
    const first = await load(factory, tab, connection);
    expect(first.workspace.draft.getState().sessionMode).toBe('live');
    await first.workspace.sendDurable(['recordProvisionalPick', { pickNumber: 1, playerId: 'live-player', playerName: 'Live Player',
      position: 'WR', teamIndex: 0, teamName: 'Team 1' }]);
    await first.workspace.sendDurable(['setSessionMode', 'mock']);
    await first.workspace.sendDurable(['markPlayerDrafted', 'mock-player', 'Mock Player', 'RB', 0, 'Team 1']);
    expect(tab.rows.has(RUNNING_MOCK_STORAGE_KEY)).toBe(true);

    const { workspace } = await load(factory, tab, connection);
    const after = workspace.draft.getState();
    expect(after.sessionMode).toBe('live');
    expect(after.liveSession).toEqual(identity);
    expect(after.draftHistory.map(pick => pick.playerId)).toEqual(['live-player']);
    expect(tab.rows.has(RUNNING_MOCK_STORAGE_KEY)).toBe(false);
  });

  it('loads saved data from before running mocks were kept exactly as before', async () => {
    const factory = new IDBFactory(); const tab = memoryStorage();
    const none = (await load(factory, tab)).workspace.draft.getState();
    expect(none.sessionMode).toBe('setup');
    expect(none.draftHistory).toEqual([]);

    // An unreadable copy is dropped rather than half-restored.
    tab.setItem(RUNNING_MOCK_STORAGE_KEY, JSON.stringify({ version: 1, session: { version: 1 }, cpuPicks: [] }));
    const broken = (await load(factory, tab)).workspace.draft.getState();
    expect(broken.sessionMode).toBe('setup');
    expect(tab.rows.has(RUNNING_MOCK_STORAGE_KEY)).toBe(false);

    // A live draft saved before this change still restores as live.
    const connection = { ...identity, draftPosition: 4 };
    await (await load(factory, tab, connection)).workspace.sendDurable(['addShortlistedPlayer', 'kept']);
    const live = (await load(factory, tab, connection)).workspace.draft.getState();
    expect(live.sessionMode).toBe('live');
    expect(live.shortlistedPlayerIds).toEqual(['kept']);
  });
});
