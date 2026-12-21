import { createDraftStore } from '@/stores/draftStore';
import { WorkspaceTestProvider } from '@/workspace/workspace-test-helpers';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuery } from '@tanstack/react-query';
import { LivePlayerDataProvider, usePlayerDataQuery, type PlayerDataQueryResult } from './usePlayerData';
import type { PersistedDraftSyncConnection } from '@/workspace/connection-hints';
import { SAFE_RECOMMENDATION_POLICY } from '@fantasy-draft/shared/catalog';

vi.mock('@tanstack/react-query', () => ({ useQuery: vi.fn(), keepPreviousData: (previous: unknown) => previous }));
const failedMergeInputs = new Set<string>();
const draftState = vi.hoisted(() => ({ connection: null as PersistedDraftSyncConnection | null, demo: false, totalTeams: null as number | null }));
vi.mock('@/lib/demo-mode', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/demo-mode')>(),
  get IS_DEMO() { return draftState.demo; },
}));
vi.mock('@/workspace/WorkspaceProvider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/workspace/WorkspaceProvider')>();
  const { createDraftStore: createStore } = await import('@/stores/draftStore');
  const base = createStore().getState();
  return {
    ...actual,
    useConnectionState: (selector: (state: typeof draftState) => unknown) => selector(draftState),
    // Server rendering only reads a store's initial state, so a settings change is simulated here.
    useDraftState: (selector: (state: typeof base) => unknown) => selector(draftState.totalTeams === null
      ? base
      : { ...base, config: { ...base.config, totalTeams: draftState.totalTeams } }),
  };
});

let loadedData: Record<string, unknown> = {};
let coreLoading = false;
/** The optional sources the player merge reads; pending only when a test holds them. */
let pendingMergeInputs: ReadonlySet<string> = new Set();
const MERGE_INPUTS = new Set(['sleeper-adp', 'team-environment', 'fantasy-football-calculator-adp']);
let shadowEnabled = false;
let policySeason = 2026;
let predictionEnabled: unknown;
let rangeEnabled: unknown;
let result: PlayerDataQueryResult;
function Probe() { result = usePlayerDataQuery(); return null; }
function render() { renderToStaticMarkup(createElement(WorkspaceTestProvider, {store: createDraftStore(), children: createElement(LivePlayerDataProvider, null, createElement(Probe))})); }

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-09-10T12:00:00Z') });
  loadedData = {};
  coreLoading = false;
  pendingMergeInputs = new Set();
  failedMergeInputs.clear();
  shadowEnabled = false;
  policySeason = 2026;
  predictionEnabled = undefined;
  rangeEnabled = undefined;
  draftState.connection = null;
  draftState.demo = false;
  draftState.totalTeams = null;
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: string[]; enabled?: boolean }) => {
    const key = options.queryKey[0] ?? '';
    if (key === 'predictions') predictionEnabled = options.enabled;
    if (key === 'season-ranges') rangeEnabled = options.enabled;
    const core = key === 'fantasypros-snapshot' || key === 'player-identity';
    const policy = key === 'recommendation-policy';
    const mergeInput = MERGE_INPUTS.has(key);
    return {
      data: policy ? { ...SAFE_RECOMMENDATION_POLICY, shadowLogging: { ...SAFE_RECOMMENDATION_POLICY.shadowLogging, enabled: shadowEnabled, season: policySeason } } : mergeInput && pendingMergeInputs.has(key) ? undefined : loadedData[key],
      isLoading: core ? coreLoading : mergeInput ? pendingMergeInputs.has(key) : !policy,
      isSuccess: core ? !coreLoading : policy,
      isError: failedMergeInputs.has(key),
      error: failedMergeInputs.has(key) ? new Error(`${key} failed`) : null,
    };
  }) as typeof useQuery);
});

describe('player data loading boundaries', () => {
  it('passes dropped prediction rows into the existing visible readiness warning channel', () => {
    loadedData.predictions = { generatedAt: null, modelVersion: 'fixture', players: [],
      warnings: ['Dropped 1 invalid prediction row(s). players[1]: invalid position'] };
    render();
    expect(result.dataInfo.readinessWarnings.find(warning => warning.key === 'experimental-predictions')?.message)
      .toContain('Dropped 1 invalid prediction');
  });

  it.each([
    ['sleeper-adp', 'sleeper-player-directory', { players: [] }],
    ['team-environment', 'team-environment', { teams: {} }],
    ['contracts', 'contract-context', { players: [] }],
    ['sportsbook-snapshot', 'sportsbook-context', { metadata: {}, overUnder: [], milestones: [] }],
    ['fantasy-football-calculator-adp', 'market-adp', { players: [] }],
    ['league-survival-model', 'league-survival-model', { positions: {} }],
  ] as const)('shows %s decoder warnings in readiness', (query, key, data) => {
    draftState.connection = { provider: 'sleeper', draftId: 'test', draftPosition: 1, usePrimaryLeagueSettings: true };
    loadedData[query] = { ...data, [query === 'sportsbook-snapshot' ? 'decodeWarnings' : 'warnings']: ['Dropped 1 invalid optional rows.'] };
    render();
    expect(result.dataInfo.readinessWarnings).toContainEqual(expect.objectContaining({ key, message: 'Dropped 1 invalid optional rows.' }));
  });

  it('does not display sportsbook importer metadata as decoder warnings', () => {
    loadedData['sportsbook-snapshot'] = { metadata: {}, overUnder: [], milestones: [], warnings: ['importer note'] };
    render();
    expect(result.dataInfo.readinessWarnings).not.toContainEqual(expect.objectContaining({ key: 'sportsbook-context', message: 'importer note' }));
  });

  it('does not hold the core loading state open for pending optional queries', () => {
    render();
    expect(result.isLoading).toBe(false);
    coreLoading = true;
    render();
    expect(result.isLoading).toBe(true);
  });

  it('neither merges nor warns about unmatched players until the Sleeper directory has settled (R9-1)', () => {
    const timestamp = new Date().toISOString();
    loadedData = {
      'fantasypros-snapshot': {
        metadata: { season: 2026, refreshedAt: timestamp, sourceType: 'api' },
        rankings: [{ fantasyProsId: 'fp-1', rank: 1, name: 'Pending Sleeper Player', position: 'WR', team: 'DET', byeWeek: 8, positionalRank: 1 }],
        projections: [], news: [],
      },
      'player-identity': {
        season: 2026, generatedAt: timestamp,
        players: [{ canonicalId: 'player-1', fantasyProsId: 'fp-1', name: 'Pending Sleeper Player', aliases: [], position: 'WR', team: 'DET' }],
        coverage: { fantasyProsRankingMatchRate: 1, matchedDefenses: 32 },
      },
      'sleeper-adp': { fetchedAt: timestamp, playerCount: 1, players: [{ playerId: 'sl-1', name: 'Pending Sleeper Player', position: 'WR', team: 'DET', adp: 10, searchRank: 10 }] },
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    pendingMergeInputs = new Set(['sleeper-adp']);
    render();
    expect(result.isLoading).toBe(true);
    expect(result.players).toEqual([]);
    expect(warn.mock.calls.filter(([message]) => String(message).includes('[mergePlayerData]'))).toEqual([]);

    pendingMergeInputs = new Set();
    render();
    expect(result.isLoading).toBe(false);
    expect(result.players).toHaveLength(1);
    expect(warn.mock.calls.filter(([message]) => String(message).includes('[mergePlayerData]'))).toEqual([]);
    warn.mockRestore();
  });

  function loadSinglePlayerCore(): void {
    const timestamp = new Date().toISOString();
    loadedData = {
      'fantasypros-snapshot': {
        metadata: { season: 2026, refreshedAt: timestamp, sourceType: 'api' },
        rankings: [{ fantasyProsId: 'fp-1', rank: 1, name: 'Optional Input Player', position: 'WR', team: 'DET', byeWeek: 8, positionalRank: 1 }],
        projections: [], news: [],
      },
      'player-identity': {
        season: 2026, generatedAt: timestamp,
        players: [{ canonicalId: 'player-1', fantasyProsId: 'fp-1', name: 'Optional Input Player', aliases: [], position: 'WR', team: 'DET' }],
        coverage: { fantasyProsRankingMatchRate: 1, matchedDefenses: 32 },
      },
      'sleeper-adp': { fetchedAt: timestamp, playerCount: 1, players: [{ playerId: 'sl-1', name: 'Optional Input Player', position: 'WR', team: 'DET', adp: 10, searchRank: 10 }] },
    };
  }

  it.each([
    ['slow market ADP', () => { pendingMergeInputs = new Set(['fantasy-football-calculator-adp']); }],
    ['slow team environment', () => { pendingMergeInputs = new Set(['team-environment']); }],
    ['failed market ADP', () => { failedMergeInputs.add('fantasy-football-calculator-adp'); }],
  ] as const)('paints players without waiting for %s', (_label, hold) => {
    loadSinglePlayerCore();
    hold();
    render();
    expect(result.isLoading).toBe(false);
    expect(result.players).toHaveLength(1);
  });

  it.each([
    ['market ADP', 'fantasy-football-calculator-adp'],
    ['team environment', 'team-environment'],
  ] as const)('never holds readiness for a slow optional %s, so the blocked-readiness screen can show', (_label, key) => {
    loadSinglePlayerCore();
    pendingMergeInputs = new Set([key]);
    render();
    expect(result.isReadinessPending).toBe(false);
  });

  it('keeps readiness pending while the Sleeper directory the merge needs is in flight', () => {
    loadSinglePlayerCore();
    pendingMergeInputs = new Set(['sleeper-adp']);
    render();
    expect(result.isReadinessPending).toBe(true);
    expect(result.isLoading).toBe(true);
  });

  it('keeps players and the last market ADP while a settings change refetches it', () => {
    loadSinglePlayerCore();
    loadedData['fantasy-football-calculator-adp'] = { refreshedAt: new Date().toISOString(), source: 'ffc', players: [], warnings: [] };
    draftState.totalTeams = 12;
    render();
    expect(result.players).toHaveLength(1);
    const adpOptions = () => vi.mocked(useQuery).mock.calls.map(([options]) => options)
      .filter((options) => options.queryKey[0] === 'fantasy-football-calculator-adp').at(-1);
    expect(adpOptions()?.placeholderData).toBeTypeOf('function');
    const firstKey = adpOptions()?.queryKey;

    draftState.totalTeams = 10;
    // A new key with no data of its own is what the old gate treated as "loading".
    pendingMergeInputs = new Set(['fantasy-football-calculator-adp']);
    render();
    expect(adpOptions()?.queryKey).not.toEqual(firstKey);
    expect(result.isLoading).toBe(false);
    expect(result.players).toHaveLength(1);
  });

  it('does not start market ADP until the snapshot settles, so its season cannot re-key the request', () => {
    coreLoading = true;
    render();
    const adp = vi.mocked(useQuery).mock.calls.map(([options]) => options)
      .filter((options) => options.queryKey[0] === 'fantasy-football-calculator-adp').at(-1);
    expect(adp?.enabled).toBe(false);
  });

  it.each([null, { provider: 'sleeper' as const, draftId: 'test', draftPosition: null }])(
    'clears cached shadow players when the confirmed draft position is lost: %s',
    (disconnected) => {
      const timestamp = new Date().toISOString();
      const season = 2026;
      shadowEnabled = true;
      draftState.connection = { provider: 'sleeper', draftId: 'test', draftPosition: 5 };
      loadedData = {
        'fantasypros-snapshot': {
          metadata: { season, refreshedAt: timestamp, sourceType: 'api' },
          rankings: [{ fantasyProsId: 'fp-1', rank: 1, name: 'Test Player', position: 'WR', team: 'DET', byeWeek: 8, positionalRank: 1 }],
          projections: [], news: [],
        },
        'player-identity': {
          season, generatedAt: timestamp,
          players: [{ canonicalId: 'player-1', fantasyProsId: 'fp-1', name: 'Test Player', aliases: [], position: 'WR', team: 'DET' }],
          coverage: { fantasyProsRankingMatchRate: 1, matchedDefenses: 32 },
        },
        'team-environment': { generatedAt: timestamp, teams: {} },
        predictions: {
          generatedAt: timestamp, modelVersion: 'test', season: 2026,
          players: Array.from({ length: 800 }, () => ({ playerId: 'player-1', name: 'Test Player', team: 'DET', position: 'WR', projectedPoints: 280, valueOverReplacement: 80, ceilingScore: 8, floorScore: 7, upsideScore: 8, uncertaintyScore: 2, injuryRiskScore: 2, predictionSource: 'model' })),
        },
      };
      render();
      expect(predictionEnabled).toBe(true);
      expect(result.shadowPlayers).toHaveLength(1);
      expect(result.dataInfo.shadowRecommendationAvailable).toBe(true);

      draftState.connection = disconnected;
      render();
      expect(predictionEnabled).toBe(false);
      expect(result.players).toHaveLength(1);
      expect(result.shadowPlayers).toEqual([]);
    }
  );

  describe('shadow logging gate for degraded predictions', () => {
    function loadShadowSources(predictionGeneratedAt: string | null, targetSeason: number | null = 2026) {
      const coreTimestamp = '2026-09-05T15:53:00.000Z';
      shadowEnabled = true;
      draftState.connection = { provider: 'sleeper', draftId: 'test', draftPosition: 5 };
      loadedData = {
        'fantasypros-snapshot': {
          metadata: { season: 2026, refreshedAt: coreTimestamp, sourceType: 'api' },
          rankings: [{ fantasyProsId: 'fp-1', rank: 1, name: 'Test Player', position: 'WR', team: 'DET', byeWeek: 8, positionalRank: 1 }],
          projections: [], news: [],
        },
        'player-identity': {
          season: 2026, generatedAt: coreTimestamp,
          players: [{ canonicalId: 'player-1', fantasyProsId: 'fp-1', name: 'Test Player', aliases: [], position: 'WR', team: 'DET' }],
          coverage: { fantasyProsRankingMatchRate: 1, matchedDefenses: 32 },
        },
        ...(predictionGeneratedAt === null ? {} : {
          predictions: {
            generatedAt: predictionGeneratedAt, modelVersion: 'test', ...(targetSeason === null ? {} : { season: targetSeason }),
            players: Array.from({ length: 800 }, () => ({ playerId: 'player-1', name: 'Test Player', team: 'DET', position: 'WR', projectedPoints: 280, valueOverReplacement: 80, ceilingScore: 8, floorScore: 7, upsideScore: 8, uncertaintyScore: 2, injuryRiskScore: 2, predictionSource: 'model' })),
          },
        }),
      };
    }

    it('logs draft-day predictions built before the preflight refreshed rankings, with their freshness', () => {
      vi.setSystemTime(Date.parse('2026-09-05T16:30:00Z'));
      loadShadowSources('2026-09-05T15:17:00.000Z');
      render();

      expect(result.dataInfo.shadowRecommendationAvailable).toBe(false);
      expect(result.dataInfo.shadowLoggingEnabled).toBe(true);
      expect(result.shadowPlayers).toHaveLength(1);
      expect(result.players[0]?.projectedPoints).not.toBe(280);
      expect(result.dataInfo.predictionFreshness).toBe('older-than-dependency');
      expect(result.dataInfo.predictionDependencies).toEqual({
        rankingsRefreshedAt: '2026-09-05T15:53:00.000Z',
        identitiesGeneratedAt: '2026-09-05T15:53:00.000Z',
        teamEnvironmentGeneratedAt: null,
      });
    });

    it('logs predictions past the seven-day live limit as stale', () => {
      vi.setSystemTime(Date.parse('2026-09-20T12:00:00Z'));
      loadShadowSources('2026-09-06T12:00:00.000Z');
      render();

      expect(result.dataInfo.shadowRecommendationAvailable).toBe(false);
      expect(result.dataInfo.shadowLoggingEnabled).toBe(true);
      expect(result.dataInfo.predictionFreshness).toBe('stale');
    });

    it.each([
      ['missing', null, 2026],
      ['built for another season', '2026-09-01T12:00:00.000Z', 2025],
      // A 2025 model rebuilt after the March 1 rollover must not count as 2026 evidence.
      ['a 2025 model rebuilt in March', '2026-03-10T12:00:00.000Z', 2025],
      ['without a recorded target season', '2026-09-01T12:00:00.000Z', null],
    ] as const)('does not log predictions that are %s', (_label, generatedAt, targetSeason) => {
      vi.setSystemTime(Date.parse('2026-09-05T16:30:00Z'));
      loadShadowSources(generatedAt, targetSeason);
      render();

      expect(result.dataInfo.shadowLoggingEnabled).toBe(false);
      expect(result.dataInfo.predictionFreshness).toBeNull();
      expect(result.dataInfo.shadowLoggingSeason).toBeNull();
      expect(result.shadowPlayers).toEqual([]);
    });

    it('says why an artifact without a target season is not logged', () => {
      vi.setSystemTime(Date.parse('2026-09-05T16:30:00Z'));
      loadShadowSources('2026-09-01T12:00:00.000Z', null);
      render();

      expect(result.dataInfo.shadowLoggingBlockedReason).toMatch(/does not record its target season/);
    });

    it('logs a 2026 model built before the March 1 rollover', () => {
      vi.setSystemTime(Date.parse('2026-09-05T16:30:00Z'));
      loadShadowSources('2026-02-20T12:00:00.000Z', 2026);
      render();

      expect(result.dataInfo.shadowLoggingEnabled).toBe(true);
      expect(result.dataInfo.shadowLoggingSeason).toBe(2026);
      expect(result.dataInfo.predictionTargetSeason).toBe(2026);
      expect(result.dataInfo.predictionFreshness).toBe('older-than-dependency');
    });

    it('does not log when the policy season disagrees with the workspace and artifact', () => {
      vi.setSystemTime(Date.parse('2026-09-05T16:30:00Z'));
      policySeason = 2025;
      loadShadowSources('2026-09-05T15:17:00.000Z', 2026);
      render();

      expect(result.dataInfo.shadowLoggingEnabled).toBe(false);
      expect(result.dataInfo.shadowLoggingSeason).toBeNull();
      expect(result.dataInfo.shadowLoggingBlockedReason).toMatch(/policy 2025/);
    });
  });

  it('loads predictions only for enabled shadow logging with confirmed connection and loaded core queries', () => {
    shadowEnabled = true;
    render();
    expect(predictionEnabled).toBe(false);
    draftState.connection = { provider: 'sleeper', draftId: 'test', draftPosition: null };
    render();
    expect(predictionEnabled).toBe(false);
    draftState.connection = { provider: 'sleeper', draftId: 'test', draftPosition: 5 };
    coreLoading = true;
    render();
    expect(predictionEnabled).toBe(false);
    coreLoading = false;
    render();
    expect(predictionEnabled).toBe(true);
    shadowEnabled = false;
    render();
    expect(predictionEnabled).toBe(false);
  });
});

describe('season ranges beside the live players', () => {
  const coreAt = '2026-09-05T15:53:00.000Z';
  const connected: PersistedDraftSyncConnection = { provider: 'sleeper', draftId: 'test', draftPosition: 5 };
  function loadSources(rangeArtifact?: { readonly generatedAt: string; readonly season?: number }) {
    loadedData = {
      'fantasypros-snapshot': {
        metadata: { season: 2026, refreshedAt: coreAt, sourceType: 'api' },
        rankings: [{ fantasyProsId: 'fp-1', rank: 1, name: 'Test Player', position: 'WR', team: 'DET', byeWeek: 8, positionalRank: 1, bestRank: 1, worstRank: 9, avgRank: 3.2 }],
        projections: [{ name: 'Test Player', position: 'WR', team: 'DET', projectedPoints: 260 }], news: [],
      },
      'player-identity': {
        season: 2026, generatedAt: coreAt,
        players: [{ canonicalId: 'player-1', fantasyProsId: 'fp-1', sleeperId: 'sleeper-1', name: 'Test Player', aliases: [], position: 'WR', team: 'DET' }],
        coverage: { fantasyProsRankingMatchRate: 1, matchedDefenses: 32 },
      },
      ...(rangeArtifact ? { 'season-ranges': {
        modelVersion: 'test', ...rangeArtifact,
        players: [{ playerId: 'sleeper-1', name: 'Test Player', team: 'DET', position: 'WR', projectedPoints: 280, customScoringAdjustment: 0, floorProjectedPoints: 250, ceilingProjectedPoints: 310, source: 'model' }],
      } } : {}),
    };
  }
  const fresh = { generatedAt: '2026-09-06T00:00:00.000Z', season: 2026 };

  it.each([
    ['preview, with no draft connected', null],
    ['live, with a connected draft', connected],
  ])('%s: loads the range on its own request and leaves the players and shadow gate alone', (_label, connection) => {
    draftState.connection = connection;
    loadSources();
    render();
    const before = result.players;
    expect(result.seasonRangeById.size).toBe(0);
    loadSources(fresh);
    render();
    expect(rangeEnabled).toBe(true);
    expect(predictionEnabled).toBe(false);
    expect(result.seasonRangeById.get('player-1')).toEqual({ floor: 250, projection: 280, ceiling: 310 });
    // Live ordering reads the same records: the range sits beside them, and the experts' ranks come from the rankings.
    expect(result.players).toEqual(before);
    expect(result.expertRanksById.get('player-1')).toEqual({ best: 1, worst: 9, average: 3.2 });
    expect(result.players[0]?.projectedPoints).not.toBe(280);
  });

  it('waits for the rankings and identities before asking', () => {
    coreLoading = true;
    render();
    expect(rangeEnabled).toBe(false);
  });

  it.each([
    ['older than the rankings', { generatedAt: '2026-09-01T00:00:00.000Z', season: 2026 }],
    ['for another season', { ...fresh, season: 2025 }],
    ['without a recorded season', { generatedAt: fresh.generatedAt }],
  ])('live: hides an artifact %s', (_label, artifact) => {
    loadSources(artifact);
    render();
    expect(result.seasonRangeById.size).toBe(0);
  });

  it('live hides a week-old artifact; the fixed demo snapshot keeps it', () => {
    vi.setSystemTime(Date.parse('2026-09-20T00:00:00Z'));
    loadSources(fresh);
    render();
    expect(result.seasonRangeById.size).toBe(0);
    draftState.demo = true;
    render();
    expect(result.seasonRangeById.get('player-1')).toEqual({ floor: 250, projection: 280, ceiling: 310 });
  });
});

afterEach(() => { vi.useRealTimers(); });

it.each([
  ['2027-02-28T23:59:59.999Z', 2026],
  ['2027-03-01T00:00:00.000Z', 2027],
])('uses the NFL season for live readiness and fallback ADP at %s', (timestamp, season) => {
  vi.setSystemTime(Date.parse(timestamp));
  loadedData['fantasypros-snapshot'] = { metadata: { season, refreshedAt: timestamp, sourceType: 'api' },
    rankings: Array.from({ length: 350 }, () => ({ name: 'Fixture', position: 'WR', team: 'DET', rank: 1 })), projections: [], news: [] };
  loadedData['player-identity'] = { season, generatedAt: timestamp, players: Array.from({ length: 800 }, () => ({ canonicalId: 'fixture', name: 'Fixture', position: 'WR', team: 'DET', aliases: [] })),
    coverage: { fantasyProsRankingMatchRate: 1, matchedDefenses: 32 } };
  loadedData['sportsbook-snapshot'] = { metadata: { season, capturedAt: timestamp }, overUnder: [{}], milestones: [{}] };
  render();
  expect.soft(result.dataInfo.readinessSources['trusted-rankings'].availability).toBe('available');
  expect.soft(result.dataInfo.readinessSources['canonical-player-identities'].availability).toBe('available');
  expect.soft(result.dataInfo.readinessSources['sportsbook-context'].availability).toBe('available');
  vi.mocked(useQuery).mockClear();
  delete loadedData['fantasypros-snapshot'];
  render();
  expect.soft(vi.mocked(useQuery).mock.calls.some(([options]) =>
    options.queryKey[0] === 'fantasy-football-calculator-adp' && options.queryKey[3] === season)).toBe(true);
});

it('uses the NFL season for the demo fallback while preserving an explicit bundled season', () => {
  draftState.demo = true;
  vi.setSystemTime(Date.parse('2027-02-28T23:59:59.999Z'));
  loadedData['player-identity'] = { season: 2026, generatedAt: '2027-02-28',
    players: Array.from({ length: 800 }, () => ({ canonicalId: 'fixture', name: 'Fixture', position: 'WR', team: 'DET', aliases: [] })),
    coverage: { fantasyProsRankingMatchRate: 1, matchedDefenses: 32 } };
  render();
  expect.soft(result.dataInfo.readinessSources['canonical-player-identities'].availability).toBe('available');
  loadedData['fantasypros-snapshot'] = { metadata: { season: 2026, refreshedAt: '2026-09-01', sourceType: 'fixture' },
    rankings: [], projections: [], news: [] };
  vi.setSystemTime(Date.parse('2030-09-01T00:00:00Z'));
  render();
  expect(result.dataInfo.readinessSources['canonical-player-identities'].availability).toBe('available');
});
