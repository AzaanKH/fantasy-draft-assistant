import { seedFinishedDraft } from './finished-draft';
import { seedLateBoard } from './late-board';
import { getBreakUiDataset, seedBreakUiData } from './break-ui-fixtures';
import { BreakUiToggle } from './BreakUiToggle';
import { asProbability, asRank, asVor } from '@fantasy-draft/shared/units';
import { WorkspaceProvider } from '@/workspace/WorkspaceProvider';
import { createWorkspace } from '@/workspace/workspace';
import { DraftDataRefreshRequestContext } from '@/hooks/useDraftDataRefresh';
import { createSlotSequence } from '@fantasy-draft/shared/draft';
import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  FLEX_GROUPS,
  type NFLTeam,
  type Player,
  type Position,
} from '@fantasy-draft/shared/league';
import {
  DRAFT_DATA_REFRESH_STEPS,
  evaluateDraftReadiness,
  type DraftDataRefreshState,
  type DraftDataRefreshStatus,
} from '@fantasy-draft/shared/catalog';
import { DraftHeader } from '@/components/DraftHeader';
import { TooltipProvider } from '@/components/ui/tooltip';
import { NotificationProvider } from '@/components/notifications';
import { AssistantPage } from '@/features/assistant/AssistantPage';
import { AssistantSkeleton } from '@/features/assistant/AssistantLayout';
import type { AssistantLens } from '@/features/assistant/assistant-navigation';
import { DraftBoard } from '@/features/draft-room/DraftBoard';
import { DraftReadinessBlockedNotice } from '@/features/draft-room/DraftReadinessBlockedNotice';
import { DraftWorkspace } from '@/features/draft-room/DraftWorkspace';
import { LiveDraftSyncProvider } from '@/features/draft-room/LiveDraftSyncProvider';
import { DraftSetupActionsContext, type DraftSetupActions } from '@/features/draft-room/draft-setup-actions';
import { DraftGlossary } from '@/features/help/DraftGlossary';
import {
  DraftDecisionProvider,
} from '@/features/recommendations/DraftDecisionContext';
import { RosterSettings } from '@/features/roster-settings/RosterSettings';
import { SidePanelSkeleton } from '@/features/sidepanel/SidePanelFrame';
import { ThemeProvider } from '@/features/theme/ThemeProvider';
import {
  PlayerDataFixtureProvider,
  type PlayerDataQueryResult,
} from '@/hooks/usePlayerData';
import { createDataFreshnessItem } from '@/lib/data-freshness';
import { createDraftStore, type DraftStoreApi, type RecordedDraftPick } from '@/stores/draftStore';

export const VISUAL_NOW = Date.UTC(2026, 7, 27, 17, 0, 0);
export const VISUAL_TIMESTAMP = new Date(VISUAL_NOW).toISOString();
const VISUAL_SOURCE_TIMESTAMP = new Date(VISUAL_NOW - 60 * 60 * 1000).toISOString();
const VISUAL_BOARD_ROUNDS = 4;

const PLAYER_FIXTURES: readonly {
  readonly name: string;
  readonly position: Position;
  readonly team: NFLTeam;
}[] = [
  { name: 'Malik Hart', position: 'RB', team: 'ATL' },
  { name: 'Jonah Reed', position: 'WR', team: 'BUF' },
  { name: 'Eli Mercer', position: 'WR', team: 'DAL' },
  { name: 'Nico Lane', position: 'RB', team: 'DET' },
  { name: 'Theo Banks', position: 'TE', team: 'KC' },
  { name: 'Caleb Stone', position: 'QB', team: 'LAC' },
  { name: 'Andre Moss', position: 'WR', team: 'MIA' },
  { name: 'Miles Grant', position: 'RB', team: 'PHI' },
  { name: 'Owen Price', position: 'TE', team: 'SF' },
  { name: 'Drew Cole', position: 'QB', team: 'WAS' },
];

export const VISUAL_PLAYERS: readonly Player[] = PLAYER_FIXTURES.map(
  (fixture, index) => ({
    id: `visual-player-${String(index + 1)}`,
    name: fixture.name,
    position: fixture.position,
    team: fixture.team,
    byeWeek: 6 + index % 8,
    ecrRank: asRank(47 + index),
    positionalRank: asRank(8 + index),
    sleeperAdp: 50 + index * 1.4,
    sleeperSearchRank: 50 + index,
    consensusAdp: 51 + index * 1.2,
    valueScore: 4 - index,
    marketRank: 50 + index,
    marketAdp: 51 + index * 1.2,
    marketAdpTrend: index % 2 === 0 ? 1.5 : -0.8,
    isContractYear: index === 2 || index === 7,
    contractEndYear: 2027,
    offensiveEnvironmentScore: 8.4 - index * 0.25,
    projectedPoints: 248 - index * 8.5,
    valueOverReplacement: asVor(64 - index * 4.5),
    tier: index < 4 ? 2 : index < 8 ? 3 : 4,
    fantasyProsTier: index < 4 ? 2 : index < 8 ? 3 : 4,
    tierSource: 'league-projection',
    tierDropoffScore: index === 3 || index === 7 ? 0.78 : 0.24,
    tierDropoffPoints: index === 3 || index === 7 ? 13.5 : 3.2,
    nextPickSurvivalProbability: asProbability(Math.max(0.14, 0.76 - index * 0.06)),
    nextPickNumber: 56,
    nextPickLabel: '6.6',
    picksUntilNextPick: 10,
    leagueAdjustedMarketRank: 49 + index,
    leagueMarketDelta: index % 3 === 0 ? -2 : 1,
    leaguePositionTendency: 'Primary League timing fixture',
    survivalModelSource: 'league-history',
    historicalExpectedPick: 50 + index,
    consensusMarketPick: 51 + index,
    sleeperTimingPick: 52 + index,
    survivalModelSampleSize: 70,
    ceilingScore: 276 - index * 7.5,
    floorScore: 198 - index * 6.5,
    upsideScore: 72 - index * 3,
    // The catalog's 1-10 risk scale; every demo player still reads as high risk.
    uncertaintyScore: Math.min(10, 7 + index * 0.5),
    injuryRiskScore: Math.min(10, 8 + index * 0.5),
    predictionSource: 'fantasypros',
    newsStatus: 'healthy',
    stackPartnerTeam: fixture.team,
    highlightLevel: index < 2 ? 'strong-buy' : index < 5 ? 'good-value' : 'neutral',
  })
);

const READY_SOURCES = {
  'trusted-rankings': {
    availability: 'available',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
    detail: 'Fixed visual ranking fixture.',
  },
  'canonical-player-identities': {
    availability: 'available',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
    detail: 'Fixed visual identity fixture.',
    dependencies: [
      { key: 'trusted-rankings', label: 'Trusted rankings', timestamp: VISUAL_SOURCE_TIMESTAMP },
      { key: 'sleeper-player-directory', label: 'Sleeper player directory', timestamp: VISUAL_SOURCE_TIMESTAMP },
    ],
  },
  'primary-league-settings': {
    availability: 'available',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
  },
  'confirmed-keeper-supply': {
    availability: 'available',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
  },
  'experimental-predictions': {
    availability: 'available',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
    detail: 'Fixed visual prediction fixture.',
    dependencies: [
      { key: 'trusted-rankings', label: 'Trusted rankings', timestamp: VISUAL_SOURCE_TIMESTAMP },
      { key: 'canonical-player-identities', label: 'Canonical player identities', timestamp: VISUAL_SOURCE_TIMESTAMP },
      { key: 'team-environment', label: 'Team environment', timestamp: VISUAL_SOURCE_TIMESTAMP },
    ],
  },
  'contract-context': {
    availability: 'available',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
    detail: 'Fixed visual contract fixture.',
  },
  'sportsbook-context': {
    availability: 'available',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
    detail: 'Fixed visual sportsbook fixture.',
  },
} as const;

export const VISUAL_READY_REPORT = evaluateDraftReadiness(
  { sources: READY_SOURCES },
  VISUAL_NOW
);

const VISUAL_STALE_TIMESTAMP = new Date(VISUAL_NOW - 6 * 24 * 60 * 60 * 1000).toISOString();

/** Mirrors a session started without the live preflight and connected to a Sleeper mock. */
export const VISUAL_BLOCKED_REPORT = evaluateDraftReadiness({
  sources: {
    ...READY_SOURCES,
    'trusted-rankings': {
      availability: 'available',
      timestamp: VISUAL_STALE_TIMESTAMP,
      detail: 'Fixed visual ranking fixture, intentionally stale for this capture.',
    },
    'canonical-player-identities': {
      availability: 'available',
      timestamp: VISUAL_STALE_TIMESTAMP,
      detail: 'Fixed visual identity fixture, intentionally stale for this capture.',
    },
    'primary-league-settings': {
      availability: 'missing',
      timestamp: null,
      detail: 'Connect the Primary League draft to load provider-confirmed settings.',
    },
  },
}, VISUAL_NOW);

const VISUAL_SETUP_ACTIONS: DraftSetupActions = {
  openLeagueSetup: () => undefined,
  openDraftConnection: () => undefined,
};

const VISUAL_DATA_FRESHNESS = [
  createDataFreshnessItem({
    key: 'fantasypros',
    label: 'FantasyPros rankings and projections',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
    maxAgeHours: 24,
    refreshCommand: 'pnpm refresh:fantasypros',
    requiredForLiveDraft: true,
  }, VISUAL_NOW),
  createDataFreshnessItem({
    key: 'identity',
    label: 'Player identity map',
    timestamp: VISUAL_SOURCE_TIMESTAMP,
    maxAgeHours: 24,
    refreshCommand: 'pnpm data:identity',
    requiredForLiveDraft: true,
  }, VISUAL_NOW),
];

export const VISUAL_PLAYER_DATA: PlayerDataQueryResult = {
  players: [...VISUAL_PLAYERS],
  shadowPlayers: [],
  seasonRangeById: new Map(VISUAL_PLAYERS.map((player, index) => [player.id,
    { floor: player.projectedPoints - 28 - index * 2, projection: player.projectedPoints, ceiling: player.projectedPoints + 34 + index }])),
  expertRanksById: new Map(VISUAL_PLAYERS.map((player, index) => [player.id, { best: 38 + index, worst: 61 + index * 2, average: 47.4 + index }])),
  sportsbookSnapshot: undefined,
  isLoading: false,
  isReadinessPending: false,
  isError: false,
  error: null,
  dataInfo: {
    fantasyProsRefreshedAt: VISUAL_SOURCE_TIMESTAMP,
    fantasyProsSource: 'visual-fixture',
    fantasyProsSourceType: 'api',
    sleeperFetchedAt: VISUAL_SOURCE_TIMESTAMP,
    marketAdpRefreshedAt: VISUAL_SOURCE_TIMESTAMP,
    marketAdpSource: 'visual-fixture',
    marketAdpFormat: 'ppr',
    marketAdpCount: VISUAL_PLAYERS.length,
    marketAdpError: null,
    leagueSettingsFingerprint: 'visual-primary-league',
    fantasyProsCount: VISUAL_PLAYERS.length,
    sleeperCount: VISUAL_PLAYERS.length,
    sportsbookCapturedAt: VISUAL_SOURCE_TIMESTAMP,
    sportsbookIsFresh: true,
    sportsbookOverUnderCount: 0,
    sportsbookMilestoneCount: 0,
    contractsError: null,
    sportsbookError: null,
    predictionModelVersion: 'visual-fixture-v1',
    predictionGeneratedAt: VISUAL_SOURCE_TIMESTAMP,
    shadowRecommendationAvailable: false,
    recommendationFallback: 'fantasypros-ecr-market',
    recommendationPolicyReason: 'Fixed visual fixture.',
    shadowLoggingEnabled: false,
    predictionFreshness: 'ready',
    predictionDependencies: { rankingsRefreshedAt: VISUAL_SOURCE_TIMESTAMP, identitiesGeneratedAt: VISUAL_SOURCE_TIMESTAMP, teamEnvironmentGeneratedAt: VISUAL_SOURCE_TIMESTAMP },
    shadowLoggingSeason: 2026,
    predictionTargetSeason: 2026,
    shadowLoggingBlockedReason: null,
    shadowLoggingEndpoint: '',
    predictionsError: null,
    dataFreshness: VISUAL_DATA_FRESHNESS,
    readinessSources: READY_SOURCES,
    readinessWarnings: [],
  },
};

/** Player data still loading, for render checks of each loading state against its loaded fixture. */
export const VISUAL_LOADING_PLAYER_DATA: PlayerDataQueryResult = {
  ...VISUAL_PLAYER_DATA,
  players: [],
  isLoading: true,
  isReadinessPending: true,
};

function createFixtureHistory(): RecordedDraftPick[] {
  return Array.from({ length: 46 }, (_, index) => {
    const pickNumber = index + 1;
    const teamIndex = createSlotSequence({ type: 'snake', teams: 10, rounds: Math.ceil(pickNumber / 10) }).at(pickNumber).teamIndex;
    const managerPositions: Readonly<Record<number, Player['position']>> = { 5: 'RB', 16: 'RB', 25: 'QB', 36: 'WR', 45: 'TE' };
    const position = managerPositions[pickNumber] ?? (['RB', 'WR', 'QB', 'TE'] as const)[index % 4] ?? 'WR';
    return {
      pickNumber,
      playerId: `visual-drafted-${String(pickNumber)}`,
      playerName: `Drafted Player ${String(pickNumber)}`,
      position,
      teamIndex,
      teamName: teamIndex === 4 ? 'My Team' : `Team ${String(teamIndex + 1)}`,
      timestamp: VISUAL_NOW,
      source: 'sync',
    };
  });
}

/** `superflex` lets QBs fill the fixture league's FLEX slots, for render checks of superflex leagues. */
type VisualLeague = 'standard' | 'superflex';

export function getVisualLeague(search: string): VisualLeague {
  return new URLSearchParams(search).get('league') === 'superflex' ? 'superflex' : 'standard';
}

export function createVisualDraftStore(league: VisualLeague = 'standard'): DraftStoreApi {
  const store = createDraftStore();
  const draftHistory = createFixtureHistory();
  const { config } = store.getState();
  store.setState({
    ...(league === 'superflex' ? {
      config: {
        ...config,
        rosterRequirements: {
          ...config.rosterRequirements,
          FLEX: { ...config.rosterRequirements.FLEX, eligiblePositions: [...FLEX_GROUPS.superflex] },
        },
      },
    } : {}),
    sessionMode: 'mock',
    draftProgress: { anchor: { kind: 'carry', pickNumber: 47 }, historyLength: draftHistory.length },
    draftHistory,
    shortlistedPlayerIds: ['visual-player-2', 'visual-player-6'],
    keepersInitialized: true,
  });
  return store;
}

type VisualRefreshState = Extract<DraftDataRefreshState, 'idle' | 'running' | 'failed'>;

function visualRefreshStatus(state: VisualRefreshState): DraftDataRefreshStatus {
  const startedAt = state === 'idle' ? null : new Date(VISUAL_NOW - 20_000).toISOString();
  return {
    state,
    steps: DRAFT_DATA_REFRESH_STEPS.map((step, index) => ({
      key: step.key,
      label: step.label,
      state: state === 'idle' ? 'pending' : index === 0 ? 'succeeded' : index === 1 ? state : 'pending',
    })),
    startedAt,
    finishedAt: state === 'failed' ? new Date(VISUAL_NOW).toISOString() : null,
    error: state === 'failed' ? 'FantasyPros rankings failed.' : null,
    detail: state === 'failed' ? 'Error: FantasyPros returned 503 Service Unavailable\n    at fetchRankings (scripts/src/refresh-fantasypros-snapshot.ts)' : null,
  };
}

export type VisualRoute =
  | { readonly screen: 'header'; readonly state: 'draft' | 'assistant' }
  | { readonly screen: 'board'; readonly state: 'mid-draft' }
  | { readonly screen: 'late-board'; readonly state: 'late-draft' }
  | { readonly screen: 'assistant'; readonly state: AssistantLens }
  /** The Assistant once every pick is in: the draft review. */
  | { readonly screen: 'review'; readonly state: 'finished-draft' }
  | { readonly screen: 'mobile-draft'; readonly state: 'draft' }
  /** The desktop draft room with the setup checklist open above the player pool. */
  | { readonly screen: 'draft'; readonly state: 'checklist' }
  | { readonly screen: 'mobile-assistant'; readonly state: AssistantLens }
  | { readonly screen: 'readiness'; readonly state: 'blocked' | 'ready'; readonly refresh: VisualRefreshState }
  | { readonly screen: 'loading'; readonly state: 'draft' | 'assistant' | 'sidepanel' }
  | { readonly screen: 'not-found'; readonly state: 'not-found' };

export function getVisualRoute(pathname: string, search: string): VisualRoute {
  const state = new URLSearchParams(search).get('state');
  if (pathname === '/__visual/header') {
    return { screen: 'header', state: state === 'assistant' ? 'assistant' : 'draft' };
  }
  if (pathname === '/__visual/board-late') return { screen: 'late-board', state: 'late-draft' };
  if (pathname === '/__visual/board') {
    return { screen: 'board', state: 'mid-draft' };
  }
  if (pathname === '/__visual/assistant') {
    return {
      screen: 'assistant',
      state: state === 'compare' || state === 'roster' || state === 'why' ? state : 'wait',
    };
  }
  if (pathname === '/__visual/review') return { screen: 'review', state: 'finished-draft' };
  if (pathname === '/__visual/draft' && state === 'checklist') {
    return { screen: 'draft', state: 'checklist' };
  }
  if (pathname === '/__visual/mobile/draft') {
    return { screen: 'mobile-draft', state: 'draft' };
  }
  if (pathname === '/__visual/mobile/assistant') {
    return {
      screen: 'mobile-assistant',
      state: state === 'compare' || state === 'roster' || state === 'why' ? state : 'wait',
    };
  }
  if (pathname === '/__visual/loading') {
    return { screen: 'loading', state: state === 'assistant' || state === 'sidepanel' ? state : 'draft' };
  }
  if (pathname === '/__visual/readiness') {
    const refresh = new URLSearchParams(search).get('refresh');
    return {
      screen: 'readiness',
      state: state === 'ready' ? 'ready' : 'blocked',
      refresh: refresh === 'running' || refresh === 'failed' ? refresh : 'idle',
    };
  }
  return { screen: 'not-found', state: 'not-found' };
}

function Header({ route }: { readonly route: 'draft' | 'assistant' }): React.ReactElement {
  return (
    <DraftHeader
      route={route}
      onNavigate={() => undefined}
      secondaryControls={(
        <>
          <DraftGlossary />
          <RosterSettings />
        </>
      )}
    />
  );
}

function DraftWorkspaceFixture(): React.ReactElement {
  return (
    <>
      <Header route="draft" />
      <DraftWorkspace roundWindowSize={VISUAL_BOARD_ROUNDS} onOpenAssistant={() => undefined} />
    </>
  );
}

function AssistantFixture({ lens, selectedPlayerId }: { readonly lens: AssistantLens; readonly selectedPlayerId: string | null }): React.ReactElement {
  return (
    <>
      <Header route="assistant" />
      <AssistantPage
        initialLens={lens}
        initialSelectedPlayerId={selectedPlayerId}
        onReturnToDraft={() => undefined}
      />
    </>
  );
}

/**
 * The demo fixture opens on its first player. A break-UI dataset replaces the catalog, so it opens on the leader
 * instead: selecting a demo player it no longer has would show the missing-player notice.
 */
function VisualRouteContent({ route, selectedPlayerId }: { readonly route: VisualRoute; readonly selectedPlayerId: string | null }): React.ReactElement {
  switch (route.screen) {
    case 'header':
      return <Header route={route.state} />;
    case 'board':
      return (
        <main className="w-full p-4">
          <DraftBoard roundWindowSize={VISUAL_BOARD_ROUNDS} />
        </main>
      );
    case 'late-board':
      return <><Header route="draft" /><DraftWorkspace onOpenAssistant={() => undefined} /></>;
    case 'assistant':
    case 'mobile-assistant':
      return <AssistantFixture lens={route.state} selectedPlayerId={selectedPlayerId} />;
    case 'review':
      return <AssistantFixture lens="wait" selectedPlayerId={null} />;
    case 'mobile-draft':
      return <DraftWorkspaceFixture />;
    case 'draft':
      return (
        <DraftSetupActionsContext.Provider value={VISUAL_SETUP_ACTIONS}>
          <Header route="draft" />
          <DraftWorkspace
            roundWindowSize={VISUAL_BOARD_ROUNDS}
            onOpenAssistant={() => undefined}
            setupChecklist={<DraftReadinessBlockedNotice readiness={VISUAL_BLOCKED_REPORT} />}
          />
        </DraftSetupActionsContext.Provider>
      );
    case 'readiness': {
      const report = route.state === 'blocked'
        ? VISUAL_BLOCKED_REPORT
        : VISUAL_READY_REPORT;
      return (
        <main className="mx-auto w-full max-w-4xl p-4">
          <DraftSetupActionsContext.Provider value={VISUAL_SETUP_ACTIONS}>
            <DraftReadinessBlockedNotice readiness={report} />
          </DraftSetupActionsContext.Provider>
        </main>
      );
    }
    case 'loading':
      return route.state === 'draft'
        ? <DraftWorkspaceFixture />
        : route.state === 'assistant'
          ? <><Header route="assistant" /><AssistantSkeleton analysisTab="wait" /></>
          : <SidePanelSkeleton />;
    case 'not-found':
      return <main className="p-4">Visual fixture not found.</main>;
  }
}

function VisualReadySignal(): null {
  React.useEffect(() => {
    let cancelled = false;
    let readyTimeout: number | null = null;
    const markReady = (): void => {
      readyTimeout = window.setTimeout(() => {
        if (cancelled) return;
        window.__VISUAL_READY__ = true;
        document.documentElement.setAttribute('data-visual-ready', '');
      }, 0);
    };

    if ('fonts' in document) {
      void document.fonts.ready.then(markReady);
    } else {
      markReady();
    }

    return () => {
      cancelled = true;
      if (readyTimeout !== null) window.clearTimeout(readyTimeout);
      window.__VISUAL_READY__ = false;
      document.documentElement.removeAttribute('data-visual-ready');
    };
  }, []);
  return null;
}

/** The Assistant fixtures, where `?data=` picks a break-UI dataset; other screens ignore it. */
function isBreakUiScreen(pathname: string): boolean {
  return pathname === '/__visual/assistant' || pathname === '/__visual/mobile/assistant';
}

export function VisualApp(): React.ReactElement {
  const [{ draftStore, playerData, breakUi }] = React.useState(() => {
    const draftStore = createVisualDraftStore(getVisualLeague(window.location.search));
    // `?lens=best-player` opens the fixture on another Decision Lens, for render checks of the decision hero.
    const lens = new URLSearchParams(window.location.search).get('lens');
    if (lens === 'best-pick' || lens === 'best-player' || lens === 'ranked-fit') draftStore.setState({ decisionLens: lens });
    // `?data=worst|empty|one|huge` swaps the Assistant fixture's catalog and draft for a break-UI dataset.
    const breakUi = isBreakUiScreen(window.location.pathname) ? getBreakUiDataset(window.location.search) : null;
    const playerData = window.location.pathname === '/__visual/board-late'
      ? { ...VISUAL_PLAYER_DATA, players: seedLateBoard(draftStore, VISUAL_PLAYERS, VISUAL_NOW) }
      : window.location.pathname === '/__visual/review'
        ? { ...VISUAL_PLAYER_DATA, players: seedFinishedDraft(draftStore, VISUAL_PLAYERS, VISUAL_NOW) }
      : breakUi && breakUi !== 'demo'
        ? { ...VISUAL_PLAYER_DATA, players: seedBreakUiData(breakUi, draftStore, VISUAL_PLAYERS, VISUAL_NOW) }
        : VISUAL_PLAYER_DATA;
    return { draftStore, playerData, breakUi };
  });
  const [workspace] = React.useState(() => createWorkspace({ draftStore }));
  const route = React.useMemo(
    () => getVisualRoute(window.location.pathname, window.location.search),
    []
  );
  const requestRefreshStatus = React.useCallback(
    () => Promise.resolve(visualRefreshStatus(route.screen === 'readiness' ? route.refresh : 'idle')),
    [route]
  );
  const [queryClient] = React.useState(() => {
    const client = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          staleTime: Infinity,
        },
      },
    });
    client.setQueryData(['league-survival-model', 'primary-league'], null, { updatedAt: VISUAL_NOW });
    return client;
  });

  return (
    // `?theme=dark` renders a fixture in the dark palette.
    <ThemeProvider initialTheme={route.screen === 'late-board' ? 'system' : new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light'} persist={false}>
      <QueryClientProvider client={queryClient}>
        <DraftDataRefreshRequestContext.Provider value={requestRefreshStatus}>
          <WorkspaceProvider workspace={workspace}>
            <PlayerDataFixtureProvider value={route.screen === 'loading' ? VISUAL_LOADING_PLAYER_DATA : playerData}>
              <NotificationProvider>
                <TooltipProvider>
                  <LiveDraftSyncProvider>
                    {/* Readiness has no sources until player data loads, so loading screens are also blocked. */}
                    <DraftDecisionProvider readiness={route.screen === 'loading' ? VISUAL_BLOCKED_REPORT : VISUAL_READY_REPORT}>
                      <div className="min-h-screen bg-background text-foreground" data-visual-screen={route.screen}>
                        <VisualRouteContent route={route} selectedPlayerId={breakUi && breakUi !== 'demo' ? null : VISUAL_PLAYERS[0]?.id ?? null} />
                      </div>
                      {breakUi ? <BreakUiToggle current={breakUi} /> : null}
                      <VisualReadySignal />
                    </DraftDecisionProvider>
                  </LiveDraftSyncProvider>
                </TooltipProvider>
              </NotificationProvider>
            </PlayerDataFixtureProvider>
          </WorkspaceProvider>
        </DraftDataRefreshRequestContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
