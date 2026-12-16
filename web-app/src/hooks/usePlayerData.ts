import { currentSeason } from '@fantasy-draft/shared/league';
import { shadowSeasonEligibility, type ShadowPredictionDependencies, type ShadowPredictionFreshness } from '@fantasy-draft/shared/draft';
import { useConnectionState, useDraftState } from '@/workspace/WorkspaceProvider';
import { mergeCoreSources, seasonRangesById, type CorePlayerDataSources } from '@fantasy-draft/shared/draft';
import type { SeasonRange } from '@fantasy-draft/shared/draft';
import { expertRanksById as joinExpertRanks, seasonRangeArtifactReady, usableSeasonRanges } from '@/lib/season-range';
import { createDataFreshnessItem, type DataFreshnessItem } from '@/lib/data-freshness';
import {
  type DraftReadinessSourceObservation,
  type DraftReadinessWarningInput,
  evaluateDraftReadiness,
} from '@fantasy-draft/shared/catalog';
import { useLeagueTimingEvidence } from './useLeagueTimingEvidence';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react';
import { IS_DEMO, RANKINGS_SOURCE, RANKING_LABELS, DRAFT_DISPLAY } from '@/lib/demo-mode';
import { READINESS_MINIMUMS, createSafeRecommendationPolicy, formatIdentityCoverage, isTrustedRankingSourceType } from '@fantasy-draft/shared/catalog';
import {
  fetchContractData,
  fetchFantasyProsSnapshot,
  fetchMarketAdp,
  fetchPlayerIdentityData,
  fetchPredictionData,
  fetchRecommendationPolicy,
  fetchSleeperData,
  fetchSportsbookSnapshot,
  fetchTeamEnvData,
  getMarketAdpFormat,
} from '@/lib/player-data/queries';

const SAFE_RECOMMENDATION_POLICY = createSafeRecommendationPolicy(DRAFT_DISPLAY);

const NO_SEASON_RANGES: ReadonlyMap<string, SeasonRange> = new Map();

function normalizeTimestamp(value: string | null | undefined): string | null {
  const parsed = Date.parse(value ?? '');
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function useLivePlayerDataQuery() {
  const leagueSettings = useDraftState((state) => state.leagueSettings);
  const totalTeams = useDraftState((state) => state.config.totalTeams);
  const rosterRequirements = useDraftState(
    (state) => state.config.rosterRequirements
  );
  const fantasyProsQuery = useQuery({
    queryKey: ['fantasypros-snapshot'],
    queryFn: fetchFantasyProsSnapshot,
    staleTime: Infinity, // Data doesn't change during draft
  });

  const sleeperQuery = useQuery({
    queryKey: ['sleeper-adp'],
    queryFn: fetchSleeperData,
    staleTime: Infinity,
  });

  const teamEnvQuery = useQuery({
    queryKey: ['team-environment'],
    queryFn: fetchTeamEnvData,
    staleTime: Infinity,
  });

  const connection = useConnectionState((state) => state.connection);
  // The static demo ships no contract context and has no API server.
  const contractQuery = useQuery({
    queryKey: ['contracts'],
    queryFn: fetchContractData,
    staleTime: Infinity,
    enabled: !IS_DEMO,
  });

  const identityQuery = useQuery({
    queryKey: ['player-identity'],
    queryFn: fetchPlayerIdentityData,
    staleTime: Infinity,
  });
  const recommendationPolicyQuery = useQuery({
    queryKey: ['recommendation-policy'],
    queryFn: fetchRecommendationPolicy,
    staleTime: Infinity,
  });
  const predictionQuery = useQuery({
    queryKey: ['predictions'],
    queryFn: () => fetchPredictionData(),
    staleTime: Infinity,
    enabled: recommendationPolicyQuery.data?.shadowLogging.enabled === true &&
      connection?.draftPosition != null &&
      fantasyProsQuery.isSuccess && identityQuery.isSuccess,
  });
  // The season range is display only: its own request in every mode (demo, preview, live), never the shadow-gated
  // one above, so the model never reaches live ordering.
  const seasonRangeQuery = useQuery({
    queryKey: ['season-ranges'],
    queryFn: () => fetchPredictionData(),
    staleTime: Infinity,
    enabled: fantasyProsQuery.isSuccess && identityQuery.isSuccess,
  });
  const sportsbookQuery = useQuery({
    queryKey: ['sportsbook-snapshot'],
    queryFn: fetchSportsbookSnapshot,
    staleTime: Infinity,
    enabled: !IS_DEMO,
  });
  const marketAdpFormat = getMarketAdpFormat(
    leagueSettings.scoringRules.receiving.reception
  );
  const marketAdpSeason =
    fantasyProsQuery.data?.metadata.season ?? currentSeason();
  const marketAdpTeams = Math.max(8, Math.min(14, totalTeams));
  const marketAdpQuery = useQuery({
    queryKey: [
      'fantasy-football-calculator-adp',
      marketAdpFormat,
      marketAdpTeams,
      marketAdpSeason,
    ],
    queryFn: () => fetchMarketAdp(
      marketAdpFormat,
      marketAdpTeams,
      marketAdpSeason
    ),
    staleTime: 60 * 60 * 1000,
    retry: 1,
    // Market ADP is optional: a settings change makes a new key, and the last format's rows stay merged until the
    // new ones arrive. Waiting for the snapshot keeps its season from re-keying (and refetching) the request.
    placeholderData: keepPreviousData,
    enabled: !IS_DEMO && !fantasyProsQuery.isLoading,
  });

  const effectiveRecommendationPolicy =
    recommendationPolicyQuery.data ?? SAFE_RECOMMENDATION_POLICY;
  // The demo is a fixed snapshot, so it stays valid after its season ends.
  const season = IS_DEMO
    ? fantasyProsQuery.data?.metadata.season ?? currentSeason()
    : currentSeason();
  const rankingsTimestamp = fantasyProsQuery.data?.metadata.refreshedAt;
  const identityTimestamp = identityQuery.data?.generatedAt;
  const sleeperTimestamp = sleeperQuery.data?.fetchedAt;
  const teamEnvironmentTimestamp = teamEnvQuery.data?.generatedAt;
  const readinessSources = useMemo(() => ({
    'trusted-rankings': {
      availability: fantasyProsQuery.isError
        ? 'missing'
        : fantasyProsQuery.data &&
            fantasyProsQuery.data.metadata.season === season &&
            fantasyProsQuery.data.rankings.length >= READINESS_MINIMUMS.rankings &&
            isTrustedRankingSourceType(RANKINGS_SOURCE, fantasyProsQuery.data.metadata.sourceType)
          ? 'available'
          : fantasyProsQuery.data
            ? 'invalid'
            : 'missing',
      timestamp: rankingsTimestamp,
      detail: fantasyProsQuery.error?.message ?? (IS_DEMO
        ? `Expected at least ${String(READINESS_MINIMUMS.rankings)} demo rankings from the bundled demo dataset.`
        : `Expected at least ${String(READINESS_MINIMUMS.rankings)} current-season rankings from the FantasyPros API or reviewed manual refresh.`),
    },
    'canonical-player-identities': {
      availability: identityQuery.isError
        ? 'missing'
        : identityQuery.data &&
            identityQuery.data.season === season &&
            identityQuery.data.players.length >= READINESS_MINIMUMS.identities &&
            identityQuery.data.coverage.fantasyProsRankingMatchRate >= READINESS_MINIMUMS.identityRankingMatchRate &&
            identityQuery.data.coverage.matchedDefenses === READINESS_MINIMUMS.defenses
          ? 'available'
          : identityQuery.data
            ? 'invalid'
            : 'missing',
      timestamp: identityTimestamp,
      detail: identityQuery.error?.message ??
        `Expected at least ${String(READINESS_MINIMUMS.identities)} identities, ${formatIdentityCoverage()} ranked-player coverage, and all ${String(READINESS_MINIMUMS.defenses)} defenses.`,
      dependencies: [
        { key: 'trusted-rankings', label: 'Trusted rankings', timestamp: rankingsTimestamp },
        { key: 'sleeper-player-directory', label: 'Sleeper player directory', timestamp: sleeperTimestamp },
      ],
    },
    'experimental-predictions': {
      availability: predictionQuery.isError
        ? 'missing'
        : predictionQuery.data && predictionQuery.data.players.length >= READINESS_MINIMUMS.predictions
          ? 'available'
          : predictionQuery.data
            ? 'invalid'
            : 'missing',
      timestamp: predictionQuery.data?.generatedAt,
      detail: predictionQuery.error?.message ??
        `Expected a model version and at least ${String(READINESS_MINIMUMS.predictions)} experimental prediction rows.`,
      dependencies: [
        { key: 'trusted-rankings', label: 'Trusted rankings', timestamp: rankingsTimestamp },
        { key: 'canonical-player-identities', label: 'Canonical player identities', timestamp: identityTimestamp },
        { key: 'team-environment', label: 'Team environment', timestamp: teamEnvironmentTimestamp },
      ],
    },
    'contract-context': {
      availability: contractQuery.isError
        ? 'missing'
        : contractQuery.data && contractQuery.data.players.length >= READINESS_MINIMUMS.contracts
          ? 'available'
          : contractQuery.data
            ? 'invalid'
            : 'missing',
      timestamp: contractQuery.data?.generatedAt ?? contractQuery.data?.scrapedAt,
      detail: contractQuery.error?.message ?? `Expected at least ${String(READINESS_MINIMUMS.contracts)} contract-context rows.`,
    },
    'sportsbook-context': {
      availability: sportsbookQuery.isError
        ? 'missing'
        : sportsbookQuery.data && sportsbookQuery.data.metadata.season === season &&
            sportsbookQuery.data.overUnder.length > 0 &&
            sportsbookQuery.data.milestones.length > 0
          ? 'available'
          : sportsbookQuery.data
            ? 'invalid'
            : 'missing',
      timestamp: sportsbookQuery.data?.metadata.capturedAt,
      detail: sportsbookQuery.error?.message ??
        'Expected non-empty current-season sportsbook markets.',
    },
  } as const satisfies Readonly<Partial<Record<
    'trusted-rankings' |
    'canonical-player-identities' |
    'experimental-predictions' |
    'contract-context' |
    'sportsbook-context',
    DraftReadinessSourceObservation
  >>>), [
    season,
    fantasyProsQuery.data, fantasyProsQuery.error, fantasyProsQuery.isError,
    identityQuery.data, identityQuery.error, identityQuery.isError,
    predictionQuery.data, predictionQuery.error, predictionQuery.isError,
    contractQuery.data, contractQuery.error, contractQuery.isError,
    sportsbookQuery.data, sportsbookQuery.error, sportsbookQuery.isError,
    rankingsTimestamp, identityTimestamp, sleeperTimestamp, teamEnvironmentTimestamp,
  ]);

  const timingEvidence = useLeagueTimingEvidence(false);
  const readinessWarnings = useMemo(() => {
    const warnings: DraftReadinessWarningInput[] = [];
    if (sleeperQuery.isError) {
      warnings.push({
        key: 'sleeper-player-directory',
        label: 'Sleeper player directory',
        sourceLabel: 'Sleeper player directory',
        message: sleeperQuery.error.message,
        correctiveAction: 'Run `pnpm refresh:sleeper`.',
      });
    }
    if (teamEnvQuery.isError) {
      warnings.push({
        key: 'team-environment',
        label: 'Team environment',
        sourceLabel: 'Derived team environment',
        message: teamEnvQuery.error.message,
        correctiveAction: 'Run `pnpm refresh:team-env`.',
      });
    }
    if (recommendationPolicyQuery.isError) {
      warnings.push({
        key: 'recommendation-policy',
        label: 'Recommendation policy',
        sourceLabel: 'Runtime recommendation policy',
        message: recommendationPolicyQuery.error.message,
        correctiveAction: 'Restore the recommendation policy configuration.',
      });
    }
    for (const [key, label, messages] of [
      ['experimental-predictions', 'Experimental predictions', predictionQuery.data?.warnings],
      ['sleeper-player-directory', 'Sleeper player directory', sleeperQuery.data?.warnings],
      ['team-environment', 'Team environment', teamEnvQuery.data?.warnings],
      ['contract-context', 'Contract context', contractQuery.data?.warnings],
      ['sportsbook-context', 'Sportsbook context', sportsbookQuery.data?.decodeWarnings],
      ['market-adp', 'Market ADP', marketAdpQuery.data?.warnings],
      ['league-survival-model', 'League survival model', timingEvidence.warnings],
    ] as const) {
      for (const message of messages ?? []) warnings.push({ key, label, sourceLabel: label, message });
    }
    return warnings;
  }, [
    predictionQuery.data, sleeperQuery.data, teamEnvQuery.data, contractQuery.data, sportsbookQuery.data, marketAdpQuery.data, timingEvidence.warnings,
    sleeperQuery.error, sleeperQuery.isError,
    teamEnvQuery.error, teamEnvQuery.isError,
    recommendationPolicyQuery.error, recommendationPolicyQuery.isError,
  ]);

  const optionalReadiness = evaluateDraftReadiness({
    sources: {
      ...readinessSources,
      'primary-league-settings': { availability: 'available', timestamp: new Date().toISOString() },
      'confirmed-keeper-supply': { availability: 'available', timestamp: new Date().toISOString() },
    },
    enforceMaxAge: !IS_DEMO,
  });
  const predictionsReadiness = optionalReadiness.optionalSignals.find(
    (item) => item.key === 'experimental-predictions'
  );
  const predictionsReady = predictionsReadiness?.status === 'ready';
  // Shadow Recommendations never control live ordering, so a prediction artifact that is only older than its
  // dependencies or past the live age limit is still logged, with that freshness on the row. Keeping the season's
  // evaluation evidence is worth more than requiring a rebuild the draft-day preflight does not do.
  // The artifact's recorded target season decides eligibility; its build time cannot, because the season rolls over
  // on March 1 while a model is often built before or rebuilt after that.
  const shadowSeason = predictionQuery.data
    ? shadowSeasonEligibility({
        workspace: season,
        artifact: predictionQuery.data.season,
        policy: effectiveRecommendationPolicy.shadowLogging.season,
      })
    : null;
  const predictionFreshness = ((): ShadowPredictionFreshness | null => {
    const problem = predictionsReadiness?.problem;
    if (problem === undefined || !shadowSeason?.eligible) return null;
    if (problem === null) return 'ready';
    return problem === 'older-than-dependency' || problem === 'stale' ? problem : null;
  })();
  const predictionsLoggable = predictionFreshness !== null;
  const predictionDependencies = useMemo<ShadowPredictionDependencies>(() => ({
    rankingsRefreshedAt: normalizeTimestamp(rankingsTimestamp),
    identitiesGeneratedAt: normalizeTimestamp(identityTimestamp),
    teamEnvironmentGeneratedAt: normalizeTimestamp(teamEnvironmentTimestamp),
  }), [rankingsTimestamp, identityTimestamp, teamEnvironmentTimestamp]);
  const sportsbookReady = optionalReadiness.optionalSignals.find(
    (item) => item.key === 'sportsbook-context'
  )?.status === 'ready';

  const dataFreshness = useMemo<readonly DataFreshnessItem[]>(() => [
    createDataFreshnessItem({
      key: 'fantasypros',
      label: IS_DEMO ? `Rankings and projections (${RANKING_LABELS.source})` : 'FantasyPros rankings and projections',
      timestamp: fantasyProsQuery.data?.metadata.refreshedAt,
      maxAgeHours: 24,
      refreshCommand: 'pnpm refresh:fantasypros',
      requiredForLiveDraft: true,
    }),
    createDataFreshnessItem({
      key: 'sleeper',
      label: 'Sleeper player directory',
      timestamp: sleeperQuery.data?.fetchedAt,
      maxAgeHours: 24,
      refreshCommand: 'pnpm refresh:sleeper',
      requiredForLiveDraft: false,
    }),
    createDataFreshnessItem({
      key: 'ffc-adp',
      label: 'Fantasy Football Calculator ADP',
      timestamp: marketAdpQuery.data?.refreshedAt,
      maxAgeHours: 24,
      refreshCommand: 'Reconnect to the local sync server',
      requiredForLiveDraft: false,
    }),
    createDataFreshnessItem({
      key: 'identity',
      label: 'Player identity map',
      timestamp: identityQuery.data?.generatedAt,
      maxAgeHours: 24,
      refreshCommand: 'pnpm data:identity',
      requiredForLiveDraft: true,
    }),
    createDataFreshnessItem({
      key: 'team-environment',
      label: 'Team environment',
      timestamp: teamEnvQuery.data?.generatedAt,
      maxAgeHours: 24 * 14,
      refreshCommand: 'pnpm refresh:team-env',
      requiredForLiveDraft: false,
    }),
    createDataFreshnessItem({
      key: 'predictions',
      label: 'Prediction model',
      timestamp: predictionQuery.data?.generatedAt,
      maxAgeHours: 24 * 7,
      refreshCommand: 'pnpm model:dataset',
      requiredForLiveDraft: false,
    }),
    createDataFreshnessItem({
      key: 'contracts',
      label: 'Contract context',
      timestamp: contractQuery.data?.generatedAt ?? contractQuery.data?.scrapedAt,
      maxAgeHours: 24 * 7,
      refreshCommand: 'pnpm refresh:contracts',
      requiredForLiveDraft: false,
    }),
    createDataFreshnessItem({
      key: 'sportsbook',
      label: 'Sportsbook markets',
      timestamp: sportsbookQuery.data?.metadata.capturedAt,
      maxAgeHours: 48,
      refreshCommand: 'pnpm import:sportsbook',
      requiredForLiveDraft: false,
    }),
  ], [
    contractQuery.data?.generatedAt,
    contractQuery.data?.scrapedAt,
    fantasyProsQuery.data?.metadata.refreshedAt,
    identityQuery.data?.generatedAt,
    marketAdpQuery.data?.refreshedAt,
    predictionQuery.data?.generatedAt,
    sleeperQuery.data?.fetchedAt,
    sportsbookQuery.data?.metadata.capturedAt,
    teamEnvQuery.data?.generatedAt,
  ]);
  const sportsbookIsFresh = sportsbookReady;
  // Only the required merge inputs gate the merge. Merging while the Sleeper directory is in flight would match every
  // ranked player against an empty list and report them all missing; team environment and market ADP are optional
  // and merge in when they arrive, so a slow or failing optional source never blanks the board.
  const mergeInputsPending = sleeperQuery.isLoading;
  const isLoading =
    fantasyProsQuery.isLoading || identityQuery.isLoading || mergeInputsPending;

  const isError =
    fantasyProsQuery.isError ||
    identityQuery.isError;
  // Readiness reads every source as "missing" until its first response, so a pending request is not a failure. Only
  // the core readiness inputs (rankings and identities) and the Sleeper directory the merge needs hold it back: an
  // optional source (market ADP, team environment, predictions, contracts, sportsbook, the policy file) that is slow
  // must never keep the Assistant on its skeleton or hide the blocked-readiness recovery screen. They fill in later.
  const isReadinessPending = [fantasyProsQuery, identityQuery, sleeperQuery].some((query) => query.isLoading);

  const error =
    fantasyProsQuery.error ?? identityQuery.error;

  // Optional evidence must not change the core player array's identity.
  const coreSources = useMemo<CorePlayerDataSources | null>(() => {
    if (!fantasyProsQuery.data || !identityQuery.data || mergeInputsPending) return null;
    return {
      onWarning: (message) => { console.warn(message); },
      rankings: fantasyProsQuery.data.rankings,
      projections: fantasyProsQuery.data.projections,
      news: fantasyProsQuery.data.news,
      sleeperPlayers: sleeperQuery.data?.players ?? [],
      teamEnvironments: teamEnvQuery.data?.teams ?? {},
      fantasyProsAdp: fantasyProsQuery.data.adp,
      identities: identityQuery.data.players,
      leagueContext: {
        marketAdp: marketAdpQuery.data?.players ?? [],
        scoringRules: leagueSettings.scoringRules,
        totalTeams,
        rosterRequirements,
      },
    };
  }, [fantasyProsQuery.data, identityQuery.data, mergeInputsPending, sleeperQuery.data, teamEnvQuery.data,
    marketAdpQuery.data?.players, leagueSettings.scoringRules, totalTeams, rosterRequirements]);
  const players = useMemo(() => coreSources ? mergeCoreSources(coreSources, []) : [], [coreSources]);
  const shadowPlayers = useMemo(() =>
    coreSources && connection?.draftPosition != null && predictionsLoggable && effectiveRecommendationPolicy.shadowLogging.enabled
      ? mergeCoreSources(coreSources, predictionQuery.data?.players ?? [])
      : [],
  [coreSources, connection?.draftPosition, predictionsLoggable, effectiveRecommendationPolicy.shadowLogging.enabled, predictionQuery.data?.players]);

  // Beside the players, not on them: ranges arriving later never change the core array the recommendations read.
  const seasonRangeArtifact = seasonRangeQuery.data;
  const seasonRangeById = useMemo(() => {
    if (!seasonRangeArtifact || !seasonRangeArtifactReady(seasonRangeArtifact, {
      season,
      dependencies: [rankingsTimestamp, identityTimestamp, teamEnvironmentTimestamp],
      now: Date.now(),
      enforceMaxAge: !IS_DEMO,
    })) return NO_SEASON_RANGES;
    return usableSeasonRanges(players, seasonRangesById(players, seasonRangeArtifact.players, identityQuery.data?.players));
  }, [seasonRangeArtifact, season, rankingsTimestamp, identityTimestamp, teamEnvironmentTimestamp, players, identityQuery.data?.players]);

  const rankings = fantasyProsQuery.data?.rankings;
  const expertRanksById = useMemo(() => joinExpertRanks(players, rankings ?? []), [players, rankings]);

  return {
    players,
    shadowPlayers,
    seasonRangeById,
    expertRanksById,
    sportsbookSnapshot: sportsbookReady ? sportsbookQuery.data : undefined,
    isLoading,
    isReadinessPending,
    isError,
    error,
    dataInfo: {
      fantasyProsRefreshedAt: fantasyProsQuery.data?.metadata.refreshedAt,
      fantasyProsSource: fantasyProsQuery.data?.metadata.source,
      fantasyProsSourceType: fantasyProsQuery.data?.metadata.sourceType,
      sleeperFetchedAt: sleeperQuery.data?.fetchedAt,
      marketAdpRefreshedAt: marketAdpQuery.data?.refreshedAt,
      marketAdpSource: marketAdpQuery.data?.source ?? 'fantasypros-fallback',
      marketAdpFormat,
      marketAdpCount: marketAdpQuery.data?.players.length ?? 0,
      marketAdpError: marketAdpQuery.error ?? null,
      leagueSettingsFingerprint: leagueSettings.fingerprint,
      fantasyProsCount: fantasyProsQuery.data?.metadata.rankingCount ?? 0,
      sleeperCount: sleeperQuery.data?.playerCount ?? 0,
      sportsbookCapturedAt: sportsbookQuery.data?.metadata.capturedAt,
      sportsbookIsFresh,
      sportsbookOverUnderCount: sportsbookQuery.data?.metadata.overUnderCount ?? 0,
      sportsbookMilestoneCount: sportsbookQuery.data?.metadata.milestoneCount ?? 0,
      contractsError: contractQuery.error ?? null,
      sportsbookError: sportsbookQuery.error ?? null,
      predictionModelVersion: predictionQuery.data?.modelVersion,
      predictionGeneratedAt: predictionQuery.data?.generatedAt,
      shadowRecommendationAvailable:
        predictionsReady && effectiveRecommendationPolicy.shadowLogging.enabled,
      recommendationFallback: effectiveRecommendationPolicy.fallback,
      recommendationPolicyReason: effectiveRecommendationPolicy.reason,
      shadowLoggingEnabled:
        effectiveRecommendationPolicy.shadowLogging.enabled &&
        predictionsLoggable,
      predictionFreshness,
      predictionDependencies,
      // Events are stamped with the season the workspace, artifact, and policy agree on; null when they do not.
      shadowLoggingSeason: shadowSeason?.eligible ? shadowSeason.season : null,
      predictionTargetSeason: predictionQuery.data?.season ?? null,
      shadowLoggingBlockedReason: shadowSeason && !shadowSeason.eligible ? shadowSeason.reason : null,
      shadowLoggingEndpoint: effectiveRecommendationPolicy.shadowLogging.endpoint,
      predictionsError: predictionQuery.error ?? null,
      dataFreshness,
      readinessSources,
      readinessWarnings,
    },
  };
}

export type PlayerDataQueryResult = ReturnType<typeof useLivePlayerDataQuery>;

const PlayerDataContext = createContext<PlayerDataQueryResult | null>(null);

export function LivePlayerDataProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const value = useLivePlayerDataQuery();
  return createElement(PlayerDataContext.Provider, { value }, children);
}

export function PlayerDataFixtureProvider({
  children,
  value,
}: {
  readonly children: ReactNode;
  readonly value: PlayerDataQueryResult;
}) {
  return createElement(PlayerDataContext.Provider, { value }, children);
}

export function usePlayerDataQuery(): PlayerDataQueryResult {
  const context = useContext(PlayerDataContext);
  if (!context) {
    throw new Error('usePlayerDataQuery must be used inside a player data provider');
  }
  return context;
}
