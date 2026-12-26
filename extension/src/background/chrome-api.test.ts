import type {
  DraftProvider,
  DraftSyncSnapshot,
  EspnDraftSnapshot,
} from '@fantasy-draft/shared/sync';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { Effect } from 'effect';
import { decodeEspnDraftSnapshot } from '@fantasy-draft/shared/catalog';
import type {
  DetectedPick,
  DraftRoomStatus,
  ExtensionMessage,
  MessageResponse,
} from '../shared/types';
import { ESPN_ACTIVE_LEAGUE_ID } from '../content/espn-league-profile';
import {
  createBackgroundController,
  type BackgroundControllerDependencies,
} from './background-controller';
import type { DraftStorage } from './draft-storage';
import { createSyncSnapshotClient, type SyncSnapshotClient } from './sync-snapshot-client';

function createStorageMock(mocks: {
  savePicks: DraftStorage['savePicks'];
  saveStatus: DraftStorage['saveStatus'];
  setInstallationDefaults: DraftStorage['setInstallationDefaults'];
}): DraftStorage {
  return {
    load: vi.fn(async () => ({
      picks: [],
      status: { isInDraftRoom: false },
    })),
    savePicks: mocks.savePicks,
    saveStatus: mocks.saveStatus,
    getSyncServerUrl: vi.fn(async () => 'http://localhost:3001'),
    getSyncToken: vi.fn(async () => 'test-token'),
    setInstallationDefaults: mocks.setInstallationDefaults,
  };
}

function createSnapshot(
  provider: DraftProvider,
  draftId: string
): DraftSyncSnapshot {
  return {
    provider,
    draftId,
    draft: null,
    picks: [],
    status: 'synced',
    lastPolledAt: 1000,
    lastSuccessfulSyncAt: 1000,
    lastError: null,
  };
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function createDeferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      resolvePromise?.(value);
    },
  };
}

describe('background controller with mocked Chrome APIs', () => {
  let storage: DraftStorage;
  let syncClient: SyncSnapshotClient;
  let savePicks: Mock<DraftStorage['savePicks']>;
  let saveStatus: Mock<DraftStorage['saveStatus']>;
  let setInstallationDefaults: Mock<DraftStorage['setInstallationDefaults']>;
  let fetchSnapshot: Mock<SyncSnapshotClient['fetch']>;
  let publishEspnSnapshot: Mock<SyncSnapshotClient['publishEspnSnapshot']>;
  let openSidePanel: Mock<BackgroundControllerDependencies['openSidePanel']>;
  let notifyRuntime: Mock<BackgroundControllerDependencies['notifyRuntime']>;
  let controller: ReturnType<typeof createBackgroundController>;

  beforeEach(async () => {
    savePicks = vi.fn(async () => undefined);
    saveStatus = vi.fn(async () => undefined);
    setInstallationDefaults = vi.fn(async () => undefined);
    storage = createStorageMock({
      savePicks,
      saveStatus,
      setInstallationDefaults,
    });
    fetchSnapshot = vi.fn((status: DraftRoomStatus) => Effect.succeed(
      status.draftId
        ? createSnapshot(status.provider ?? 'sleeper', status.draftId)
        : null
    ));
    publishEspnSnapshot = vi.fn((snapshot: EspnDraftSnapshot) => Effect.succeed({
      ...createSnapshot('espn', snapshot.draft.draftId),
      draft: snapshot.draft,
      picks: snapshot.picks,
    }));
    syncClient = {
      fetch: fetchSnapshot,
      publishEspnSnapshot,
    };
    openSidePanel = vi.fn(async () => undefined);
    notifyRuntime = vi.fn(async (_message: ExtensionMessage) => undefined);
    controller = createBackgroundController({
      storage,
      syncClient,
      queryActiveTab: vi.fn(async () => 17),
      openSidePanel,
      notifyRuntime,
      logger: {
        log: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      },
    });
    await controller.initialize();
  });

  describe('while a restarted worker is still loading its saved draft', () => {
    const loading = createDeferred<Awaited<ReturnType<DraftStorage['load']>>>();
    const saved = { picks: [], status: { isInDraftRoom: true, provider: 'sleeper', draftId: 'old' } as const };

    function restart(load: Promise<Awaited<ReturnType<DraftStorage['load']>>>): Promise<void> {
      controller = createBackgroundController({
        storage: { ...storage, load: () => load },
        syncClient,
        queryActiveTab: async () => 17,
        openSidePanel,
        notifyRuntime,
        logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
      });
      return controller.initialize();
    }

    it('answers a status request with the saved draft and lets a newer draft replace it', async () => {
      const ready = restart(loading.promise);
      const early = vi.fn();
      expect(controller.handleMessage({ type: 'GET_DRAFT_STATUS' }, early)).toBe(true);
      controller.handleMessage({ type: 'DRAFT_ROOM_STATUS', data: { isInDraftRoom: true, provider: 'sleeper', draftId: 'new' } }, vi.fn());
      expect(early).not.toHaveBeenCalled();
      loading.resolve(saved);
      await ready;
      await flushPromises();
      expect(early.mock.calls[0]?.[0]).toMatchObject({ data: { status: saved.status } });
      expect(dispatch({ type: 'GET_DRAFT_STATUS' })).toMatchObject({ data: { status: { draftId: 'new' }, snapshot: { draftId: 'new' } } });
    });

    it('still answers when the saved state cannot be read', async () => {
      const ready = restart(Promise.reject(new Error('storage unavailable')));
      const early = vi.fn();
      controller.handleMessage({ type: 'GET_DRAFT_STATUS' }, early);
      await expect(ready).rejects.toThrow('storage unavailable');
      await flushPromises();
      expect(early).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  function dispatch(message: ExtensionMessage): MessageResponse {
    let response: MessageResponse | undefined;
    controller.handleMessage(message, (nextResponse) => {
      response = nextResponse;
    });
    if (!response) {
      throw new Error('The controller did not respond');
    }
    return response;
  }

  it('persists and broadcasts a pick while suppressing Chrome duplicate events', () => {
    const pick: DetectedPick = {
      playerName: 'JaMarr Chase',
      teamName: 'Team 1',
      position: 'WR',
      pickNumber: '1.2',
      timestamp: 1000,
    };

    expect(dispatch({ type: 'PICK_DETECTED', data: pick })).toEqual({
      success: true,
    });
    dispatch({
      type: 'PICK_DETECTED',
      data: { ...pick, timestamp: 10_000 },
    });

    expect(savePicks).toHaveBeenCalledTimes(1);
    expect(notifyRuntime).toHaveBeenCalledTimes(1);
  });

  it('opens the tab side panel and fetches the provider snapshot on entry', async () => {
    dispatch({
      type: 'DRAFT_ROOM_STATUS',
      data: {
        isInDraftRoom: true,
        provider: 'yahoo',
        draftId: '7428778',
      },
    });
    await flushPromises();

    expect(saveStatus).toHaveBeenCalledWith({
      isInDraftRoom: true,
      provider: 'yahoo',
      draftId: '7428778',
    });
    expect(fetchSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'yahoo', draftId: '7428778' })
    );
    expect(openSidePanel).toHaveBeenCalledWith(17);
    expect(notifyRuntime.mock.calls.at(-1)?.[0]).toMatchObject({
      type: 'SYNC_STATE',
      data: {
        snapshot: { provider: 'yahoo', draftId: '7428778' },
      },
    });
  });

  it('initializes Chrome storage defaults on install', async () => {
    await controller.handleInstalled('install');
    expect(setInstallationDefaults).toHaveBeenCalledOnce();
  });

  it('publishes ESPN page snapshots and preserves the detected draft slot', async () => {
    const snapshot: EspnDraftSnapshot = {
      draft: {
        provider: 'espn',
        draftId: '4242',
        providerKey: '2026:4242',
        status: 'drafting',
        type: 'snake',
        settings: { teams: 8, rounds: 16, pickTimer: 30 },
        draftOrder: null,
      },
      picks: [],
      observedAt: 1234,
      myDraftSlot: 8,
    };

    expect(dispatch({ type: 'ESPN_DRAFT_SNAPSHOT', data: snapshot })).toEqual({
      success: true,
    });
    await flushPromises();

    expect(publishEspnSnapshot).toHaveBeenCalledWith(snapshot);
    expect(saveStatus).toHaveBeenCalledWith({
      isInDraftRoom: true,
      provider: 'espn',
      draftId: '4242',
      status: 'drafting',
      myDraftSlot: 8,
    });
    expect(notifyRuntime.mock.calls.at(-1)?.[0]).toMatchObject({
      type: 'SYNC_STATE',
      data: {
        snapshot: { provider: 'espn', draftId: '4242' },
      },
    });
  });

  it('attaches the configured league profile in the module background', async () => {
    const snapshot: EspnDraftSnapshot = {
      draft: {
        provider: 'espn',
        draftId: ESPN_ACTIVE_LEAGUE_ID,
        providerKey: `2026:${ESPN_ACTIVE_LEAGUE_ID}`,
        status: 'pre_draft',
        type: 'snake',
        settings: { teams: 14, rounds: 17, pickTimer: 240 },
        draftOrder: null,
      },
      picks: [],
      observedAt: 6000,
    };

    expect(dispatch({ type: 'ESPN_DRAFT_SNAPSHOT', data: snapshot })).toEqual({
      success: true,
    });
    await flushPromises();

    const publishedSnapshot = publishEspnSnapshot.mock.calls.at(-1)?.[0];
    expect(publishedSnapshot?.draft.leagueId).toBe(ESPN_ACTIVE_LEAGUE_ID);
    expect(publishedSnapshot?.draft.leagueSettings).toMatchObject({
      source: 'espn',
      totalTeams: 14,
      keepersEnabled: false,
    });
    expect(decodeEspnDraftSnapshot(publishedSnapshot)).toEqual(publishedSnapshot);
  });

  it('cancels an older request so it cannot overwrite a newer snapshot', async () => {
    const olderFetch = createDeferred<DraftSyncSnapshot | null>();
    const newerPublish = createDeferred<DraftSyncSnapshot>();
    let olderAborted = false;
    fetchSnapshot.mockImplementationOnce(() => Effect.promise((signal) => {
      signal.addEventListener('abort', () => { olderAborted = true; });
      return olderFetch.promise;
    }));
    publishEspnSnapshot.mockImplementationOnce(() => Effect.promise(() => newerPublish.promise));
    const snapshot: EspnDraftSnapshot = {
      draft: {
        provider: 'espn',
        draftId: '4242',
        providerKey: '2026:4242',
        status: 'drafting',
        type: 'snake',
        settings: { teams: 10, rounds: 16, pickTimer: 30 },
        draftOrder: null,
      },
      picks: [],
      observedAt: 2000,
    };

    dispatch({
      type: 'DRAFT_ROOM_STATUS',
      data: { isInDraftRoom: true, provider: 'espn', draftId: '4242' },
    });
    dispatch({ type: 'ESPN_DRAFT_SNAPSHOT', data: snapshot });
    newerPublish.resolve({
      ...createSnapshot('espn', '4242'),
      draft: snapshot.draft,
      lastSuccessfulSyncAt: 2000,
    });
    await flushPromises();
    olderFetch.resolve({
      ...createSnapshot('espn', '4242'),
      lastSuccessfulSyncAt: 1000,
    });
    await flushPromises();

    expect(olderAborted).toBe(true);
    expect(notifyRuntime.mock.calls.at(-1)?.[0]).toMatchObject({
      type: 'SYNC_STATE',
      data: {
        snapshot: {
          draft: { providerKey: '2026:4242' },
          lastSuccessfulSyncAt: 2000,
        },
      },
    });
  });

  it('lets an older upload finish without overwriting a newer read', async () => {
    const olderPublish = createDeferred<DraftSyncSnapshot>();
    const newerFetch = createDeferred<DraftSyncSnapshot | null>();
    let publishAborted = false;
    publishEspnSnapshot.mockImplementationOnce(() => Effect.promise((signal) => {
      signal.addEventListener('abort', () => { publishAborted = true; });
      return olderPublish.promise;
    }));
    fetchSnapshot.mockImplementationOnce(() => Effect.promise(() => newerFetch.promise));
    const draft: EspnDraftSnapshot['draft'] = {
      provider: 'espn',
      draftId: '4242',
      providerKey: '2026:4242',
      status: 'drafting',
      type: 'snake',
      settings: { teams: 10, rounds: 16, pickTimer: 30 },
      draftOrder: null,
    };

    dispatch({ type: 'ESPN_DRAFT_SNAPSHOT', data: { draft, picks: [], observedAt: 1000 } });
    dispatch({
      type: 'DRAFT_ROOM_STATUS',
      data: { isInDraftRoom: true, provider: 'espn', draftId: '4242' },
    });
    newerFetch.resolve({ ...createSnapshot('espn', '4242'), lastSuccessfulSyncAt: 2000 });
    await flushPromises();
    olderPublish.resolve({ ...createSnapshot('espn', '4242'), draft, lastSuccessfulSyncAt: 1000 });
    await flushPromises();

    expect(publishAborted).toBe(false);
    expect(dispatch({ type: 'GET_DRAFT_STATUS' })).toMatchObject({
      data: { snapshot: { lastSuccessfulSyncAt: 2000 } },
    });
  });
});

describe('background controller with the real sync client', () => {
  it('does not let a status refresh cancel an ESPN snapshot upload', async () => {
    const methods: string[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      return new Response(JSON.stringify(createSnapshot('espn', '4242')), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    });
    // A token lookup that takes a moment, like chrome.storage, leaves the upload in flight.
    const syncClient = createSyncSnapshotClient(async () => 'http://localhost:3001', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return 'test-token';
    }, fetchMock);
    const controller = createBackgroundController({
      storage: createStorageMock({
        savePicks: async () => undefined,
        saveStatus: async () => undefined,
        setInstallationDefaults: async () => undefined,
      }),
      syncClient,
      queryActiveTab: async () => 17,
      openSidePanel: async () => undefined,
      notifyRuntime: async () => undefined,
      logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    await controller.initialize();

    controller.handleMessage({ type: 'ESPN_DRAFT_SNAPSHOT', data: {
      draft: {
        provider: 'espn', draftId: '4242', providerKey: '2026:4242', status: 'drafting', type: 'snake',
        settings: { teams: 10, rounds: 16, pickTimer: 30 }, draftOrder: null,
      },
      picks: [],
      observedAt: Date.now(),
    } }, () => undefined);
    controller.handleMessage({ type: 'DRAFT_ROOM_STATUS', data: { isInDraftRoom: true, provider: 'espn', draftId: '4242' } }, () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(methods.sort()).toEqual(['GET', 'POST']);
  });
});
