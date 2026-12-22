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
/** A sum or difference without float noise, so equal totals show the same whole number and 4.1 − 3.1 is a full point. */
const withoutNoise = (points: number): number => hundredths(points) / 100;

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

/** K and DEF: their ADP and value come from a special-teams baseline, so they are never steals, reaches or misses. */
const BASELINE_POSITIONS: ReadonlySet<Position> = new Set(KICKER_DEFENSE_POSITIONS);
export const usesAdp = (position: Position): boolean => !BASELINE_POSITIONS.has(position);

export interface RivalTeam {
  readonly teamIndex: number;
  readonly name: string;
  readonly points: number;
}

export interface GroupReview<P extends ReviewPlayer = ReviewPlayer> {
  readonly group: SlotGroup;
  /** Starter points indexed by team, independent of league sort order. */
  readonly teamPoints: readonly number[];
  readonly points: number;
  /**
   * Null when the group can't separate teams: every team ties (no projections at all included, like the demo
   * defenses at 0). Such a row shows "no projection" and stays out of grades, takeaways and waiver targets.
   */
  readonly rank: number | null;
  readonly grade: Grade | null;
  readonly vsMedian: number;
  /** My starters in this group, in lineup order. */
  readonly starters: readonly P[];
  /** The best other team here; null in a one-team league. */
  readonly rival: RivalTeam | null;
}

export interface AdpGap<P extends ReviewPlayer = ReviewPlayer> {
  readonly pickNumber: number;
  readonly label: string;
  readonly player: P;
  readonly adp: number;
  /** Pick number minus ADP: positive is a steal (taken later than the market), negative a reach. */
  readonly gap: number;
}

export interface Alternative<P extends ReviewPlayer = ReviewPlayer> {
  readonly player: P;
  /** Where he went, or null when nobody drafted him. */
  readonly label: string | null;
  /** Who took him, or null when nobody did. */
  readonly teamName: string | null;
  /** Points over a fill-in starter he had over the player taken. */
  readonly edge: number;
}

/** One of my picks with everything the Picks tab's detail panel shows. */
export interface PickReview<P extends ReviewPlayer = ReviewPlayer> {
  readonly pickNumber: number;
  readonly label: string;
  readonly player: P;
  readonly keeper: boolean;
  /** Null for keepers, K and DEF (unreliable ADP) and players without one. */
  readonly adp: number | null;
  readonly gap: number | null;
  /** The best startable player still on the board, not on my roster; null when none beat the pick by a point or more. */
  readonly alternative: Alternative<P> | null;
}

export interface MissedValue<P extends ReviewPlayer = ReviewPlayer> {
  readonly label: string;
  readonly taken: P;
  readonly missed: P;
  /** Where the missed player went, or null when nobody drafted him. */
  readonly missedLabel: string | null;
  readonly edge: number;
}

export interface LineupRow<P extends ReviewPlayer = ReviewPlayer> {
  readonly key: string;
  readonly label: string;
  readonly group: SlotGroup;
  readonly player: P | null;
}

export interface LeagueRow<P extends ReviewPlayer = ReviewPlayer> {
  readonly teamIndex: number;
  readonly name: string;
  readonly isMine: boolean;
  readonly points: number;
  readonly rank: number;
  readonly vsMedian: number;
  readonly slots: readonly LineupRow<P>[];
}

/**
 * Point totals for display, whole points unless two teams round to the same number but rank apart: those get the
 * fewest decimals that separate them, so 1,949.1 and 1,948.6 do not read as a tie. Ranks compare hundredths, so two
 * decimals are always enough.
 */
export function standingPoints(rows: readonly Pick<LeagueRow, 'points' | 'rank'>[]): string[] {
  const text = (value: number, digits: number): string =>
    value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return rows.map((row) => {
    const digits = [0, 1].find((count) => !rows.some((other) =>
      other.rank !== row.rank && text(other.points, count) === text(row.points, count))) ?? 2;
    return text(row.points, digits);
  });
}

/** Farthest a timeline dot sits from 0 before it clamps to the edge with an off-scale marker. */
export const TIMELINE_CAP = 50;

export interface TimelinePoint {
  readonly pickNumber: number;
  readonly gap: number;
  /** The gap clamped to ±limit, where the dot is drawn. */
  readonly value: number;
  readonly offScale: boolean;
}

export interface Timeline {
  /** The linear scale runs from −limit to +limit: a multiple of 10, at least 20, at most TIMELINE_CAP. */
  readonly limit: number;
  /** Five even ticks: −limit, −limit/2, 0, +limit/2, +limit. */
  readonly ticks: readonly number[];
  readonly points: readonly TimelinePoint[];
}

export function buildTimeline(gaps: readonly Pick<AdpGap, 'pickNumber' | 'gap'>[]): Timeline {
  const widest = Math.max(2 * ADP_GAP_THRESHOLD, ...gaps.map(({ gap }) => Math.abs(gap)));
  const limit = Math.min(TIMELINE_CAP, Math.ceil(widest / 10) * 10);
  return {
    limit,
    ticks: [-limit, -limit / 2, 0, limit / 2, limit],
    points: gaps.map(({ pickNumber, gap }) => ({
      pickNumber, gap, value: Math.max(-limit, Math.min(limit, gap)), offScale: Math.abs(gap) > limit,
    })),
  };
}

export interface DraftReview<P extends ReviewPlayer = ReviewPlayer> {
  readonly grade: Grade;
  readonly rank: number;
  readonly teamCount: number;
  readonly points: number;
  readonly vsMedian: number;
  readonly groups: readonly GroupReview<P>[];
  /** My starters, in lineup order. */
  readonly starters: readonly P[];
  /** Every one of my picks in draft order, keepers included. */
  readonly picks: readonly PickReview<P>[];
  /** My drafted picks with a usable ADP (no keepers, K or DEF), in draft order. */
  readonly gaps: readonly AdpGap<P>[];
  readonly timeline: Timeline;
  readonly steals: readonly AdpGap<P>[];
  readonly reaches: readonly AdpGap<P>[];
  readonly wentWell: readonly string[];
  readonly couldImprove: readonly string[];
  readonly waiverTargets: readonly P[];
  /** Best first; equal points keep team order. */
  readonly league: readonly LeagueRow<P>[];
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

/** The post-draft report: grades from league rank, ADP steals and reaches, pick details and short rule-based takeaways. */
export function buildDraftReview<P extends ReviewPlayer>(input: DraftReviewInput<P>): DraftReview<P> | null {
  const { teamRosters, picks, undrafted, playerById, myTeamIndex, requirements, pickLabel, teamNames } = input;
  const mine = teamRosters[myTeamIndex];
  const teamCount = teamRosters.length;
  if (!mine || teamCount === 0) return null;

  const teamName = (teamIndex: number): string =>
    teamIndex === myTeamIndex ? 'You' : teamNames.get(teamIndex) ?? `Team ${String(teamIndex + 1)}`;
  const lineups = teamRosters.map((roster) => buildLineup(roster, requirements));
  const totals = lineups.map((lineup) => withoutNoise(lineup.points));
  const myLineup = lineups[myTeamIndex] ?? buildLineup(mine, requirements);
  const myPoints = withoutNoise(myLineup.points);
  const leagueMedian = median(totals);
  const rank = rankOf(myPoints, totals);

  // Starter slot groups, FLEX included; K and DEF only when the league starts them and someone rostered one.
  const byGroup = lineups.map(groupPoints);
  const groups = GROUP_ORDER.flatMap((group): GroupReview<P>[] => {
    const starts = group === 'FLEX' ? requirements.FLEX.starters > 0 : requirements[group].starters > 0;
    if (!starts) return [];
    if ((group === 'K' || group === 'DEF') && !teamRosters.some((roster) => roster.some((player) => player.position === group))) return [];
    const all = byGroup.map((points) => withoutNoise(points.get(group) ?? 0));
    const points = all[myTeamIndex] ?? 0;
    const separates = new Set(all.map(hundredths)).size > 1;
    const groupRank = separates ? rankOf(points, all) : null;
    let rival: RivalTeam | null = null;
    all.forEach((value, teamIndex) => {
      if (teamIndex !== myTeamIndex && (!rival || hundredths(value) > hundredths(rival.points))) rival = { teamIndex, name: teamName(teamIndex), points: value };
    });
    return [{
      group, teamPoints: all, points, rank: groupRank, grade: groupRank === null ? null : gradeForRank(groupRank, teamCount),
      vsMedian: points - median(all), rival,
      starters: myLineup.slots.flatMap((slot) => (slot.group === group && slot.player ? [slot.player] : [])),
    }];
  });

  const myPicks = picks.filter((pick) => pick.teamIndex === myTeamIndex).sort((first, second) => first.pickNumber - second.pickNumber);
  const startable = new Set<Position>(rankedPositions(requirements));
  const pickReviews = reviewPicks({ myPicks, picks, undrafted, playerById, startable, pickLabel, teamName, myRoster: mine });

  // Steals and reaches: my own drafted (not kept) picks against ADP; K, DEF and players without an ADP are skipped.
  const gaps = pickReviews.flatMap((pick): AdpGap<P>[] =>
    pick.adp !== null && pick.gap !== null ? [{ pickNumber: pick.pickNumber, label: pick.label, player: pick.player, adp: pick.adp, gap: pick.gap }] : []);
  const steals = gaps.filter((item) => item.gap >= ADP_GAP_THRESHOLD).sort((first, second) => second.gap - first.gap).slice(0, LIST_LIMIT);
  const reaches = gaps.filter((item) => item.gap <= -ADP_GAP_THRESHOLD).sort((first, second) => first.gap - second.gap).slice(0, LIST_LIMIT);

  const starters = myLineup.slots.flatMap((slot) => (slot.player ? [slot.player] : []));
  // Only groups that separate teams earn a strength, a weakness or waiver targets.
  const positionGroups = groups.flatMap((item) => (item.group !== 'FLEX' && item.rank !== null ? [{ ...item, rank: item.rank }] : []));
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
  // A starter without a known bye could share any week, so clear byes are only claimed when every one is known.
  if (worstBye && worstBye.out.length <= 1 && starters.length > 1 && starters.every((player) => player.byeWeek > 0)) wentWell.push('No bye week costs you more than one starter.');

  // First, so the note limit below never drops it: a hole in the lineup matters more than any other note.
  const emptySlots = myLineup.slots.filter((slot) => slot.player === null);
  if (emptySlots.length > 0) {
    couldImprove.push(`${String(emptySlots.length)} starting ${emptySlots.length === 1 ? 'slot is' : 'slots are'} empty: ${emptySlots.map((slot) => slot.label).join(', ')}.`);
  }
  if (teamCount > 1 && weakest && weakest.rank > half) {
    couldImprove.push(`${weakest.group} starters rank ${ordinal(weakest.rank)} of ${String(teamCount)}, ${vsMedianText(weakest.vsMedian)}.`);
  }
  const missed = missedValue(pickReviews);
  if (missed) {
    const where = missed.missedLabel === null ? 'went undrafted' : `went at ${missed.missedLabel}`;
    couldImprove.push(`At ${missed.label} you took ${missed.taken.name}; ${missed.missed.name} ${where} and is worth ${String(round(missed.edge))} more points over a fill-in starter.`);
  }
  if (worstBye && worstBye.out.length >= 2) {
    couldImprove.push(`Week ${String(worstBye.week)} has ${String(worstBye.out.length)} starters on bye: ${worstBye.out.map((player) => player.name).join(', ')}.`);
  }
  const reach = reaches[0];
  if (reach) couldImprove.push(`${reach.player.name} at ${reach.label}, ${String(Math.abs(round(reach.gap)))} picks before his ADP.`);
  const risky = starters.filter((player) => getPlayerRisk(player)?.level === 'high');
  if (risky.length > 0) {
    couldImprove.push(`${String(risky.length)} ${risky.length === 1 ? 'starter is' : 'starters are'} rated high risk: ${risky.map((player) => player.name).join(', ')}.`);
  }
  // Depth: a position the league starts two or more of (RB and WR by default) with nobody behind its starters. An empty
  // starting slot there already has its own note.
  for (const position of POSITIONS) {
    const count = requirements[position].starters;
    if (count < 2 || emptySlots.some((slot) => slot.group === position) || myLineup.bench.some((player) => player.position === position)) continue;
    couldImprove.push(`No ${position} on the bench behind your ${String(count)} starters.`);
  }

  // Waiver targets: the best undrafted players at your weakest one or two positions.
  const byRankDesc = [...positionGroups].sort((first, second) => second.rank - first.rank || first.vsMedian - second.vsMedian);
  const weakPositions = byRankDesc.filter((item, index) => index === 0 || (index === 1 && item.rank > half))
    .map((item) => item.group as Position);
  const waiverTargets = undrafted.filter((player) => weakPositions.includes(player.position) && player.projectedPoints > 0)
    .sort((first, second) => second.projectedPoints - first.projectedPoints)
    .slice(0, LIST_LIMIT);

  const league = lineups.map((lineup, teamIndex): LeagueRow<P> => {
    const points = totals[teamIndex] ?? 0;
    return {
      teamIndex,
      name: teamName(teamIndex),
      isMine: teamIndex === myTeamIndex,
      points,
      rank: rankOf(points, totals),
      vsMedian: points - leagueMedian,
      slots: lineup.slots.map(({ key, label, group, player }) => ({ key, label, group, player })),
    };
  }).sort((first, second) => first.rank - second.rank || first.teamIndex - second.teamIndex);

  return {
    grade: gradeForRank(rank, teamCount),
    rank,
    teamCount,
    points: myPoints,
    vsMedian: myPoints - leagueMedian,
    groups,
    starters,
    picks: pickReviews,
    gaps,
    timeline: buildTimeline(gaps),
    steals,
    reaches,
    wentWell: wentWell.slice(0, LIST_LIMIT),
    couldImprove: couldImprove.slice(0, LIST_LIMIT),
    waiverTargets,
    league,
  };
}

/**
 * Each of my picks with its ADP gap and the best alternative: the startable player still on the board (drafted later,
 * or never) with the largest edge in points over a fill-in starter over the one taken. Keepers, K and DEF get no gap
 * and no alternative; players on my own roster are never an alternative (taking him later was my own choice).
 */
export function reviewPicks<P extends ReviewPlayer>(input: {
  readonly myPicks: readonly ReviewPick[];
  readonly picks: readonly ReviewPick[];
  readonly undrafted: readonly P[];
  readonly playerById: ReadonlyMap<string, P>;
  readonly startable: ReadonlySet<Position>;
  readonly pickLabel: (pickNumber: number) => string;
  readonly teamName: (teamIndex: number) => string;
  readonly myRoster: readonly P[];
}): PickReview<P>[] {
  const { myPicks, picks, undrafted, playerById, startable, pickLabel, teamName, myRoster } = input;
  const mineIds = new Set([...myRoster.map((player) => player.id), ...myPicks.map((pick) => pick.playerId)]);
  const eligible = (player: P): boolean => startable.has(player.position) && usesAdp(player.position) && !mineIds.has(player.id);
  const drafted = [...picks].filter((pick) => !pick.keeper).sort((first, second) => first.pickNumber - second.pickNumber)
    .flatMap((pick): { player: P; pickNumber: number | null; teamIndex: number | null }[] => {
      const player = playerById.get(pick.playerId);
      return player && eligible(player) ? [{ player, pickNumber: pick.pickNumber, teamIndex: pick.teamIndex }] : [];
    });
  const pool = [...drafted, ...undrafted.filter(eligible).map((player) => ({ player, pickNumber: null as number | null, teamIndex: null as number | null }))];
  return myPicks.flatMap((pick): PickReview<P>[] => {
    const player = playerById.get(pick.playerId);
    if (!player) return [];
    const scored = !pick.keeper && usesAdp(player.position);
    const adp = scored ? getPlayerAdp(player) : null;
    let alternative: Alternative<P> | null = null;
    if (scored) {
      for (const option of pool) {
        if (option.pickNumber !== null && option.pickNumber <= pick.pickNumber) continue;
        const edge = withoutNoise(option.player.valueOverReplacement - player.valueOverReplacement);
        if (edge >= 1 && (!alternative || edge > alternative.edge)) {
          alternative = {
            player: option.player,
            label: option.pickNumber === null ? null : pickLabel(option.pickNumber),
            teamName: option.teamIndex === null ? null : teamName(option.teamIndex),
            edge,
          };
        }
      }
    }
    return [{
      pickNumber: pick.pickNumber, label: pickLabel(pick.pickNumber), player, keeper: pick.keeper,
      adp, gap: adp === null ? null : pick.pickNumber - adp, alternative,
    }];
  });
}

/** The pick whose alternative had the largest edge; the earliest pick wins a tie. Null when no pick was beaten. */
export function missedValue<P extends ReviewPlayer>(picks: readonly PickReview<P>[]): MissedValue<P> | null {
  let best: MissedValue<P> | null = null;
  for (const pick of picks) {
    const option = pick.alternative;
    if (option && (!best || option.edge > best.edge)) {
      best = { label: pick.label, taken: pick.player, missed: option.player, missedLabel: option.label, edge: option.edge };
    }
  }
  return best;
}
