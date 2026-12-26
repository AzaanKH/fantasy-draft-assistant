import { asProbability, asRank, asVor, type Probability } from '../../units/brands.js';
import type { Player, NFLTeam, PlayerPrediction, Position } from '../../player.js';
import type { FantasyProsProjection, FantasyProsAdpPlayer, FantasyProsNewsItem } from '../../fantasypros.js';
import { type FantasyProsMarketStats, type SportsbookSnapshot, calculateSportsbookProjectionAdjustment } from '../../sportsbook.js';
import type { MarketAdpPlayer } from '../../market-adp.js';
import type { TeamEnvironment } from '../../team-environment.js';
import type { ECRPlayer } from '../../catalog/decoders.js';
import { type RosterRequirements, DEFAULT_ROSTER_REQUIREMENTS } from '../../draft.js';
import { type ScoringRules, DEFAULT_SCORING_RULES, calculateLeagueProjection } from '../../league/scoring.js';
import { applyDynamicValueOverReplacement, estimatePlayerPrediction } from './prediction-score.js';
import { applyPositionTiers } from './tiers.js';
import { calculateValueScore } from './value.js';
import { determineHighlightLevel } from './highlight.js';
import { isClampedName } from '../../limits.js';

export type { SleeperADPPlayer, PlayerIdentityData } from '../../catalog/decoders.js';
import type { SleeperADPPlayer, PlayerIdentityData } from '../../catalog/decoders.js';

export type { ContractPlayerData } from '../../catalog/decoders.js';
import type { ContractPlayerData } from '../../catalog/decoders.js';

export interface PlayerMergeLeagueContext {
  readonly marketAdp?: readonly MarketAdpPlayer[];
  readonly scoringRules?: ScoringRules;
  readonly totalTeams?: number;
  readonly rosterRequirements?: RosterRequirements;
}

const SLEEPER_PLACEHOLDER_RANK = 999;
const reportedUnmatchedEcrSignatures = new Set<string>();

function resolveSleeperMarketRank(sleeperAdp: number | undefined, ecrRank: number): number {
  return sleeperAdp !== undefined &&
    Number.isFinite(sleeperAdp) &&
    sleeperAdp > 0 &&
    sleeperAdp < SLEEPER_PLACEHOLDER_RANK
    ? sleeperAdp
    : ecrRank;
}

/**
 * Normalize player name for matching across data sources
 * Handles variations like "Ja'Marr Chase" vs "Ja'Marr Chase"
 */
export function normalizePlayerName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[''`]/g, "'") // Normalize apostrophes
    .replace(/jr\.?$/i, '')
    .replace(/sr\.?$/i, '')
    .replace(/iii$/i, '')
    .replace(/ii$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function createPlayerKey(name: string, team: NFLTeam): string {
  return `${normalizePlayerName(name)}|${team}`;
}

function createPlayerNamePositionKey(name: string, position: Position): string {
  return `${normalizePlayerName(name)}|${position}`;
}

function buildUniqueNamePositionMap<T extends { name: string; position: Position }>(
  players: readonly T[]
): Map<string, T> {
  const uniquePlayers = new Map<string, T>();
  const duplicateKeys = new Set<string>();

  for (const player of players) {
    if (isClampedName(player.name)) continue;
    const key = createPlayerNamePositionKey(player.name, player.position);
    if (uniquePlayers.has(key)) {
      duplicateKeys.add(key);
      uniquePlayers.delete(key);
      continue;
    }
    if (!duplicateKeys.has(key)) {
      uniquePlayers.set(key, player);
    }
  }

  return uniquePlayers;
}

/**
 * Indexes rows by normalized name and team. A clamped name never keys a row: once the text that
 * told two long names apart is cut off, only IDs can join them.
 */
function buildNameTeamMap<T extends { name: string; team: NFLTeam | null }>(
  rows: readonly T[]
): Map<string, T> {
  const map = new Map<string, T>();
  for (const row of rows) {
    if (row.team !== null && !isClampedName(row.name)) map.set(createPlayerKey(row.name, row.team), row);
  }
  return map;
}

function resolvePlayerMatch<T extends { name: string; position: Position; team: NFLTeam | null }>(
  player: { name: string; position: Position; team: NFLTeam },
  exactMap: ReadonlyMap<string, T>,
  fallbackMap: ReadonlyMap<string, T>
): T | undefined {
  if (isClampedName(player.name)) return undefined;
  const exactKey = createPlayerKey(player.name, player.team);
  const exactMatch = exactMap.get(exactKey);
  if (exactMatch) {
    return exactMatch;
  }

  const fallbackKey = createPlayerNamePositionKey(player.name, player.position);
  return fallbackMap.get(fallbackKey);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getNextPickSurvivalProbability(valueScore: number): Probability {
  return asProbability(Number(clamp(0.5 + valueScore / 50, 0.05, 0.95).toFixed(2)));
}

function getNewsStatus(status: string | undefined): Player['newsStatus'] {
  const normalized = status?.toLowerCase() ?? 'unknown';
  if (normalized.includes('question')) return 'questionable';
  if (normalized.includes('inactive')) return 'out';
  if (normalized.includes('out') || normalized.includes('injured reserve')) return 'out';
  if (normalized.includes('limited')) return 'limited';
  if (/\bactive\b/.test(normalized)) return 'healthy';
  return 'unknown';
}

/**
 * Sleeper keeps the game designation apart from the roster status: an "Active" player can be "Out". The designation
 * wins when it says something; "NA" and unknown codes fall back to the roster status.
 */
function getSleeperNewsStatus(player: SleeperADPPlayer | undefined): Player['newsStatus'] {
  switch (player?.injuryStatus?.trim().toLowerCase()) {
    case 'questionable':
    case 'doubtful':
      return 'questionable';
    case 'out':
    case 'ir':
    case 'pup':
    case 'nfi':
    case 'sus':
    case 'cov':
    case 'dnr':
      return 'out';
    default:
      return getNewsStatus(player?.status);
  }
}

interface MergePlayerDataOptions {
  readonly onWarning?: (message: string) => void;
  readonly contractPlayers?: readonly ContractPlayerData[];
  readonly modelPredictions?: readonly PlayerPrediction[];
  readonly fantasyProsAdp?: readonly FantasyProsAdpPlayer[];
  readonly identities?: readonly PlayerIdentityData[];
  readonly sportsbookSnapshot?: SportsbookSnapshot;
  readonly informationalRiskPredictions?: readonly PlayerPrediction[];
  readonly leagueContext?: PlayerMergeLeagueContext;
}

/**
 * Merge ECR, Sleeper platform proxy, Team Environment, and Contract data into Player objects
 */
export function mergePlayerData(
  ecrPlayers: readonly ECRPlayer[],
  fantasyProsProjections: readonly FantasyProsProjection[],
  fantasyProsNews: readonly FantasyProsNewsItem[],
  sleeperPlayers: readonly SleeperADPPlayer[],
  teamEnvironments: Partial<Record<NFLTeam, TeamEnvironment>>,
  {
    contractPlayers = [],
    modelPredictions = [],
    fantasyProsAdp = [],
    identities = [],
    sportsbookSnapshot,
    informationalRiskPredictions = [],
    leagueContext = {},
    onWarning,
  }: MergePlayerDataOptions = {}
): Player[] {
  const teamEnvironmentLookup: Partial<Record<NFLTeam, TeamEnvironment>> = teamEnvironments;
  const scoringRules = leagueContext.scoringRules ?? DEFAULT_SCORING_RULES;
  const rosterRequirements =
    leagueContext.rosterRequirements ?? DEFAULT_ROSTER_REQUIREMENTS;
  const totalTeams = leagueContext.totalTeams ?? 10;

  // Build lookup maps for the Sleeper platform proxy and contracts
  const sleeperMap = buildNameTeamMap(sleeperPlayers);
  const sleeperFallbackMap = buildUniqueNamePositionMap(sleeperPlayers);
  const sleeperIdMap = new Map(sleeperPlayers.map((player) => [player.playerId, player]));
  const identityByFantasyProsId = new Map(
    identities.flatMap((identity) =>
      identity.fantasyProsId ? [[identity.fantasyProsId, identity] as const] : []
    )
  );

  const adpIdMap = new Map(
    fantasyProsAdp.flatMap((player) =>
      player.fantasyProsId ? [[player.fantasyProsId, player] as const] : []
    )
  );
  const adpMap = buildNameTeamMap(fantasyProsAdp);
  const adpFallbackMap = buildUniqueNamePositionMap(fantasyProsAdp);

  const marketAdpMap = buildNameTeamMap(leagueContext.marketAdp ?? []);
  const marketAdpFallbackMap = buildUniqueNamePositionMap(
    leagueContext.marketAdp ?? []
  );

  const contractMap = buildNameTeamMap(contractPlayers);
  const contractFallbackMap = buildUniqueNamePositionMap(contractPlayers);

  const projectionMap = buildNameTeamMap(fantasyProsProjections);
  const projectionFallbackMap = buildUniqueNamePositionMap(fantasyProsProjections);

  const newsMap = buildNameTeamMap(fantasyProsNews);
  const newsFallbackMap = buildUniqueNamePositionMap(fantasyProsNews);

  const predictionIdMap = new Map<string, PlayerPrediction>();
  for (const prediction of modelPredictions) {
    if (prediction.playerId) {
      predictionIdMap.set(prediction.playerId, prediction);
    }
  }
  const predictionMap = buildNameTeamMap(modelPredictions);
  const predictionFallbackMap = buildUniqueNamePositionMap(modelPredictions);

  const riskPredictionIdMap = new Map<string, PlayerPrediction>();
  for (const prediction of informationalRiskPredictions) {
    if (prediction.playerId) {
      riskPredictionIdMap.set(prediction.playerId, prediction);
    }
  }
  const riskPredictionMap = buildNameTeamMap(informationalRiskPredictions);
  const riskPredictionFallbackMap = buildUniqueNamePositionMap(
    informationalRiskPredictions
  );

  const players: Player[] = [];
  const unmatchedEcrKeys: string[] = [];

  for (const ecr of ecrPlayers) {
    const identity = ecr.fantasyProsId
      ? identityByFantasyProsId.get(ecr.fantasyProsId)
      : undefined;
    const sleeper =
      (identity?.sleeperId ? sleeperIdMap.get(identity.sleeperId) : undefined) ??
      resolvePlayerMatch(ecr, sleeperMap, sleeperFallbackMap);
    const canonicalTeam = sleeper?.team ?? ecr.team;
    const canonicalPlayer = { ...ecr, team: canonicalTeam };
    const contract = resolvePlayerMatch(canonicalPlayer, contractMap, contractFallbackMap);
    const projection = resolvePlayerMatch(canonicalPlayer, projectionMap, projectionFallbackMap);
    const newsItem = resolvePlayerMatch(canonicalPlayer, newsMap, newsFallbackMap);
    const teamEnv = teamEnvironmentLookup[canonicalTeam];

    // Sleeper search rank remains a separate platform signal. Consensus ADP is
    // the primary observed-market input and falls back neutrally when missing.
    const sleeperSearchRank = resolveSleeperMarketRank(sleeper?.sleeperAdp, ecr.rank);
    const adp =
      (ecr.fantasyProsId ? adpIdMap.get(ecr.fantasyProsId) : undefined) ??
      resolvePlayerMatch(canonicalPlayer, adpMap, adpFallbackMap);
    const observedMarketAdp = resolvePlayerMatch(canonicalPlayer, marketAdpMap, marketAdpFallbackMap);
    const consensusAdp = observedMarketAdp?.adp ?? adp?.rank ?? sleeperSearchRank;

    if (!sleeper) {
      unmatchedEcrKeys.push(
        `${normalizePlayerName(ecr.name)}|${ecr.position}|${ecr.team}`
      );
    }

    const valueScore = calculateValueScore(ecr.rank, consensusAdp);
    const isContractYear = contract?.isContractYear ?? false;
    const highlightLevel = determineHighlightLevel(valueScore, isContractYear, teamEnv);
    const offenseScore = teamEnv?.offenseScore ?? 5;
    const nextPickSurvivalProbability = getNextPickSurvivalProbability(valueScore);
    const newsStatus = newsItem?.status ?? getSleeperNewsStatus(sleeper);
    const modelPrediction = sleeper
      ? predictionIdMap.get(sleeper.playerId)
      : undefined;
    const resolvedModelPrediction =
      modelPrediction ?? resolvePlayerMatch(canonicalPlayer, predictionMap, predictionFallbackMap);
    const informationalRiskPrediction =
      (sleeper ? riskPredictionIdMap.get(sleeper.playerId) : undefined) ??
      resolvePlayerMatch(
        canonicalPlayer,
        riskPredictionMap,
        riskPredictionFallbackMap
      );
    const leagueProjection = projection
      ? calculateLeagueProjection(projection, ecr.position, scoringRules)
      : undefined;
    const leagueProjectedPoints = leagueProjection?.projectedPoints;
    const prediction = estimatePlayerPrediction(
      {
        position: ecr.position,
        ecrRank: ecr.rank,
        positionalRank: ecr.positionalRank,
        sleeperAdp: consensusAdp,
        offenseScore,
        valueScore,
        isContractYear,
        age: sleeper?.age,
        yearsExp: sleeper?.yearsExp,
        sleeperStatus: sleeper?.status,
        newsStatus,
        fantasyProsProjection: projection,
        localLeagueProjectedPoints: leagueProjectedPoints,
        modelPrediction: resolvedModelPrediction,
        informationalRiskPrediction,
      }
    );
    const fantasyProsStats: FantasyProsMarketStats = projection
      ? {
          passingYards: projection.projectedPassingYards,
          passingTouchdowns: projection.projectedPassingTouchdowns,
          rushingYards: projection.projectedRushingYards,
          rushingTouchdowns: projection.projectedRushingTouchdowns,
          receivingYards: projection.projectedReceivingYards,
          receivingTouchdowns: projection.projectedReceivingTouchdowns,
          receptions: projection.projectedReceptions,
        }
      : {};
    const marketProjection = calculateSportsbookProjectionAdjustment({
      playerName: ecr.name,
      position: ecr.position,
      existingProjection: prediction.projectedPoints,
      fantasyProsStats,
      overUnderLines: sportsbookSnapshot?.overUnder ?? [],
      scoringRules,
    });
    const hasSportsbookAdjustment = marketProjection.markets.length > 0;

    players.push({
      id: identity?.canonicalId ?? sleeper?.playerId ?? `ecr-${String(ecr.rank)}`,
      name: ecr.name,
      position: ecr.position,
      team: canonicalTeam,
      byeWeek: ecr.byeWeek,
      ecrRank: asRank(ecr.rank),
      positionalRank: asRank(ecr.positionalRank),
      sleeperAdp: sleeperSearchRank,
      sleeperSearchRank,
      consensusAdp,
      valueScore,
      marketRank: consensusAdp,
      marketAdp: consensusAdp,
      marketAdpTrend: 0,
      isContractYear,
      contractEndYear: contract?.contractEndYear,
      offensiveEnvironmentScore: offenseScore,
      projectedPoints: marketProjection.adjustedProjection,
      ...(leagueProjection === undefined
        ? {}
        : {
            leagueScoringAdjustment:
              resolvedModelPrediction?.customScoringAdjustment ??
              leagueProjection.adjustment,
          }),
      ...(hasSportsbookAdjustment
        ? {
            preMarketProjectedPoints: prediction.projectedPoints,
            marketAdjustment: marketProjection.marketAdjustment,
            marketConfidence: asProbability(marketProjection.confidence),
            sportsbookMarketCount: marketProjection.markets.length,
          }
        : {}),
      customProjectedPoints: resolvedModelPrediction?.customProjectedPoints,
      valueOverReplacement: asVor(prediction.valueOverReplacement),
      tier: 1,
      fantasyProsTier: ecr.fantasyProsTier,
      tierDropoffScore: 0,
      tierDropoffPoints: 0,
      nextPickSurvivalProbability,
      ceilingScore: prediction.ceilingScore,
      floorScore: prediction.floorScore,
      upsideScore: prediction.upsideScore,
      uncertaintyScore: prediction.uncertaintyScore,
      injuryRiskScore: prediction.injuryRiskScore,
      predictionSource: prediction.predictionSource,
      newsStatus,
      stackPartnerTeam: canonicalTeam,
      highlightLevel,
    });
  }

  if (unmatchedEcrKeys.length > 0 && onWarning) {
    const signature = [...unmatchedEcrKeys].sort().join('\0');
    if (!reportedUnmatchedEcrSignatures.has(signature)) {
      reportedUnmatchedEcrSignatures.add(signature);
      onWarning(
        `[mergePlayerData] ${String(unmatchedEcrKeys.length)} ECR players not found in Sleeper data`
      );
    }
  }

  return applyPositionTiers(
    applyDynamicValueOverReplacement(players, totalTeams, rosterRequirements)
  );
}

/**
 * The model's season outcomes (predictions.json) in the draft's scoring: low, median and high. Display only: live
 * recommendations never read model predictions, so ranges sit beside the players instead of on them.
 */
export interface SeasonRange {
  readonly floor: number;
  readonly projection: number;
  readonly ceiling: number;
}

/**
 * Each player's model season range, keyed by player ID, for display beside the live records: the merge's own join (the
 * Sleeper ID through the player's identity, then name and team, then a unique name and position). Only predictions
 * with both a floor and a ceiling make a range.
 *
 * The artifact is scored for the Primary League, so its own league adjustment comes off and the player's, which the
 * merge worked out from the draft's rules, goes on. Otherwise the range disagrees with the projection beside it. A
 * range that can't be re-scored (no adjustment on either side) is left out.
 */
export function seasonRangesById(
  players: readonly Player[],
  predictions: readonly PlayerPrediction[],
  identities: readonly PlayerIdentityData[] = []
): ReadonlyMap<string, SeasonRange> {
  const ranged = predictions.filter((item) => item.floorProjectedPoints !== undefined && item.ceilingProjectedPoints !== undefined);
  const ranges = new Map<string, SeasonRange>();
  if (ranged.length === 0) return ranges;
  const sleeperIdByCanonicalId = new Map(identities.flatMap((identity) =>
    identity.sleeperId ? [[identity.canonicalId, identity.sleeperId] as const] : []));
  const byId = new Map(ranged.map((item) => [item.playerId, item]));
  const byNameTeam = buildNameTeamMap(ranged);
  const byNamePosition = buildUniqueNamePositionMap(ranged);
  for (const player of players) {
    const prediction = byId.get(sleeperIdByCanonicalId.get(player.id) ?? player.id) ?? resolvePlayerMatch(player, byNameTeam, byNamePosition);
    if (prediction?.floorProjectedPoints === undefined || prediction.ceilingProjectedPoints === undefined) continue;
    if (prediction.customScoringAdjustment === undefined || player.leagueScoringAdjustment === undefined) continue;
    const rescore = player.leagueScoringAdjustment - prediction.customScoringAdjustment;
    ranges.set(player.id, {
      floor: prediction.floorProjectedPoints + rescore,
      projection: (prediction.customProjectedPoints ?? prediction.projectedPoints) + rescore,
      ceiling: prediction.ceilingProjectedPoints + rescore,
    });
  }
  return ranges;
}

export function filterDrafted(
  players: Player[],
  draftedIds: ReadonlySet<string>,
  draftedPlayers: readonly {
    readonly playerName: string;
    readonly position: Position;
  }[] = []
): Player[] {
  // Clamped names cannot tell two players apart, so only their IDs mark them drafted.
  const draftedIdentityKeys = new Set(
    draftedPlayers.flatMap((player) =>
      isClampedName(player.playerName)
        ? []
        : [`${normalizePlayerName(player.playerName)}|${player.position}`]
    )
  );

  return players.filter(
    (player) =>
      !draftedIds.has(player.id) &&
      (isClampedName(player.name) ||
        !draftedIdentityKeys.has(
          `${normalizePlayerName(player.name)}|${player.position}`
        ))
  );
}
