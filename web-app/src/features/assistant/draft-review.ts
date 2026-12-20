import { KICKER_DEFENSE_POSITIONS, OFFENSIVE_POSITIONS, POSITIONS, type Player, type Position, type RosterRequirements } from '@fantasy-draft/shared/league';
import { getPlayerAdp } from '@/lib/player-status';
import { getPlayerRisk } from '@/lib/player-risk';
import { buildLineup, byeWindow, ordinal, rankedPositions, type Lineup, type SlotGroup } from './roster-needs';

/** The player facts the review reads. `Player` satisfies it. */
export type ReviewPlayer = Pick<Player,
  'id' | 'name' | 'position' | 'projectedPoints' | 'ceilingScore' | 'byeWeek' | 'consensusAdp' | 'marketAdp' |
  'valueOverReplacement' | 'injuryRiskScore' | 'uncertaintyScore' | 'predictionSource'>;

export interface ReviewPick {
  readonly pickNumber: number;
  readonly playerId: string;
  readonly teamIndex: number;
  /** Keeper slots are decided before the draft: they never count as a steal, a reach or a missed chance. */
  readonly keeper: boolean;
}

export type Grade = 'A+' | 'A' | 'A−' | 'B+' | 'B' | 'B−' | 'C+' | 'C' | 'D' | 'F';

/**
 * Letter grades by league percentile, (teams − rank) / (teams − 1): 1 is first, 0 is last. The first entry whose
 * minimum the percentile reaches wins. In a 10-team league: 1st A+, 2nd A, 3rd A−, 4th B+, 5th B, 6th B−, 7th C+,
 * 8th C, 9th D, 10th F.
 */
export const GRADE_THRESHOLDS: readonly { readonly min: number; readonly grade: Grade }[] = [
  { min: 0.95, grade: 'A+' },
  { min: 0.85, grade: 'A' },
  { min: 0.75, grade: 'A−' },
  { min: 0.65, grade: 'B+' },
  { min: 0.5, grade: 'B' },
  { min: 0.4, grade: 'B−' },
  { min: 0.3, grade: 'C+' },
  { min: 0.2, grade: 'C' },
  { min: 0.1, grade: 'D' },
  { min: -Infinity, grade: 'F' },
];

/** A pick this many spots past (or before) its ADP is a steal (or a reach). */
export const ADP_GAP_THRESHOLD = 10;
const LIST_LIMIT = 3;

export function gradeForRank(rank: number, teamCount: number): Grade {
  const percentile = teamCount <= 1 ? 1 : (teamCount - rank) / (teamCount - 1);
  return GRADE_THRESHOLDS.find((step) => percentile >= step.min)?.grade ?? 'F';
}

/** Hundredths of a point, so float noise in a sum never splits a tie. */
const hundredths = (points: number): number => Math.round(points * 100);

/** 1 is best; equal values share a rank. */
function rankOf(value: number, all: readonly number[]): number {
  return 1 + all.filter((other) => hundredths(other) > hundredths(value)).length;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? sorted[middle] ?? 0 : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export interface GroupReview {
  readonly group: SlotGroup;
  /** Starter points indexed by team, independent of league sort order. */
  readonly teamPoints: readonly number[];
  readonly points: number;
  readonly rank: number;
  readonly vsMedian: number;
  readonly grade: Grade;
}

export interface AdpGap<P extends ReviewPlayer = ReviewPlayer> {
  readonly pickNumber: number;
  readonly label: string;
  readonly player: P;
  readonly adp: number;
  /** Pick number minus ADP: positive is a steal (taken later than the market), negative a reach. */
  readonly gap: number;
}

export interface MissedValue<P extends ReviewPlayer = ReviewPlayer> {
  readonly label: string;
  readonly taken: P;
  readonly missed: P;
  /** Where the missed player went, or null when nobody drafted him. */
  readonly missedLabel: string | null;
  /** Value over replacement the missed player had over the one taken. */
  readonly edge: number;
}

export interface LeagueRow {
  readonly teamIndex: number;
  readonly name: string;
  readonly isMine: boolean;
  readonly points: number;
  readonly rank: number;
  readonly vsMedian: number;
}

export interface DraftReview<P extends ReviewPlayer = ReviewPlayer> {
  readonly grade: Grade;
  readonly rank: number;
  readonly teamCount: number;
  readonly points: number;
  readonly vsMedian: number;
  readonly groups: readonly GroupReview[];
  readonly starters: readonly P[];
  readonly gaps: readonly AdpGap<P>[];
  readonly steals: readonly AdpGap<P>[];
  readonly reaches: readonly AdpGap<P>[];
  readonly wentWell: readonly string[];
  readonly couldImprove: readonly string[];
  readonly waiverTargets: readonly P[];
  readonly league: readonly LeagueRow[];
}

export interface DraftReviewInput<P extends ReviewPlayer> {
  /** Every team's players, keepers included, by team index. */
  readonly teamRosters: readonly (readonly P[])[];
  readonly picks: readonly ReviewPick[];
  /** Players nobody drafted. */
  readonly undrafted: readonly P[];
  readonly playerById: ReadonlyMap<string, P>;
  readonly myTeamIndex: number;
  readonly requirements: RosterRequirements;
  readonly pickLabel: (pickNumber: number) => string;
  readonly teamNames: ReadonlyMap<number, string>;
}

const GROUP_ORDER: readonly SlotGroup[] = [...OFFENSIVE_POSITIONS, 'FLEX', ...KICKER_DEFENSE_POSITIONS];

function groupPoints(lineup: Lineup): Map<SlotGroup, number> {
  const points = new Map<SlotGroup, number>();
  for (const slot of lineup.slots) points.set(slot.group, (points.get(slot.group) ?? 0) + (slot.player?.projectedPoints ?? 0));
  return points;
}

const round = (value: number): number => Math.round(value);
const signed = (value: number): string => (round(value) > 0 ? `+${String(round(value))}` : round(value) < 0 ? `−${String(Math.abs(round(value)))}` : '0');
const vsMedianText = (value: number): string =>
  round(value) === 0 ? 'level with the median' : `${signed(value)} vs the median`;

/** The post-draft report: grades from league rank, ADP steals and reaches, and short rule-based takeaways. */
export function buildDraftReview<P extends ReviewPlayer>(input: DraftReviewInput<P>): DraftReview<P> | null {
  const { teamRosters, picks, undrafted, playerById, myTeamIndex, requirements, pickLabel, teamNames } = input;
  const mine = teamRosters[myTeamIndex];
  const teamCount = teamRosters.length;
  if (!mine || teamCount === 0) return null;

  const lineups = teamRosters.map((roster) => buildLineup(roster, requirements));
  const totals = lineups.map((lineup) => lineup.points);
  const myLineup = buildLineup(mine, requirements);
  const leagueMedian = median(totals);
  const rank = rankOf(myLineup.points, totals);

  // Starter slot groups, FLEX included; K and DEF only when the league starts them and someone rostered one.
  const byGroup = lineups.map(groupPoints);
  const groups = GROUP_ORDER.flatMap((group): GroupReview[] => {
    const starts = group === 'FLEX' ? requirements.FLEX.starters > 0 : requirements[group].starters > 0;
    if (!starts) return [];
    if ((group === 'K' || group === 'DEF') && !teamRosters.some((roster) => roster.some((player) => player.position === group))) return [];
    const all = byGroup.map((points) => points.get(group) ?? 0);
    const points = all[myTeamIndex] ?? 0;
    const groupRank = rankOf(points, all);
    return [{ group, teamPoints: all, points, rank: groupRank, vsMedian: points - median(all), grade: gradeForRank(groupRank, teamCount) }];
  });

  // Steals and reaches: my own drafted (not kept) picks against ADP; players without one are skipped.
  const myPicks = picks.filter((pick) => pick.teamIndex === myTeamIndex && !pick.keeper)
    .sort((first, second) => first.pickNumber - second.pickNumber);
  const gaps = myPicks.flatMap((pick): AdpGap<P>[] => {
    const player = playerById.get(pick.playerId);
    const adp = player ? getPlayerAdp(player) : null;
    return player && adp !== null ? [{ pickNumber: pick.pickNumber, label: pickLabel(pick.pickNumber), player, adp, gap: pick.pickNumber - adp }] : [];
  });
  const steals = gaps.filter((item) => item.gap >= ADP_GAP_THRESHOLD).sort((first, second) => second.gap - first.gap).slice(0, LIST_LIMIT);
  const reaches = gaps.filter((item) => item.gap <= -ADP_GAP_THRESHOLD).sort((first, second) => first.gap - second.gap).slice(0, LIST_LIMIT);

  const starters = myLineup.slots.flatMap((slot) => (slot.player ? [slot.player] : []));
  const startable = new Set<Position>(rankedPositions(requirements));
  const positionGroups = groups.filter((item) => item.group !== 'FLEX');
  const strongest = [...positionGroups].sort((first, second) => first.rank - second.rank || second.vsMedian - first.vsMedian)[0];
  const weakest = [...positionGroups].sort((first, second) => second.rank - first.rank || first.vsMedian - second.vsMedian)[0];
  const half = teamCount / 2;

  // Byes: the week with the most starters out.
  const window = byeWindow(starters);
  let worstBye: { readonly week: number; readonly out: readonly P[] } | null = null;
  if (window) {
    for (let week = window.first; week <= window.last; week += 1) {
      const out = starters.filter((player) => player.byeWeek === week);
      if (!worstBye || out.length > worstBye.out.length) worstBye = { week, out };
    }
  }

  const wentWell: string[] = [];
  const couldImprove: string[] = [];
  if (teamCount > 1 && strongest && strongest.rank <= half) {
    wentWell.push(`${strongest.group} starters rank ${ordinal(strongest.rank)} of ${String(teamCount)}, ${vsMedianText(strongest.vsMedian)}.`);
  }
  const steal = steals[0];
  if (steal) wentWell.push(`${steal.player.name} at ${steal.label}, ${String(round(steal.gap))} picks after his ADP.`);
  if (worstBye && worstBye.out.length <= 1 && starters.length > 1) wentWell.push('No bye week costs you more than one starter.');

  if (teamCount > 1 && weakest && weakest.rank > half) {
    couldImprove.push(`${weakest.group} starters rank ${ordinal(weakest.rank)} of ${String(teamCount)}, ${vsMedianText(weakest.vsMedian)}.`);
  }
  const missed = findMissedValue({ myPicks, picks, undrafted, playerById, startable, pickLabel });
  if (missed) {
    const where = missed.missedLabel === null ? 'went undrafted' : `went at ${missed.missedLabel}`;
    couldImprove.push(`At ${missed.label} you took ${missed.taken.name}; ${missed.missed.name} ${where} and is worth ${String(round(missed.edge))} more points over a fill-in starter.`);
  }
  if (worstBye && worstBye.out.length >= 2) {
    couldImprove.push(`Week ${String(worstBye.week)} has ${String(worstBye.out.length)} starters on bye: ${worstBye.out.map((player) => player.name).join(', ')}.`);
  }
  const reach = reaches[0];
  if (reach) couldImprove.push(`${reach.player.name} at ${reach.label}, ${String(Math.abs(round(reach.gap)))} picks before his ADP.`);
  const emptySlots = myLineup.slots.filter((slot) => slot.player === null);
  if (emptySlots.length > 0) {
    couldImprove.push(`${String(emptySlots.length)} starting ${emptySlots.length === 1 ? 'slot is' : 'slots are'} empty: ${emptySlots.map((slot) => slot.label).join(', ')}.`);
  }
  const risky = starters.filter((player) => getPlayerRisk(player)?.level === 'high');
  if (risky.length > 0) {
    couldImprove.push(`${String(risky.length)} ${risky.length === 1 ? 'starter is' : 'starters are'} rated high risk: ${risky.map((player) => player.name).join(', ')}.`);
  }
  // Depth: a position the league starts two or more of (RB and WR by default) with nobody behind its starters.
  for (const position of POSITIONS) {
    const count = requirements[position].starters;
    if (count < 2 || myLineup.bench.some((player) => player.position === position)) continue;
    couldImprove.push(`No ${position} on the bench behind your ${String(count)} starters.`);
  }

  // Waiver targets: the best undrafted players at your weakest one or two positions.
  const byRankDesc = [...positionGroups].sort((first, second) => second.rank - first.rank || first.vsMedian - second.vsMedian);
  const weakPositions = byRankDesc.filter((item, index) => index === 0 || (index === 1 && item.rank > half))
    .map((item) => item.group as Position);
  const waiverTargets = undrafted.filter((player) => weakPositions.includes(player.position) && player.projectedPoints > 0)
    .sort((first, second) => second.projectedPoints - first.projectedPoints)
    .slice(0, LIST_LIMIT);

  const league = teamRosters.map((_, teamIndex): LeagueRow => {
    const points = totals[teamIndex] ?? 0;
    return {
      teamIndex,
      name: teamIndex === myTeamIndex ? 'You' : teamNames.get(teamIndex) ?? `Team ${String(teamIndex + 1)}`,
      isMine: teamIndex === myTeamIndex,
      points,
      rank: rankOf(points, totals),
      vsMedian: points - leagueMedian,
    };
  }).sort((first, second) => first.rank - second.rank || first.teamIndex - second.teamIndex);

  return {
    grade: gradeForRank(rank, teamCount),
    rank,
    teamCount,
    points: myLineup.points,
    vsMedian: myLineup.points - leagueMedian,
    groups,
    starters,
    gaps,
    steals,
    reaches,
    wentWell: wentWell.slice(0, LIST_LIMIT),
    couldImprove: couldImprove.slice(0, LIST_LIMIT),
    waiverTargets,
    league,
  };
}

/**
 * The pick where a player still on the board (drafted later, or never) had the largest value-over-replacement edge
 * over the one you took, at a position your lineup can start. Null when no pick was beaten.
 */
export function findMissedValue<P extends ReviewPlayer>(input: {
  readonly myPicks: readonly ReviewPick[];
  readonly picks: readonly ReviewPick[];
  readonly undrafted: readonly P[];
  readonly playerById: ReadonlyMap<string, P>;
  readonly startable: ReadonlySet<Position>;
  readonly pickLabel: (pickNumber: number) => string;
}): MissedValue<P> | null {
  const { myPicks, picks, undrafted, playerById, startable, pickLabel } = input;
  const drafted = picks.filter((pick) => !pick.keeper).flatMap((pick): { player: P; pickNumber: number | null }[] => {
    const player = playerById.get(pick.playerId);
    return player && startable.has(player.position) ? [{ player, pickNumber: pick.pickNumber }] : [];
  });
  const pool = [...drafted, ...undrafted.filter((player) => startable.has(player.position)).map((player) => ({ player, pickNumber: null as number | null }))];
  let best: MissedValue<P> | null = null;
  for (const pick of myPicks) {
    const taken = playerById.get(pick.playerId);
    if (!taken) continue;
    for (const option of pool) {
      if (option.pickNumber !== null && option.pickNumber <= pick.pickNumber) continue;
      const edge = option.player.valueOverReplacement - taken.valueOverReplacement;
      if (edge >= 1 && (!best || edge > best.edge)) {
        best = {
          label: pickLabel(pick.pickNumber),
          taken,
          missed: option.player,
          missedLabel: option.pickNumber === null ? null : pickLabel(option.pickNumber),
          edge,
        };
      }
    }
  }
  return best;
}
