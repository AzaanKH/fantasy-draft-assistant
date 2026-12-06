import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeIndexedSession } from './idb-session';
import { openDraftDatabase } from './indexed-db';
import { DRAFT_SYNC_STORAGE_KEY, getDraftSyncSearch, readStoredConnection, type PersistedDraftSyncConnection } from './connection-hints';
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
async function load(factory: IDBFactory, mockStorage: MockSnapshotStorage, initialConnection: PersistedDraftSyncConnection | null = null) {
  for (const owner of owners.splice(0)) owner.dispose();
  const report = vi.fn();
  const database = await openDraftDatabase({ factory, decode: decodeIndexedSession, report });
  const workspace = createDurableWorkspace({ database, search: '', initialConnection, resumeConfirmedConnection: true, mockStorage, onError: report });
  owners.push(workspace);
  await workspace.ready;
  return { workspace, database, report };
}
/** A real page reload: the address bar the app last wrote and the connection it last stored, nothing carried in memory. */
async function reload(factory: IDBFactory, mockStorage: MockSnapshotStorage, previous: Owner) {
  const search = getDraftSyncSearch('', previous.connection.getState().connection);
  for (const owner of owners.splice(0)) owner.dispose();
  const database = await openDraftDatabase({ factory, decode: decodeIndexedSession, report: vi.fn() });
  const workspace = createDurableWorkspace({ database, search, initialConnection: readStoredConnection(), resumeConfirmedConnection: true, mockStorage });
  owners.push(workspace);
  await workspace.ready;
  return { workspace, database, search };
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

  it('resumes a mock started beside an unconfirmed connection when the reload carries the page URL and stored connection', async () => {
    const factory = new IDBFactory(); const tab = memoryStorage();
    localStorage.setItem(DRAFT_SYNC_STORAGE_KEY, JSON.stringify({ ...identity, draftPosition: null }));
    const first = await load(factory, tab, readStoredConnection());
    await first.workspace.sendDurable(['setConfig', { totalTeams: 10, totalRounds: 14, myPickPosition: 5 }]);
    await first.workspace.sendDurable(['setSessionMode', 'mock']);
    await first.workspace.sendDurable(['markPlayerDrafted', 'mine', 'Mine', 'WR', 4, 'Team 5', 5]);
    // The mock's slot is not a live slot confirmation, so it never reaches the address bar or the stored connection.
    expect(first.workspace.connection.getState().connection).toEqual({ ...identity, draftPosition: null });

    const { workspace, database, search } = await reload(factory, tab, first.workspace);
    expect(search).not.toContain('position=');
    expect(readStoredConnection()).toEqual({ ...identity, draftPosition: null });
    const after = workspace.draft.getState();
    expect(after.sessionMode).toBe('mock');
    expect(after.config.myPickPosition).toBe(5);
    expect(after.draftHistory.map(pick => pick.playerId)).toEqual(['mine']);
    expect(tab.rows.has(RUNNING_MOCK_STORAGE_KEY)).toBe(true);
    expect(await database.read(identity)).toBeNull();

    // Leaving the mock keeps the connection unconfirmed; confirming a slot still opens the live draft.
    await workspace.sendDurable(['setSessionMode', 'setup']);
    const back = (await reload(factory, tab, workspace)).workspace;
    expect(back.draft.getState().sessionMode).toBe('setup');
    expect(back.connection.getState().connection).toEqual({ ...identity, draftPosition: null });
    await back.sendDurable(['connection.confirmDraftPosition', 7]);
    expect(back.draft.getState().sessionMode).toBe('live');
    expect(back.connection.getState().connection).toEqual({ ...identity, draftPosition: 7 });
  });

  it('publishes a slot a peer tab confirms while this tab runs a mock beside the unconfirmed connection', async () => {
    const factory = new IDBFactory(); const tab = memoryStorage();
    const connection = { ...identity, draftPosition: null };
    const mocking = (await load(factory, tab, connection)).workspace;
    await mocking.sendDurable(['setConfig', { totalTeams: 10, totalRounds: 14, myPickPosition: 5 }]);
    await mocking.sendDurable(['setSessionMode', 'mock']);
    expect(mocking.connection.getState().connection).toEqual(connection);

    const peerDatabase = await openDraftDatabase({ factory, decode: decodeIndexedSession, report: vi.fn() });
    const peer = createDurableWorkspace({ database: peerDatabase, search: '', initialConnection: connection, mockStorage: memoryStorage() });
    owners.push(peer);
    await peer.ready;
    await peer.sendDurable(['connection.confirmDraftPosition', 7]);
    expect(peer.connection.getState().connection).toEqual({ ...identity, draftPosition: 7 });

    // Focus re-reads the persisted live record: its confirmed slot, never the mock's slot 5, reaches this tab's connection.
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => { expect(mocking.connection.getState().connection).toEqual({ ...identity, draftPosition: 7 }); });
    expect(getDraftSyncSearch('', mocking.connection.getState().connection)).toContain('position=7');
    expect(mocking.draft.getState().sessionMode).toBe('mock');
    expect(mocking.draft.getState().config.myPickPosition).toBe(5);
  });

  it('keeps a confirmed live draft ahead of a mock across a reload from the page URL and stored connection', async () => {
    const factory = new IDBFactory(); const tab = memoryStorage();
    localStorage.setItem(DRAFT_SYNC_STORAGE_KEY, JSON.stringify({ ...identity, draftPosition: 3 }));
    const first = await load(factory, tab, readStoredConnection());
    expect(first.workspace.draft.getState().sessionMode).toBe('live');
    await first.workspace.sendDurable(['addShortlistedPlayer', 'live-queue']);
    await first.workspace.sendDurable(['setSessionMode', 'mock']);
    await first.workspace.sendDurable(['setConfig', { myPickPosition: 8 }]);
    await first.workspace.sendDurable(['markPlayerDrafted', 'mock-player', 'Mock Player', 'RB', 0, 'Team 1']);
    // The suspended live draft keeps advertising its own confirmed slot, not the mock's.
    expect(first.workspace.connection.getState().connection).toEqual({ ...identity, draftPosition: 3 });

    const { workspace, search } = await reload(factory, tab, first.workspace);
    expect(search).toContain('position=3');
    const after = workspace.draft.getState();
    expect(after.sessionMode).toBe('live');
    expect(after.config.myPickPosition).toBe(3);
    expect(after.shortlistedPlayerIds).toEqual(['live-queue']);
    expect(tab.rows.has(RUNNING_MOCK_STORAGE_KEY)).toBe(false);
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
