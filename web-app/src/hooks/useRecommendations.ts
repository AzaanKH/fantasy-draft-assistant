import { useDraftState } from '@/workspace/WorkspaceProvider';
import { useDraftView } from '@/workspace/useDraftView';
import { DRAFT_DISPLAY } from '@/lib/demo-mode';
import { useMemo } from 'react';
import { getNextPickAvailability, type NextPickAvailability } from '@/lib/next-pick-availability';
import {
  POSITIONS,
  type Position,
} from '@fantasy-draft/shared/league';
import {
  type Recommendation,
} from '@fantasy-draft/shared/draft';
import {
  applyLeagueSurvivalModel,
  getRecommendationBoard,
  type RecommendationContext,
  type RecommendationResult,
  type RecommendationSelection,
} from '@fantasy-draft/shared/draft';
import { useLeagueTimingEvidence } from './useLeagueTimingEvidence';
import { usePlayerDataQuery } from './usePlayerData';
import { useTeamNeeds } from './useTeamNeeds';

const EMPTY_SELECTION: RecommendationSelection = {
  policy: 'league-aware-score',
};

const EMPTY_RECOMMENDATIONS: RecommendationResult = {
  draftNow: [],
  rbIntentionalReaches: [],
  bestAvailable: [],
  rankedFit: [],
  marketValues: [],
  marketStashes: [],
  byNeed: [],
  selection: EMPTY_SELECTION,
};

/** Recommendations stop once the manager has no selection left to make. */
export function hasRemainingDraftDecision(
  currentPick: number,
  totalPicks: number,
  rosterSize: number,
  totalRounds: number
): boolean {
  return currentPick <= totalPicks && rosterSize < totalRounds;
}

interface PositionRecommendationDecision {
  readonly recommendations: readonly Recommendation[];
  readonly bestAvailable: readonly Recommendation[];
  readonly rankedFit: readonly Recommendation[];
  readonly selection: RecommendationSelection;
}

export function useRecommendations(limit: number = 5, enabled: boolean = true): {
  draftNow: readonly Recommendation[];
  rbIntentionalReaches: readonly Recommendation[];
  bestAvailable: readonly Recommendation[];
  rankedFit: readonly Recommendation[];
  marketValues: readonly Recommendation[];
  marketStashes: readonly Recommendation[];
  byNeed: readonly Recommendation[];
  selection: RecommendationSelection;
  positionRecommendationStates: Readonly<Record<Position, PositionRecommendationDecision>>;
  topPick: Recommendation | null;
  /** Every available player's next-pick availability from the survival model; empty while recommendations are off. */
  nextPickAvailabilityById: ReadonlyMap<string, NextPickAvailability>;
  isLoading: boolean;
} {
  const { players, isLoading: playersLoading, isReadinessPending } = usePlayerDataQuery();
  const { needs, isLoading: needsLoading } = useTeamNeeds();
  const available = useDraftView((view) => view.available);
  const config = useDraftState((state) => state.config);
  const currentPick = useDraftView((view) => view.currentPick);
  const myRoster = useDraftView((view) => view.myRoster);
  const sessionMode = useDraftState((state) => state.sessionMode);
  const mockSurvivalProbabilities = useDraftState(
    (state) => state.mockSurvivalProbabilities
  );
  const isMyTurn = useDraftView((view) => view.isMyTurn);
  const keeperPickNumbers = useDraftView((view) => view.keeperPickNumbers);
  const rosterSize = useMemo(
    () => POSITIONS.map(position => myRoster[position]).reduce(
      (total, playerIds) => total + playerIds.length,
      0
    ),
    [myRoster]
  );
  const rosterPlayers = useMemo(() => {
    const playersById = new Map(players.map((player) => [player.id, player]));
    return POSITIONS.map(position => myRoster[position]).flatMap((ids) =>
      ids.flatMap((id: string) => {
        const player = playersById.get(id);
        return player
          ? [{
              id: player.id,
              position: player.position,
              projectedPoints: player.projectedPoints,
              ceilingScore: player.ceilingScore,
            }]
          : [];
      })
    );
  }, [myRoster, players]);
  const timingEvidence = useLeagueTimingEvidence(enabled);

  const availablePlayers = useMemo(() => {
    if (!enabled) return [];
    const leagueAdjustedPool = applyLeagueSurvivalModel(players, timingEvidence.model, {
      currentPick,
      myPickPosition: config.myPickPosition,
      totalTeams: config.totalTeams,
      totalRounds: config.totalRounds,
      draftType: config.draftType,
      occupiedPickNumbers: keeperPickNumbers,
    });
    const availableIds = new Set(available.map(player => player.id));
    const leagueAdjusted = leagueAdjustedPool.filter(player => availableIds.has(player.id));
    if (sessionMode !== 'mock' || !timingEvidence.model) return leagueAdjusted;
    return leagueAdjusted.map((player) => {
      const mockProbability = mockSurvivalProbabilities[player.id];
      return mockProbability === undefined
        ? player
        : {
            ...player,
            nextPickSurvivalProbability: mockProbability,
            survivalModelSource: 'league-history' as const,
          };
    });
  }, [enabled, players, available, timingEvidence.model, currentPick, config.myPickPosition, config.totalTeams, config.totalRounds, config.draftType, keeperPickNumbers, mockSurvivalProbabilities, sessionMode]);

  const nextPickAvailabilityById = useMemo(
    () => new Map(availablePlayers.map((player) => [player.id, getNextPickAvailability(player)])),
    [availablePlayers]
  );

  const recommendationContext = useMemo<RecommendationContext>(() => ({
      currentPick,
      totalPicks: config.totalTeams * config.totalRounds,
      totalTeams: config.totalTeams,
      isMyTurn,
      requirements: config.rosterRequirements,
      rosterPlayers,
      selectionsRemaining: Math.max(0, config.totalRounds - rosterSize),
      rosterCounts: {
        QB: myRoster.QB.length,
        RB: myRoster.RB.length,
        WR: myRoster.WR.length,
        TE: myRoster.TE.length,
        K: myRoster.K.length,
        DEF: myRoster.DEF.length,
      },
  }), [currentPick, config.totalTeams, config.totalRounds, config.rosterRequirements, isMyTurn, myRoster, rosterPlayers, rosterSize]);

  const recommendationsEnabled = enabled && hasRemainingDraftDecision(
    currentPick,
    config.totalTeams * config.totalRounds,
    rosterSize,
    config.totalRounds
  );

  const { recommendations, positionRecommendationStates } = useMemo(() => {
    const decisions = {} as Record<Position, PositionRecommendationDecision>;
    if (!recommendationsEnabled) {
      for (const position of POSITIONS) {
        decisions[position] = {
          recommendations: [],
          bestAvailable: [],
          rankedFit: [],
          selection: EMPTY_SELECTION,
        };
      }
      return {
        recommendations: EMPTY_RECOMMENDATIONS,
        positionRecommendationStates: decisions,
      };
    }
    const board = getRecommendationBoard(
      availablePlayers,
      needs,
      limit,
      recommendationContext,
      DRAFT_DISPLAY
    );
    for (const position of POSITIONS) {
      const result = board.byPosition[position];
      decisions[position] = {
        recommendations: result.draftNow,
        bestAvailable: result.bestAvailable,
        rankedFit: result.rankedFit,
        selection: result.selection,
      };
    }
    return {
      recommendations: board.overall,
      positionRecommendationStates: decisions,
    };
  }, [availablePlayers, recommendationsEnabled, needs, limit, recommendationContext]);

  const topPick = recommendations.draftNow[0]
    ?? recommendations.byNeed[0]
    ?? recommendations.bestAvailable[0]
    ?? null;

  return {
    ...recommendations,
    positionRecommendationStates,
    topPick,
    nextPickAvailabilityById,
    // Disabled because readiness has no data yet is still loading: only a settled failure may show the blocked notice.
    isLoading: enabled
      ? playersLoading || needsLoading || timingEvidence.isLoading
      : playersLoading || needsLoading || isReadinessPending,
  };
}
