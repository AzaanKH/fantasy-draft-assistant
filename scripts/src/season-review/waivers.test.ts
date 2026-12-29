import { describe, expect, it } from 'vitest';
import { pickupStints, starterSlotsFromRoster, type RosterAdd } from './core.js';
import { bestLineupPoints, buildWaiverReview, gameRole } from './waivers.js';

const slots = starterSlotsFromRoster(['QB', 'RB', 'FLEX', 'BN'], ['RB', 'WR', 'TE']);

// Points by player for weeks 1-4; null means the player did not play. Roster 1 is the manager.
const POINTS: Readonly<Record<string, readonly (number | null)[]>> = {
  QBme: [20, 20, 20, 20], RBme: [10, 10, 10, 10], WRme: [8, 8, 8, 8],
  QBfree: [5, 5, 18, 15], RBhot: [4, 30, 6, null], RBmiss: [1, 12, 15, 25], RBdrop: [2, 3, 16, 9],
};
/** `run` is the time Sleeper processed the claim; claims in one waiver run share it. */
const claim = (id: string, week: number, rosterId: number, status: string, bid: number, add: string, drop?: string, run = week) => ({
  week, transaction_id: id, type: 'waiver', status, created: week, status_updated: run, roster_ids: [rosterId],
  adds: { [add]: rosterId }, drops: drop ? { [drop]: rosterId } : null, settings: { waiver_bid: bid },
});
type Claim = ReturnType<typeof claim>;
type Rosters = readonly (readonly [readonly string[], readonly string[]])[];
const CLAIMS: readonly Claim[] = [
  claim('t1', 2, 1, 'complete', 60, 'RBhot', 'RBdrop'),
  claim('t2', 2, 1, 'failed', 5, 'RBmiss'),
  claim('t3', 2, 2, 'complete', 40, 'RBmiss'),
  claim('t4', 2, 2, 'complete', 1, 'QBfree'),
  claim('t5', 3, 2, 'complete', 70, 'RBdrop'),
];
const MINE = ['QBme', 'RBme', 'WRme'];
const ROSTERS: Rosters = [
  [[...MINE, 'RBdrop'], []],
  [[...MINE, 'RBdrop'], []],
  [[...MINE, 'RBhot'], ['RBmiss', 'QBfree']],
  [[...MINE, 'RBhot'], ['RBmiss', 'QBfree', 'RBdrop']],
];

function review(claims = CLAIMS, rosterWeeks = ROSTERS, points = POINTS) {
  const matchups = rosterWeeks.map((rosters, index) => ({
    week: index + 1,
    rows: rosters.map((players, team) => ({
      roster_id: team + 1, players, starters: players.filter((id) => id !== 'RBhot'),
      players_points: Object.fromEntries(players.map((id) => [id, points[id]?.[index] ?? 0])),
    })),
  }));
  const adds = new Map<string, RosterAdd[]>();
  for (const row of claims.filter(({ status }) => status === 'complete')) {
    for (const [playerId, rosterId] of Object.entries(row.adds)) {
      const key = `${String(rosterId)}:${playerId}`;
      adds.set(key, [...(adds.get(key) ?? []), {
        week: row.week, created: row.created, rosterId, playerId, type: 'waiver', transactionId: row.transaction_id, faabBid: row.settings.waiver_bid,
      }]);
    }
  }
  return buildWaiverReview({
    managerRosterId: 1, throughWeek: 4, budget: 100, matchups, slots, rosterIds: [1, 2],
    transactions: [1, 2, 3, 4].map((week) => ({ week, rows: claims.filter((row) => row.week === week) })),
    stints: pickupStints(matchups, adds, 4),
    managerOf: (rosterId) => rosterId === 1 ? 'Me' : 'Opp',
    playerOf: (playerId) => ({ name: playerId, position: playerId.slice(0, 2) }),
    pointsIn: (week, playerId) => points[playerId]?.[week - 1] ?? null,
    // The count is the week number, so each row shows which game its role came from.
    roleIn: (week) => ({ snapShare: 0.5, carriesAndTargets: week }),
  });
}

describe('waiver review', () => {
  it('fills fixed slots before FLEX and never starts two quarterbacks', () => {
    const players = [['QB', 30], ['QB', 25], ['RB', 5], ['WR', 12], ['RB', 9]] as const;
    expect(bestLineupPoints(players.map(([position, points]) => ({ position, points })), slots)).toBe(30 + 9 + 12);
  });

  it('shows what a bid returned and that it followed one big game', () => {
    expect(review().myPickups).toEqual([{
      name: 'RBhot', position: 'RB', source: 'waiver', faabBid: 60, firstWeek: 3, startedPoints: 0, rosteredPoints: 6,
      lastGameBefore: 30, roleBefore: { snapShare: 0.5, carriesAndTargets: 2 }, averageBefore: 4, averageAfter: 6,
    }]);
  });

  it('scores a missed pickup by lineup gain, so an extra quarterback who would not start is not a miss', () => {
    // Week 3: 15 replaces the 8 in FLEX. Week 4: 25 replaces 8.
    expect(review().missed).toEqual([{
      name: 'RBmiss', position: 'RB', manager: 'Opp', firstWeek: 3, winningBid: 40, myBid: 5, myBudgetLeft: 100,
      roleBefore: { snapShare: 0.5, carriesAndTargets: 2 }, startedForWinner: 40, lineupGain: 7 + 17,
    }]);
  });

  it('takes budget left from the waiver run, not the week a claim is filed under', () => {
    // One run at time 3 made both pickups, though Sleeper files the manager's claim under week 2.
    const sameRun = [claim('a', 2, 1, 'complete', 60, 'RBhot', undefined, 3), claim('b', 3, 2, 'complete', 40, 'RBmiss', undefined, 3)];
    expect(review(sameRun).missed.find((row) => row.name === 'RBmiss')?.myBudgetLeft).toBe(100);
    // An earlier run in the same week has already spent the money.
    const earlierRun = [claim('a', 3, 1, 'complete', 60, 'RBhot', undefined, 2), claim('b', 3, 2, 'complete', 40, 'RBmiss', undefined, 3)];
    expect(review(earlierRun).missed.find((row) => row.name === 'RBmiss')?.myBudgetLeft).toBe(40);
  });

  it('keeps a miss from before the manager picked the player up and dropped them, without counting a week twice', () => {
    // Opp holds RBmiss in weeks 1-2; the manager holds him in week 3 and drops him before week 4.
    const claims = [
      claim('a', 1, 2, 'complete', 10, 'RBmiss'), claim('b', 3, 1, 'complete', 5, 'RBmiss'), claim('c', 4, 1, 'complete', 0, 'RBhot', 'RBmiss'),
    ];
    const result = review(claims, [[MINE, ['RBmiss']], [MINE, ['RBmiss']], [[...MINE, 'RBmiss'], []], [[...MINE, 'RBhot'], []]]);
    expect(result.missed.map((row) => [row.name, row.lineupGain])).toEqual([['RBmiss', 4]]);
    expect(result.dropped.map((row) => [row.name, row.lineupGain])).toEqual([['RBmiss', 17]]);
  });

  it('counts a dropped player only after leaving the roster, and lists them once', () => {
    expect(review().dropped).toEqual([{
      name: 'RBdrop', position: 'RB', dropWeeks: [2], pickedUpBy: { manager: 'Opp', faabBid: 70 },
      roleBefore: { snapShare: 0.5, carriesAndTargets: 2 }, pointsWhileGone: 25, lineupGain: 8 + 1,
    }]);
  });

  it('never shows a game played after the final drop when the player came straight back', () => {
    // Gone in week 1, back, then dropped and re-added in week 2: week 2 may be after the drop, so the role stops at week 1.
    const claims = [
      claim('a', 1, 1, 'complete', 0, 'RBhot', 'RBdrop'), claim('b', 2, 1, 'complete', 0, 'RBdrop'),
      { ...claim('c', 2, 1, 'complete', 0, 'RBhot', 'RBdrop'), created: 2.1 }, { ...claim('d', 2, 1, 'complete', 0, 'RBdrop'), created: 2.2 },
    ];
    const held: Rosters = [[MINE, []], [[...MINE, 'RBdrop'], []], [[...MINE, 'RBdrop'], []], [[...MINE, 'RBdrop'], []]];
    const points = { ...POINTS, RBdrop: [30, 3, 16, 9] };
    expect(review(claims, held, points).dropped.map((row) => row.roleBefore?.carriesAndTargets)).toEqual([1]);
  });

  it('reads the role from snaps, carries and targets, and leaves it out where it has no meaning', () => {
    expect(gameRole('RB', { gp: 1, off_snp: 45, tm_off_snp: 60, rush_att: 14, rec_tgt: 3 })).toEqual({ snapShare: 0.75, carriesAndTargets: 17 });
    expect(gameRole('WR', { gp: 1, rec_tgt: 8 })).toEqual({ snapShare: null, carriesAndTargets: 8 });
    expect(gameRole('QB', { gp: 1, off_snp: 60, tm_off_snp: 60, rush_att: 5 })).toBeNull();
    expect(gameRole('RB', { tm_off_snp: 60 })).toBeNull();
  });

  it('separates money spent on players who never started, per team', () => {
    expect(review().teams).toEqual([
      { manager: 'Opp', isManager: false, faabSpent: 111, faabNeverStarted: 0, startedPoints: 82 },
      { manager: 'Me', isManager: true, faabSpent: 60, faabNeverStarted: 60, startedPoints: 0 },
    ]);
    // A start that scored zero is still a start.
    const zero = review(CLAIMS, ROSTERS, { ...POINTS, QBfree: [5, 5, 0, 0] });
    expect(zero.teams.find((team) => team.manager === 'Opp')?.faabNeverStarted).toBe(0);
  });
});
