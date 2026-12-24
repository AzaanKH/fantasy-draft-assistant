import { asVor, type Vor } from '../../units/brands.js';
import { LIVE_DRAFT_DISPLAY, type DraftDisplayContext } from '../display-context.js';
import { POSITIONS, type Position, type Player } from '../../player.js';
import type { Recommendation, RosterRequirements } from '../../draft.js';
import type { LineupPlayer } from '../../lineup-utility.js';
import {
  calculateTierAvailability,
  getTierKey,
  type TierAvailability,
} from './tiers.js';
import {
  BEST_PICK_ECR_NEIGHBORHOOD,
  evaluateBestPickPolicy,
  prepareDraftTimingAlternatives,
  type BestPickPolicyEvaluation,
  type BestPickTuning,
  type DraftTimingAlternatives,
} from './best-pick-policy.js';
import { orderLiveRankedFit } from './ranked-fit.js';

type RecommendationDiagnostics = NonNullable<Recommendation['diagnostics']>;

export interface RecommendationContext {
  readonly currentPick?: number;
  readonly totalPicks?: number;
  readonly isMyTurn?: boolean;
  readonly totalTeams?: number;
  readonly requirements?: RosterRequirements;
  readonly rosterPlayers?: readonly LineupPlayer[];
  readonly rosterCounts?: Readonly<Partial<Record<Position, number>>>;
  /** Manager selections left, including the current selection. */
  readonly selectionsRemaining?: number;
  /** Backtest-only overrides for the Best Pick starter weights. The app leaves this unset. */
  readonly bestPickTuning?: BestPickTuning;
}

export interface RecommendationResult {
  /** Roster-aware answer to "Who should I draft right now?" */
  readonly draftNow: readonly Recommendation[];
  /** Best Player ordering: the available-player ECR anchor, with no policy adjustments. */
  readonly bestAvailable: readonly Recommendation[];
  /** Ranked Fit ordering: the ECR anchor limited to players who keep a legal completed roster possible. */
  readonly rankedFit: readonly Recommendation[];
  /** Canonical policy decision that ordered the Draft Now list. */
  readonly selection: RecommendationSelection;
}

export interface RecommendationBoardResult {
  readonly overall: RecommendationResult;
  readonly byPosition: Readonly<Record<Position, RecommendationResult>>;
}

type RecommendationSelectionPolicy =
  | 'ecr-anchor'
  | 'ranked-fit'
  | 'league-aware-score'
  | 'primary-league-policy'
  | 'roster-feasibility';

export interface RecommendationSelection {
  readonly preferredPlayerId?: string;
  readonly policy: RecommendationSelectionPolicy;
  readonly ecrNeighborhood?: number;
  readonly feasibilityException?: boolean;
}

const SPECIAL_TEAMS_MAX_VOR = 20;
function getGuardedValueOverReplacement(player: Player): Vor {
  return player.position === 'K' || player.position === 'DEF'
    ? asVor(Math.min(player.valueOverReplacement, SPECIAL_TEAMS_MAX_VOR))
    : player.valueOverReplacement;
}

function getDiagnostics(
  player: Player,
  tierAvailability?: TierAvailability
): RecommendationDiagnostics {
  return {
    expertRank: player.ecrRank,
    marketRank: player.marketRank,
    marketDelta: player.valueScore,
    projectedPoints: player.projectedPoints,
    valueOverReplacement: getGuardedValueOverReplacement(player),
    tier: player.tier,
    fantasyProsTier: player.fantasyProsTier,
    tierSource: player.tierSource,
    tierDropoffPoints:
      tierAvailability?.dropoffPoints ?? player.tierDropoffPoints,
    tierRemaining: tierAvailability?.remaining,
    isLastInTier:
      tierAvailability !== undefined &&
      tierAvailability.remaining === 1 &&
      tierAvailability.nextTier !== undefined &&
      tierAvailability.isMeaningfulCliff,
    nextPickSurvivalProbability:
      player.nextPickNumber === undefined && player.survivalModelSource !== undefined
        ? undefined
        : player.nextPickSurvivalProbability,
    nextPickNumber: player.nextPickNumber,
    nextPickLabel: player.nextPickLabel,
    picksUntilNextPick: player.picksUntilNextPick,
    survivalModelSource: player.survivalModelSource,
    historicalExpectedPick: player.historicalExpectedPick,
    consensusMarketPick: player.consensusMarketPick,
    sleeperTimingPick: player.sleeperTimingPick,
    survivalModelSampleSize: player.survivalModelSampleSize,
    leagueAdjustedMarketRank: player.leagueAdjustedMarketRank,
    leagueMarketDelta: player.leagueMarketDelta,
    leaguePositionTendency: player.leaguePositionTendency,
  };
}

function buildBestPickPolicyRecommendation(
  evaluation: BestPickPolicyEvaluation,
  tierAvailability: TierAvailability | undefined,
  display: DraftDisplayContext = LIVE_DRAFT_DISPLAY
): Recommendation {
  const { RANKING_LABELS } = display;
  const { player, factors } = evaluation;
  const feasibilityLabel = factors.conservativeBoundary.feasibilityException
    ? 'Legal-roster requirement'
    : factors.conservativeBoundary.withinBoundary
      ? `Conservative ${RANKING_LABELS.inline} adjustment`
      : `Outside normal ${RANKING_LABELS.inline} window`;

  return {
    playerId: player.id,
    playerName: player.name,
    position: player.position,
    reason: [
      feasibilityLabel,
      `${RANKING_LABELS.short} #${String(player.ecrRank)}`,
      `league value +${factors.leagueValue.score.toFixed(1)}/${factors.leagueValue.maxScore.toFixed(0)}`,
      `roster fit +${factors.rosterFit.score.toFixed(1)}/${factors.rosterFit.maxScore.toFixed(0)}`,
      ...(factors.depthValue.score > 0
        ? [
            `depth value +${factors.depthValue.score.toFixed(1)}/${factors.depthValue.maxScore.toFixed(0)}`,
          ]
        : []),
      ...(factors.tierSupply.score > 0
        ? [
            `tier wait cost +${factors.tierSupply.costOfWaiting.toFixed(1)}/${factors.tierSupply.maxScore.toFixed(0)}`,
          ]
        : []),
      ...(factors.draftTiming.score > 0
        ? [
            `next-pick wait cost +${factors.draftTiming.score.toFixed(1)}/${factors.draftTiming.maxScore.toFixed(0)}`,
          ]
        : []),
    ].join(' · '),
    score: evaluation.score,
    diagnostics: {
      ...getDiagnostics(player, tierAvailability),
      costOfWaiting: factors.tierSupply.costOfWaiting,
      replacementPoints: factors.leagueValue.replacementPoints,
      expectedNextPickAlternativeValue:
        factors.draftTiming.expectedAlternative?.expectedValue,
      expectedNextPickAlternative: factors.draftTiming.expectedAlternative,
      nextPickCostOfWaiting: factors.draftTiming.costOfWaiting,
    },
    decisionFactors: factors,
  };
}

function buildBestAvailableRecommendation(
  player: Player,
  tierAvailability: TierAvailability | undefined,
  display: DraftDisplayContext = LIVE_DRAFT_DISPLAY
): Recommendation {
  const { RANKING_LABELS, IS_DEMO } = display;
  const diagnostics = getDiagnostics(player, tierAvailability);

  return {
    playerId: player.id,
    playerName: player.name,
    position: player.position,
    reason: IS_DEMO
      ? `${RANKING_LABELS.anchor} #${String(player.ecrRank)} among available players`
      : `Trusted ECR Anchor #${String(player.ecrRank)} among available players`,
    // This score is intentionally ECR-only. Diagnostics remain available for
    // comparison, but roster, timing, market, and model signals cannot reorder it.
    score: -Number(player.ecrRank),
    diagnostics,
  };
}

/**
 * A Ranked Fit entry keeps the Best Pick policy's analysis of the same player (roster fit, depth, tiers, timing) so
 * every lens explains a player the same way; only the order, reason and score are Ranked Fit's own.
 */
function buildRankedFitRecommendation(
  player: Player,
  policyAnalysis: Recommendation | undefined,
  tierAvailability: TierAvailability | undefined,
  display: DraftDisplayContext = LIVE_DRAFT_DISPLAY
): Recommendation {
  const { RANKING_LABELS, IS_DEMO } = display;
  return {
    ...policyAnalysis,
    playerId: player.id,
    playerName: player.name,
    position: player.position,
    reason: `${IS_DEMO ? RANKING_LABELS.anchor : 'Trusted ECR Anchor'} #${String(player.ecrRank)} among players who keep a legal roster`,
    // Ranked Fit only filters by roster legality; ECR alone orders the legal players.
    score: -Number(player.ecrRank),
    diagnostics: policyAnalysis?.diagnostics ?? getDiagnostics(player, tierAvailability),
  };
}

/**
 * Three recommendation lists:
 * 1. Draft Now: Combined roster-aware ranking for the current pick
 * 2. Best Player: Trusted ECR order regardless of roster need or draft timing
 * 3. Ranked Fit: ECR order among players who keep a legal completed roster possible
 *
 * @example
 * const { draftNow, bestAvailable } = getRecommendations(available, 5);
 */
export function getRecommendations(
  availablePlayers: readonly Player[],
  limit: number = 10,
  context?: RecommendationContext,
  display: DraftDisplayContext = LIVE_DRAFT_DISPLAY
): RecommendationResult {
  return calculateRecommendations(availablePlayers, limit, context, undefined, undefined, display);
}

function getLegalPlayers(
  availablePlayers: readonly Player[],
  context?: RecommendationContext
): readonly Player[] {
  const requirements = context?.requirements;
  return requirements
    ? availablePlayers.filter((player) =>
        (context.rosterCounts?.[player.position] ?? 0) <
          requirements[player.position].max
      )
    : availablePlayers;
}

/** Build the overall and position decisions with one legal pool and timing index. */
export function getRecommendationBoard(
  availablePlayers: readonly Player[],
  limit: number = 10,
  context?: RecommendationContext,
  display: DraftDisplayContext = LIVE_DRAFT_DISPLAY
): RecommendationBoardResult {
  const legalPlayers = getLegalPlayers(availablePlayers, context);
  const draftTimingAlternatives = prepareDraftTimingAlternatives(legalPlayers);
  const playersByPosition = {} as Record<Position, Player[]>;
  const legalByPosition = {} as Record<Position, Player[]>;
  for (const position of POSITIONS) {
    playersByPosition[position] = [];
    legalByPosition[position] = [];
  }
  for (const player of availablePlayers) {
    playersByPosition[player.position].push(player);
  }
  for (const player of legalPlayers) {
    legalByPosition[player.position].push(player);
  }
  const overall = calculateRecommendations(
    availablePlayers,
    limit,
    context,
    draftTimingAlternatives,
    legalPlayers,
    display
  );
  const byPosition = {} as Record<Position, RecommendationResult>;
  for (const position of POSITIONS) {
    byPosition[position] = calculateRecommendations(
      playersByPosition[position],
      limit,
      context,
      draftTimingAlternatives,
      legalByPosition[position],
      display
    );
  }
  return { overall, byPosition };
}

function calculateRecommendations(
  availablePlayers: readonly Player[],
  limit: number,
  context?: RecommendationContext,
  draftTimingAlternatives?: DraftTimingAlternatives,
  preparedLegalPlayers?: readonly Player[],
  display: DraftDisplayContext = LIVE_DRAFT_DISPLAY
): RecommendationResult {
  const legalPlayers = preparedLegalPlayers ?? getLegalPlayers(availablePlayers, context);
  const tierAvailability = calculateTierAvailability(legalPlayers);
  const availableTierAvailability = calculateTierAvailability(availablePlayers);
  const getPlayerTierAvailability = (player: Player): TierAvailability | undefined =>
    tierAvailability.get(getTierKey(player.position, player.tier));

  const bestPickPolicy = evaluateBestPickPolicy(availablePlayers, legalPlayers, {
    requirements: context?.requirements,
    rosterCounts: context?.rosterCounts,
    rosterPlayers: context?.rosterPlayers,
    selectionsRemaining: context?.selectionsRemaining,
    draftTimingAlternatives,
    tuning: context?.bestPickTuning,
  });
  const policyRecommendations = bestPickPolicy.evaluations
    .map((evaluation) => buildBestPickPolicyRecommendation(
      evaluation,
      getPlayerTierAvailability(evaluation.player),
      display
    ));
  const draftNow = [...policyRecommendations]
    .sort((a, b) =>
      Number(b.playerId === bestPickPolicy.preferredPlayerId) -
        Number(a.playerId === bestPickPolicy.preferredPlayerId) ||
      // A surplus starter (a backup QB while the lineup has a hole) lists after every candidate who can help.
      Number(a.decisionFactors?.rosterFit.surplusStarter === true) -
        Number(b.decisionFactors?.rosterFit.surplusStarter === true) ||
      b.score - a.score ||
      (a.diagnostics?.expertRank ?? Number.MAX_SAFE_INTEGER) -
        (b.diagnostics?.expertRank ?? Number.MAX_SAFE_INTEGER) ||
      a.playerName.localeCompare(b.playerName) ||
      a.playerId.localeCompare(b.playerId)
    )
    .slice(0, limit);

  const bestAvailable = [...availablePlayers]
    .map((player) => buildBestAvailableRecommendation(
      player,
      availableTierAvailability.get(getTierKey(player.position, player.tier)),
      display
    ))
    .sort((a, b) =>
      (a.diagnostics?.expertRank ?? Number.MAX_SAFE_INTEGER) -
        (b.diagnostics?.expertRank ?? Number.MAX_SAFE_INTEGER) ||
      a.playerName.localeCompare(b.playerName) ||
      a.playerId.localeCompare(b.playerId)
    )
    .slice(0, limit);

  const policyRecommendationById = new Map(policyRecommendations.map((item) => [item.playerId, item]));
  const rankedFit = orderLiveRankedFit(availablePlayers, context)
    .slice(0, limit)
    .map((player) => buildRankedFitRecommendation(
      player,
      policyRecommendationById.get(player.id),
      availableTierAvailability.get(getTierKey(player.position, player.tier)),
      display
    ));

  return {
    draftNow,
    bestAvailable,
    rankedFit,
    selection: {
      preferredPlayerId: bestPickPolicy.preferredPlayerId ?? draftNow[0]?.playerId,
      policy: bestPickPolicy.feasibilityException
        ? 'roster-feasibility'
        : 'primary-league-policy',
      ecrNeighborhood: BEST_PICK_ECR_NEIGHBORHOOD,
      feasibilityException: bestPickPolicy.feasibilityException,
    },
  };
}
