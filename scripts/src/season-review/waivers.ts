/**
 * The manager's waiver season: what each pickup returned, who other teams picked up instead, and who was dropped too
 * early. Pure, like the rest of the review; the entry point owns all I/O.
 */
import { FLEX_GROUPS, OFFENSIVE_POSITIONS } from '@fantasy-draft/shared/league';
import { mean, type PickupStint, type StarterSlots, type StatLine } from './core.js';
import type { SeasonReviewInputs } from './inputs.js';

/** Rows kept in the missed-pickup and dropped-player tables. */
export const WAIVER_ROW_LIMIT = 12;

const round2 = (value: number): number => Math.round(value * 100) / 100;
const sum = (values: readonly number[]): number => round2(values.reduce((total, value) => total + value, 0));

/** How much a running back, receiver or tight end was used in one game. */
export interface GameRole {
  /** Share of the team's offensive snaps, 0 to 1; null when Sleeper has no snap counts. */
  readonly snapShare: number | null;
  readonly carriesAndTargets: number;
}

/** Null for a player who did not play, and for positions whose role is not measured in carries and targets. */
export function gameRole(position: string, stats: StatLine | undefined): GameRole | null {
  if (!stats || (stats['gp'] ?? 0) <= 0 || !FLEX_GROUPS.standard.some((eligible) => eligible === position)) return null;
  const teamSnaps = stats['tm_off_snp'] ?? 0;
  return {
    snapShare: teamSnaps > 0 ? round2((stats['off_snp'] ?? 0) / teamSnaps) : null,
    carriesAndTargets: (stats['rush_att'] ?? 0) + (stats['rec_tgt'] ?? 0),
  };
}

export interface MyPickup {
  readonly name: string;
  readonly position: string;
  readonly source: 'waiver' | 'free_agent';
  readonly faabBid: number | null;
  readonly firstWeek: number;
  readonly startedPoints: number;
  readonly rosteredPoints: number;
  /** Points in the last game before the pickup's first week. */
  readonly lastGameBefore: number | null;
  /** Role in that last game: what was visible when the claim was made. */
  readonly roleBefore: GameRole | null;
  /** Points per game over the games before that one, so one big game stands out from the usual level. */
  readonly averageBefore: number | null;
  /** Points per game from the first week on, on any roster. */
  readonly averageAfter: number | null;
}

export interface MissedPickup {
  readonly name: string;
  readonly position: string;
  readonly manager: string;
  readonly firstWeek: number;
  readonly winningBid: number | null;
  /** The manager's highest failed claim up to the waiver run that made the pickup; null when they never bid. */
  readonly myBid: number | null;
  /** Before the waiver run that made the pickup. */
  readonly myBudgetLeft: number | null;
  /** Role in the last game before that pickup's first week. */
  readonly roleBefore: GameRole | null;
  readonly startedForWinner: number;
  readonly lineupGain: number;
}

export interface DroppedPlayer {
  readonly name: string;
  readonly position: string;
  readonly dropWeeks: readonly number[];
  /** The most expensive later pickup by another team. */
  readonly pickedUpBy: { readonly manager: string; readonly faabBid: number | null } | null;
  /** Role in the last game before the final drop took effect. */
  readonly roleBefore: GameRole | null;
  readonly pointsWhileGone: number;
  readonly lineupGain: number;
}

export interface TeamPickupReturn {
  readonly manager: string;
  readonly isManager: boolean;
  readonly faabSpent: number;
  readonly faabNeverStarted: number;
  readonly startedPoints: number;
}

export interface WaiverReview {
  readonly budget: number | null;
  readonly myPickups: readonly MyPickup[];
  readonly missed: readonly MissedPickup[];
  readonly dropped: readonly DroppedPlayer[];
  readonly teams: readonly TeamPickupReturn[];
}

export interface WaiverReviewInput {
  readonly managerRosterId: number;
  readonly throughWeek: number;
  readonly budget: number | null;
  readonly matchups: SeasonReviewInputs['matchups'];
  readonly transactions: SeasonReviewInputs['transactions'];
  readonly stints: readonly PickupStint[];
  readonly slots: StarterSlots;
  readonly rosterIds: readonly number[];
  readonly managerOf: (rosterId: number) => string;
  readonly playerOf: (playerId: string) => { readonly name: string; readonly position: string };
  /** League-scored points in a week, or null when the player did not play. */
  readonly pointsIn: (week: number, playerId: string) => number | null;
  readonly roleIn: (week: number, playerId: string) => GameRole | null;
}

/** Points of the best legal lineup: the top scorers in each fixed slot, then the best of the rest in FLEX. */
export function bestLineupPoints(players: readonly { readonly position: string; readonly points: number }[], slots: StarterSlots): number {
  const left = [...players].sort((a, b) => b.points - a.points);
  const started: number[] = [];
  const take = (count: number, eligible: (position: string) => boolean) => {
    for (let n = 0; n < count; n += 1) {
      const index = left.findIndex((player) => eligible(player.position));
      if (index < 0) return;
      started.push(...left.splice(index, 1).map((player) => player.points));
    }
  };
  for (const [slot, count] of Object.entries(slots.fixed)) take(count ?? 0, (position) => position === slot);
  take(slots.flex, (position) => slots.flexEligible.has(position));
  return sum(started);
}

export function buildWaiverReview(input: WaiverReviewInput): WaiverReview {
  const { managerRosterId, throughWeek, stints, slots, playerOf, managerOf, pointsIn, roleIn } = input;
  const weeks = Array.from({ length: throughWeek }, (_, index) => index + 1);
  const myRosters = new Map(input.matchups.flatMap(({ week, rows }) => {
    const mine = week <= throughWeek ? rows.find((row) => row.roster_id === managerRosterId) : undefined;
    return mine ? [[week, new Set(mine.players ?? [])] as const] : [];
  }));
  const transactions = input.transactions
    .filter(({ week }) => week <= throughWeek)
    .flatMap(({ week, rows }) => rows.map((row) => ({ ...row, week })))
    .sort((a, b) => a.week - b.week || (a.created ?? 0) - (b.created ?? 0));

  // Kickers and defenses are streamed week to week, so hindsight about them teaches nothing.
  const isOffensive = (playerId: string) => OFFENSIVE_POSITIONS.some((position) => position === playerOf(playerId).position);
  const weeksWithout = (playerId: string, from: number, before = Infinity) => weeks.filter((week) => week >= from && week < before && myRosters.get(week)?.has(playerId) === false);
  /** What the player would have added to the manager's best lineup in each week they were not on the roster. */
  const lineupGain = (playerId: string, from: number, before?: number): number => sum(weeksWithout(playerId, from, before).map((week) => {
    const roster = [...(myRosters.get(week) ?? [])].map((id) => ({ position: playerOf(id).position, points: pointsIn(week, id) ?? 0 }));
    const added = { position: playerOf(playerId).position, points: pointsIn(week, playerId) ?? 0 };
    return bestLineupPoints([...roster, added], slots) - bestLineupPoints(roster, slots);
  }));

  const roleBefore = (playerId: string, week: number): GameRole | null => {
    const lastPlayed = weeks.filter((earlier) => earlier < week && pointsIn(earlier, playerId) !== null).at(-1);
    return lastPlayed === undefined ? null : roleIn(lastPlayed, playerId);
  };

  const myPickups = stints.filter((stint) => stint.rosterId === managerRosterId).map((stint): MyPickup => {
    const played = weeks.flatMap((week) => {
      const points = pointsIn(week, stint.playerId);
      return points === null ? [] : [{ week, points }];
    });
    const before = played.filter(({ week }) => week < stint.firstWeek).map(({ points }) => points);
    return {
      ...playerOf(stint.playerId), source: stint.source, faabBid: stint.faabBid, firstWeek: stint.firstWeek,
      startedPoints: stint.started, rosteredPoints: stint.rostered,
      lastGameBefore: before.at(-1) ?? null,
      roleBefore: roleBefore(stint.playerId, stint.firstWeek),
      averageBefore: mean(before.slice(0, -1)),
      averageAfter: mean(played.filter(({ week }) => week >= stint.firstWeek).map(({ points }) => points)),
    };
  }).sort((a, b) => (b.faabBid ?? 0) - (a.faabBid ?? 0) || b.startedPoints - a.startedPoints);

  const dropWeeks = new Map<string, number[]>();
  for (const row of transactions) {
    // A player sent away in a trade was not dropped.
    if (row.status !== 'complete' || row.type === 'trade') continue;
    for (const [playerId, rosterId] of Object.entries(row.drops ?? {})) {
      if (rosterId === managerRosterId && isOffensive(playerId)) dropWeeks.set(playerId, [...(dropWeeks.get(playerId) ?? []), row.week]);
    }
  }
  const othersStints = stints.filter((stint) => stint.rosterId !== managerRosterId);
  const dropped = [...dropWeeks].map(([playerId, drops]): DroppedPlayer => {
    const from = drops[0] ?? 1;
    const finalDrop = drops.at(-1) ?? from;
    // Dropped after that week's games only if on the roster that week and gone the next; otherwise stop before the drop week.
    const droppedAfterGames = myRosters.get(finalDrop)?.has(playerId) === true && myRosters.get(finalDrop + 1)?.has(playerId) === false;
    const roleWeek = droppedAfterGames ? finalDrop + 1 : finalDrop;
    const priciest = othersStints.filter((stint) => stint.playerId === playerId && stint.firstWeek >= from)
      .sort((a, b) => (b.faabBid ?? 0) - (a.faabBid ?? 0))[0];
    return {
      ...playerOf(playerId), dropWeeks: drops,
      pickedUpBy: priciest ? { manager: managerOf(priciest.rosterId), faabBid: priciest.faabBid } : null,
      roleBefore: roleBefore(playerId, roleWeek),
      pointsWhileGone: sum(weeksWithout(playerId, from).map((week) => pointsIn(week, playerId) ?? 0)),
      lineupGain: lineupGain(playerId, from),
    };
  }).filter((row) => row.lineupGain > 0).sort((a, b) => b.lineupGain - a.lineupGain).slice(0, WAIVER_ROW_LIMIT);

  const processedAt = (row: { readonly status_updated?: number | null | undefined; readonly created?: number | null | undefined }) => row.status_updated ?? row.created ?? 0;
  const pickupTime = new Map(transactions.map((row) => [row.transaction_id, processedAt(row)]));
  const myClaims = transactions.filter((row) => row.type === 'waiver' && (row.roster_ids ?? []).includes(managerRosterId))
    .map((row) => ({ ...row, processed: processedAt(row), bid: Number(row.settings?.['waiver_bid'] ?? 0) }));
  // Each player once, at the first pickup by another team. From the manager's first drop on, the dropped table counts them.
  const firstPickups = new Map<string, PickupStint>();
  for (const stint of [...othersStints].sort((a, b) => a.firstWeek - b.firstWeek)) {
    if (!firstPickups.has(stint.playerId) && isOffensive(stint.playerId)) firstPickups.set(stint.playerId, stint);
  }
  const missed = [...firstPickups.values()].map((stint): MissedPickup => {
    const time = pickupTime.get(stint.transactionId) ?? 0;
    const failedBids = myClaims.filter((claim) => claim.status === 'failed' && claim.processed <= time && claim.adds?.[stint.playerId] !== undefined).map((claim) => claim.bid);
    const spentBefore = sum(myClaims.filter((claim) => claim.status === 'complete' && claim.processed < time).map((claim) => claim.bid));
    return {
      ...playerOf(stint.playerId), manager: managerOf(stint.rosterId), firstWeek: stint.firstWeek, winningBid: stint.faabBid,
      myBid: failedBids.length > 0 ? Math.max(...failedBids) : null,
      myBudgetLeft: input.budget === null ? null : input.budget - spentBefore,
      roleBefore: roleBefore(stint.playerId, stint.firstWeek),
      startedForWinner: stint.started,
      lineupGain: lineupGain(stint.playerId, stint.firstWeek, dropWeeks.get(stint.playerId)?.[0]),
    };
  }).filter((row) => row.lineupGain > 0).sort((a, b) => b.lineupGain - a.lineupGain).slice(0, WAIVER_ROW_LIMIT);

  const teams = input.rosterIds.map((rosterId): TeamPickupReturn => {
    const own = stints.filter((stint) => stint.rosterId === rosterId);
    return {
      manager: managerOf(rosterId), isManager: rosterId === managerRosterId,
      faabSpent: sum(own.map((stint) => stint.faabBid ?? 0)),
      faabNeverStarted: sum(own.filter((stint) => stint.starts === 0).map((stint) => stint.faabBid ?? 0)),
      startedPoints: sum(own.map((stint) => stint.started)),
    };
  }).sort((a, b) => b.startedPoints - a.startedPoints);

  return { budget: input.budget, myPickups, missed, dropped, teams };
}
