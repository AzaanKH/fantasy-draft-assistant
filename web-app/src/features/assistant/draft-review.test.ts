import { describe, expect, it } from 'vitest';
import { DEFAULT_ROSTER_REQUIREMENTS, FLEX_GROUPS, POSITIONS, type Position, type RosterRequirements } from '@fantasy-draft/shared/league';
import { createSlotSequence } from '@fantasy-draft/shared/draft';
import { asVor } from '@fantasy-draft/shared/units';
import { createDraftMockStore, draftMockFormat } from '@/stores/draft/draft-fixture';
import { getDraftView } from '@/workspace/useDraftView';
import { buildDraftReview, buildTimeline, gradeForRank, GRADE_THRESHOLDS, standingPoints, TIMELINE_CAP, type DraftReviewInput, type ReviewPick, type ReviewPlayer } from './draft-review';

const LEAGUE: RosterRequirements = {
  ...DEFAULT_ROSTER_REQUIREMENTS,
  QB: { starters: 1, max: 3 },
  RB: { starters: 2, max: 6 },
  WR: { starters: 2, max: 6 },
  TE: { starters: 1, max: 3 },
  FLEX: { starters: 1, eligiblePositions: [...FLEX_GROUPS.standard] },
  K: { starters: 0, max: 0 },
  DEF: { starters: 0, max: 0 },
};

function p(id: string, position: Position, projectedPoints: number, extra: Partial<ReviewPlayer> = {}): ReviewPlayer {
  return {
    id, name: id, position, projectedPoints, ceilingScore: 0, byeWeek: 0, marketAdp: Number.NaN,
    valueOverReplacement: asVor(projectedPoints / 10), injuryRiskScore: 1, uncertaintyScore: 1, predictionSource: 'model', ...extra,
  };
}

/** A small league: each team's roster scaled by its strength, all byes in week 0 (unknown) unless set. */
function team(prefix: string, scale: number): ReviewPlayer[] {
  return [
    p(`${prefix}-qb`, 'QB', 300 * scale), p(`${prefix}-rb1`, 'RB', 200 * scale), p(`${prefix}-rb2`, 'RB', 150 * scale),
    p(`${prefix}-wr1`, 'WR', 210 * scale), p(`${prefix}-wr2`, 'WR', 160 * scale), p(`${prefix}-te`, 'TE', 120 * scale),
    p(`${prefix}-rb3`, 'RB', 90 * scale), p(`${prefix}-wr3`, 'WR', 80 * scale),
  ];
}

function input(rosters: ReviewPlayer[][], overrides: Partial<DraftReviewInput<ReviewPlayer>> = {}): DraftReviewInput<ReviewPlayer> {
  const all = rosters.flat();
  return {
    teamRosters: rosters,
    picks: [],
    undrafted: [],
    playerById: new Map(all.map((player) => [player.id, player])),
    myTeamIndex: 0,
    requirements: LEAGUE,
    pickLabel: (pick) => `#${String(pick)}`,
    teamNames: new Map(),
    ...overrides,
  };
}

describe('gradeForRank', () => {
  it('walks the documented thresholds from first to last in a 10-team league', () => {
    expect(Array.from({ length: 10 }, (_, index) => gradeForRank(index + 1, 10))).toEqual(['A+', 'A', 'A−', 'B+', 'B', 'B−', 'C+', 'C', 'D', 'F']);
  });

  it('grades by percentile, so 1st and last hold in any league size', () => {
    expect([gradeForRank(1, 12), gradeForRank(12, 12), gradeForRank(1, 1)]).toEqual(['A+', 'F', 'A+']);
    expect(GRADE_THRESHOLDS.at(-1)?.grade).toBe('F');
  });
});

describe('buildDraftReview: rank, median and grades', () => {
  it('ranks best-lineup points against every team and the league median', () => {
    const review = buildDraftReview(input([team('me', 1.1), team('a', 1), team('b', 0.9), team('c', 1.2)]));
    // Lineup: QB + RB1 + RB2 + WR1 + WR2 + TE + FLEX (RB3, 90) = 1230 at scale 1.
    expect(review?.points).toBeCloseTo(1353);
    expect([review?.rank, review?.teamCount, review?.grade]).toEqual([2, 4, 'B+']);
    // Median of 1107, 1230, 1353, 1476 is 1291.5.
    expect(review?.vsMedian).toBeCloseTo(61.5);
    expect(review?.league.map((row) => row.name)).toEqual(['Team 4', 'You', 'Team 2', 'Team 3']);
    expect(review?.league.find((row) => row.isMine)?.rank).toBe(2);
  });

  it('gives a row to every starter group, FLEX included, and skips groups the league does not start', () => {
    const review = buildDraftReview(input([team('me', 1), team('a', 1)]));
    expect(review?.groups.map((group) => group.group)).toEqual(['QB', 'RB', 'WR', 'TE', 'FLEX']);
  });

  it('shows K only when the league starts one and someone rostered one', () => {
    const withK = { ...LEAGUE, K: { starters: 1, max: 1 } };
    expect(buildDraftReview(input([team('me', 1), team('a', 1)], { requirements: withK }))?.groups.some((group) => group.group === 'K')).toBe(false);
    const kicked = buildDraftReview(input([[...team('me', 1), p('me-k', 'K', 130)], team('a', 1)], { requirements: withK }));
    expect(kicked?.groups.find((group) => group.group === 'K')).toMatchObject({ points: 130, rank: 1 });
  });

  it('shares a rank on ties, even through float noise', () => {
    const review = buildDraftReview(input([team('me', 1), team('a', 1), team('b', 0.5)]));
    expect(review?.league.map((row) => row.rank)).toEqual([1, 1, 3]);
    expect(review?.grade).toBe('A+');
    expect(review?.groups.every((group) => group.rank === 1)).toBe(true);
  });

  it('counts an empty starter slot as zero and says so', () => {
    const thin = [p('me-qb', 'QB', 300), p('me-rb', 'RB', 200), p('me-wr', 'WR', 200), p('me-te', 'TE', 100)];
    const review = buildDraftReview(input([thin, team('a', 1)]));
    expect(review?.couldImprove.some((note) => note.includes('slots are empty: RB2, WR2, FLEX'))).toBe(true);
  });

  it('lists an empty starter slot first, so the three-note limit never drops it', () => {
    // A weak position, a missed player, a shared bye and a reach each earn a note of their own.
    const thin = [
      p('me-qb', 'QB', 100, { byeWeek: 9, consensusAdp: 60 }), p('me-rb1', 'RB', 100, { byeWeek: 9 }),
      p('me-rb2', 'RB', 100), p('me-wr1', 'WR', 100), p('me-wr2', 'WR', 100), p('me-rb3', 'RB', 90),
    ];
    const review = buildDraftReview(input([thin, team('a', 1)], {
      picks: [{ pickNumber: 5, playerId: 'me-qb', teamIndex: 0, keeper: false }],
      undrafted: [p('free-rb', 'RB', 250)],
    }));
    expect(review?.couldImprove).toHaveLength(3);
    expect(review?.couldImprove[0]).toBe('1 starting slot is empty: TE.');
  });

  it('leaves out the depth note for a position with an empty starting slot', () => {
    const oneRb = [p('me-qb', 'QB', 300), p('me-rb', 'RB', 200), p('me-wr1', 'WR', 210), p('me-wr2', 'WR', 200), p('me-wr3', 'WR', 190), p('me-te', 'TE', 120)];
    const review = buildDraftReview(input([oneRb, oneRb.map((player) => ({ ...player, id: `a-${player.id}` }))]));
    expect(review?.couldImprove).toEqual(['1 starting slot is empty: RB2.', 'No WR on the bench behind your 2 starters.']);
  });
});

describe('buildDraftReview: steals and reaches', () => {
  const mine = [
    p('steal', 'RB', 200, { consensusAdp: 30 }),
    p('market-only', 'WR', 200, { marketAdp: 10 }),
    p('kept', 'RB', 150, { consensusAdp: 100 }),
    p('no-adp', 'QB', 300),
    p('fair', 'TE', 100, { consensusAdp: 44 }),
  ];
  const picks: ReviewPick[] = [
    { pickNumber: 45, playerId: 'steal', teamIndex: 0, keeper: false },
    { pickNumber: 25, playerId: 'market-only', teamIndex: 0, keeper: false },
    { pickNumber: 5, playerId: 'kept', teamIndex: 0, keeper: true },
    { pickNumber: 15, playerId: 'no-adp', teamIndex: 0, keeper: false },
    { pickNumber: 40, playerId: 'fair', teamIndex: 0, keeper: false },
  ];

  it('lists picks 10+ after ADP as steals, falling back to market ADP, and skips keepers and missing ADP', () => {
    const review = buildDraftReview(input([mine, team('a', 1)], { picks }));
    // Equal gaps keep draft order.
    expect(review?.steals.map((item) => [item.player.id, item.gap])).toEqual([['market-only', 15], ['steal', 15]]);
    expect(review?.reaches).toEqual([]);
    expect(review?.wentWell).toContain('market-only at #25, 15 picks after his ADP.');
  });

  it('lists picks 10+ before ADP as reaches, worst first', () => {
    const reachPicks: ReviewPick[] = [
      { pickNumber: 5, playerId: 'steal', teamIndex: 0, keeper: false },
      { pickNumber: 30, playerId: 'fair', teamIndex: 0, keeper: false },
    ];
    const review = buildDraftReview(input([mine, team('a', 1)], { picks: reachPicks }));
    expect(review?.reaches.map((item) => [item.player.id, item.gap, item.label])).toEqual([['steal', -25, '#5'], ['fair', -14, '#30']]);
    expect(review?.couldImprove).toContain('steal at #5, 25 picks before his ADP.');
  });
});

describe('buildDraftReview: takeaways and waiver targets', () => {
  it('flags the bye week that sidelines two or more starters', () => {
    const roster = team('me', 1).map((player, index) => ({ ...player, byeWeek: index < 3 ? 9 : 10 + index }));
    const review = buildDraftReview(input([roster, team('a', 1)]));
    expect(review?.couldImprove).toContain('Week 9 has 3 starters on bye: me-qb, me-rb1, me-rb2.');
    expect(review?.wentWell.some((note) => note.includes('bye'))).toBe(false);
  });

  it('praises clean byes only when the catalog knows them', () => {
    const spread = team('me', 1).map((player, index) => ({ ...player, byeWeek: 5 + index }));
    expect(buildDraftReview(input([spread, team('a', 1)]))?.wentWell).toContain('No bye week costs you more than one starter.');
    expect(buildDraftReview(input([team('me', 1), team('a', 1)]))?.wentWell.some((note) => note.includes('bye'))).toBe(false);
    // One starter's bye is missing: his could be any week, so nothing is promised.
    const oneMissing = spread.map((player, index) => (index === 0 ? { ...player, byeWeek: 0 } : player));
    expect(buildDraftReview(input([oneMissing, team('a', 1)]))?.wentWell.some((note) => note.includes('bye'))).toBe(false);
  });

  it('counts a player worth exactly one point more as missed, float noise aside', () => {
    // 4.1 − 3.1 is 0.9999999999999996.
    const roster = [p('me-wr', 'WR', 200, { valueOverReplacement: asVor(3.1) })];
    const undrafted = [p('free-wr', 'WR', 210, { valueOverReplacement: asVor(4.1) })];
    const review = buildDraftReview(input([roster, team('a', 1)], {
      picks: [{ pickNumber: 1, playerId: 'me-wr', teamIndex: 0, keeper: false }], undrafted,
    }));
    expect(review?.picks[0]?.alternative).toMatchObject({ player: { id: 'free-wr' }, edge: 1 });
  });

  it('names the pick where a startable player left on the board had the biggest value edge', () => {
    const roster = [p('me-wr', 'WR', 200), p('me-rb', 'RB', 150)];
    const other = [p('later-wr', 'WR', 250), p('earlier-rb', 'RB', 400)];
    const picks: ReviewPick[] = [
      { pickNumber: 3, playerId: 'earlier-rb', teamIndex: 1, keeper: false },
      { pickNumber: 5, playerId: 'me-wr', teamIndex: 0, keeper: false },
      { pickNumber: 9, playerId: 'later-wr', teamIndex: 1, keeper: false },
      { pickNumber: 12, playerId: 'me-rb', teamIndex: 0, keeper: false },
    ];
    // A K is never startable here, so the 900-point kicker can't be the "missed" player.
    const undrafted = [p('free-k', 'K', 900), p('free-rb', 'RB', 260)];
    const review = buildDraftReview(input([roster, other], { picks, undrafted, playerById: new Map([...roster, ...other, ...undrafted].map((item) => [item.id, item])) }));
    expect(review?.couldImprove).toContain('At #12 you took me-rb; free-rb went undrafted and is worth 11 more points over a fill-in starter.');
  });

  it('suggests the best undrafted players at the weakest positions', () => {
    const weakTe = team('me', 1.2).map((player) => (player.position === 'TE' ? { ...player, projectedPoints: 20 } : player));
    const undrafted = [p('fa-te1', 'TE', 90), p('fa-te2', 'TE', 70), p('fa-qb', 'QB', 250), p('fa-te0', 'TE', 0), p('fa-te3', 'TE', 60), p('fa-te4', 'TE', 50)];
    const review = buildDraftReview(input([weakTe, team('a', 1), team('b', 1)], { undrafted }));
    expect(review?.groups.find((group) => group.group === 'TE')?.rank).toBe(3);
    expect(review?.waiverTargets.map((player) => player.id)).toEqual(['fa-te1', 'fa-te2', 'fa-te3']);
    expect(review?.couldImprove[0]).toBe('TE starters rank 3rd of 3, −100 vs the median.');
  });

  it('keeps every list to three items and skips rules with no data', () => {
    const risky = team('me', 1).map((player) => ({ ...player, injuryRiskScore: 9 }));
    const review = buildDraftReview(input([risky, team('a', 2)]));
    expect(review?.couldImprove.length).toBeLessThanOrEqual(3);
    expect(review?.wentWell).toEqual([]);
    expect(review?.steals).toEqual([]);
  });

  it('returns null without a roster for my team', () => {
    expect(buildDraftReview(input([team('a', 1)], { myTeamIndex: 3 }))).toBeNull();
  });
});

describe('buildDraftReview: positions that cannot separate teams', () => {
  const withDef = { ...LEAGUE, DEF: { starters: 1, max: 1 } };

  it('shows a position every team ties at, zero projections included, with no rank or grade and keeps it out of the notes', () => {
    // My defense projects 0 like everyone's: DEF can't be "1st" or a strength.
    const rosters = [[...team('me', 0.9), p('me-def', 'DEF', 0)], [...team('a', 1), p('a-def', 'DEF', 0)], [...team('b', 1.1), p('b-def', 'DEF', 0)]];
    const review = buildDraftReview(input(rosters, { requirements: withDef }));
    expect(review?.groups.find((group) => group.group === 'DEF')).toMatchObject({ rank: null, grade: null, points: 0, teamPoints: [0, 0, 0] });
    expect([...(review?.wentWell ?? []), ...(review?.couldImprove ?? [])].some((note) => note.includes('DEF'))).toBe(false);
    expect(review?.waiverTargets.some((player) => player.position === 'DEF')).toBe(false);
  });

  it('treats a tie at real points the same way, but grades a position as soon as one team differs', () => {
    const flatQb = (prefix: string, scale: number): ReviewPlayer[] => team(prefix, scale).map((player) => (player.position === 'QB' ? { ...player, projectedPoints: 300 } : player));
    const review = buildDraftReview(input([flatQb('me', 1), flatQb('a', 0.8)]));
    expect(review?.groups.find((group) => group.group === 'QB')).toMatchObject({ rank: null, grade: null });
    expect(review?.groups.find((group) => group.group === 'RB')).toMatchObject({ rank: 1, grade: 'A+' });
  });

  it('names my starters and the best other team for each position', () => {
    const review = buildDraftReview(input([team('me', 1), team('a', 1.2), team('b', 0.5)], { teamNames: new Map([[1, 'Sharks']]) }));
    const rb = review?.groups.find((group) => group.group === 'RB');
    expect(rb?.starters.map((player) => player.id)).toEqual(['me-rb1', 'me-rb2']);
    expect(rb?.rival).toEqual({ teamIndex: 1, name: 'Sharks', points: 420 });
  });

  it('keeps every team’s lineup on its league row for the comparison', () => {
    const review = buildDraftReview(input([team('me', 1), team('a', 2)]));
    const leader = review?.league[0];
    expect(leader?.name).toBe('Team 2');
    expect(leader?.slots.map((slot) => [slot.label, slot.player?.id])).toEqual([
      ['QB', 'a-qb'], ['TE', 'a-te'], ['RB1', 'a-rb1'], ['RB2', 'a-rb2'], ['WR1', 'a-wr1'], ['WR2', 'a-wr2'], ['FLEX', 'a-rb3'],
    ]);
  });
});

describe('buildDraftReview: pick detail and alternatives', () => {
  const withKDef = { ...LEAGUE, K: { starters: 1, max: 1 }, DEF: { starters: 1, max: 1 } };
  const mine = [
    p('me-wr', 'WR', 200, { consensusAdp: 50 }), p('me-later-wr', 'WR', 260, { consensusAdp: 20 }),
    p('me-def', 'DEF', 0, { consensusAdp: 406 }), p('me-k', 'K', 120, { consensusAdp: 30 }), p('me-kept', 'RB', 250, { consensusAdp: 40 }),
  ];
  const other = [p('their-rb', 'RB', 240), p('their-def', 'DEF', 50)];
  const undrafted = [p('free-k', 'K', 900)];
  const picks: ReviewPick[] = [
    { pickNumber: 3, playerId: 'me-kept', teamIndex: 0, keeper: true },
    { pickNumber: 5, playerId: 'me-wr', teamIndex: 0, keeper: false },
    { pickNumber: 8, playerId: 'their-rb', teamIndex: 1, keeper: false },
    { pickNumber: 12, playerId: 'me-later-wr', teamIndex: 0, keeper: false },
    { pickNumber: 14, playerId: 'their-def', teamIndex: 1, keeper: false },
    { pickNumber: 120, playerId: 'me-def', teamIndex: 0, keeper: false },
    { pickNumber: 140, playerId: 'me-k', teamIndex: 0, keeper: false },
  ];
  const review = buildDraftReview(input([mine, other], {
    picks, undrafted, requirements: withKDef, teamNames: new Map([[1, 'Sharks']]),
    playerById: new Map([...mine, ...other, ...undrafted].map((player) => [player.id, player])),
  }));

  it('lists every one of my picks in draft order, keepers included', () => {
    expect(review?.picks.map((pick) => [pick.label, pick.player.id, pick.keeper])).toEqual([
      ['#3', 'me-kept', true], ['#5', 'me-wr', false], ['#12', 'me-later-wr', false], ['#120', 'me-def', false], ['#140', 'me-k', false],
    ]);
  });

  it('never suggests a player on my own roster as the one I passed', () => {
    // me-later-wr was on the board at #5 and beats me-wr, but I drafted him myself at #12.
    expect(review?.picks.find((pick) => pick.player.id === 'me-wr')?.alternative).toEqual({
      player: other[0], label: '#8', teamName: 'Sharks', edge: 4,
    });
    expect(review?.couldImprove).toContain('At #5 you took me-wr; their-rb went at #8 and is worth 4 more points over a fill-in starter.');
  });

  it('gives K, DEF and keepers no ADP gap and no alternative, and keeps them out of steals, reaches and the timeline', () => {
    for (const id of ['me-kept', 'me-def', 'me-k']) {
      expect(review?.picks.find((pick) => pick.player.id === id)).toMatchObject({ adp: null, gap: null, alternative: null });
    }
    expect(review?.gaps.map((gap) => gap.player.id)).toEqual(['me-wr', 'me-later-wr']);
    expect(review?.reaches.map((gap) => gap.player.id)).toEqual(['me-wr']);
    expect(review?.steals).toEqual([]);
    expect(review?.timeline.points.map((point) => point.pickNumber)).toEqual([5, 12]);
    expect(review?.couldImprove.some((note) => note.includes('me-def'))).toBe(false);
  });

  it('keeps the gap and ADP on a scored pick', () => {
    expect(review?.picks.find((pick) => pick.player.id === 'me-later-wr')).toMatchObject({ adp: 20, gap: -8 });
  });
});

describe('buildTimeline', () => {
  it('uses a linear scale with five even ticks, at least ±20', () => {
    const timeline = buildTimeline([{ pickNumber: 5, gap: 3 }, { pickNumber: 15, gap: -12 }]);
    expect(timeline.limit).toBe(20);
    expect(timeline.ticks).toEqual([-20, -10, 0, 10, 20]);
    expect(timeline.points.map((point) => point.value)).toEqual([3, -12]);
  });

  it('rounds the scale up to the next 10 that fits every pick', () => {
    expect(buildTimeline([{ pickNumber: 5, gap: 23 }, { pickNumber: 15, gap: -31 }]).ticks).toEqual([-40, -20, 0, 20, 40]);
  });

  it(`clamps outliers to ±${String(TIMELINE_CAP)} and marks them off the scale`, () => {
    const timeline = buildTimeline([{ pickNumber: 5, gap: 23 }, { pickNumber: 145, gap: -261 }, { pickNumber: 100, gap: 50 }]);
    expect(timeline.limit).toBe(TIMELINE_CAP);
    expect(timeline.ticks).toEqual([-50, -25, 0, 25, 50]);
    expect(timeline.points.map((point) => [point.value, point.offScale])).toEqual([[23, false], [-50, true], [50, false]]);
  });

  it('is empty without picks', () => {
    expect(buildTimeline([])).toEqual({ limit: 20, ticks: [-20, -10, 0, 10, 20], points: [] });
  });
});

describe('buildDraftReview on the 10×14 mock draft', () => {
  it('reviews slot 5 of a finished draft, leaving keeper slots out of steals and reaches', () => {
    const store = createDraftMockStore(140);
    const order = createSlotSequence(draftMockFormat);
    const ids = [...Array.from({ length: 140 }, (_, index) => `player-${String(index + 1)}`), 'keeper-1', 'keeper-70', 'keeper-140'];
    // Every player projects by pick (earlier is better) and carries an ADP 12 picks earlier than his slot.
    const players = ids.map((id) => {
      const pick = Number(id.split('-')[1]);
      const position = id.startsWith('keeper') ? 'RB' : POSITIONS[(pick - 1) % POSITIONS.length] ?? 'WR';
      return p(id, position, 400 - pick, { consensusAdp: Math.max(1, pick - 12) });
    });
    const playerById = new Map(players.map((player) => [player.id, player]));
    const view = getDraftView(store);
    const state = store.getState();
    expect(view.currentPick).toBe(141);
    const review = buildDraftReview({
      teamRosters: view.teamRosters.map((roster) => POSITIONS.flatMap((position) => roster[position]).flatMap((id) => playerById.get(id) ?? [])),
      picks: state.draftHistory.map((pick) => ({ pickNumber: pick.pickNumber, playerId: pick.playerId, teamIndex: pick.teamIndex, keeper: pick.source === 'keeper' })),
      undrafted: [],
      playerById,
      myTeamIndex: state.config.myPickPosition - 1,
      requirements: state.config.rosterRequirements,
      pickLabel: (pick) => order.label(pick),
      teamNames: new Map(),
    });
    expect(review?.teamCount).toBe(10);
    expect(review?.league).toHaveLength(10);
    expect(review?.league.filter((row) => row.isMine)).toHaveLength(1);
    // Every non-keeper pick sat 12 past ADP: all three steals are mine, none is a keeper slot.
    expect(review?.steals.map((item) => item.gap)).toEqual([12, 12, 12]);
    expect(review?.steals.every((item) => !item.player.id.startsWith('keeper'))).toBe(true);
    // 1.05's ADP clamps to 1, so the first full 12-pick gap is 2.06 (pick 16).
    expect(review?.steals[0]?.label).toBe('2.06');
    expect(state.draftHistory.filter((pick) => pick.source === 'keeper').map((pick) => pick.pickNumber)).toEqual([1, 70, 140]);
  });
});

describe('standingPoints', () => {
  it('shows whole points unless differently ranked teams round to the same number', () => {
    expect(standingPoints([{ points: 1949.1, rank: 1 }, { points: 1948.6, rank: 2 }, { points: 1894.4, rank: 3 }]))
      .toEqual(['1,949.1', '1,948.6', '1,894']);
  });

  it('keeps whole points for a true tie in rank', () => {
    expect(standingPoints([{ points: 1800.2, rank: 1 }, { points: 1799.9, rank: 1 }])).toEqual(['1,800', '1,800']);
  });

  it('adds a second decimal when one still reads as a tie', () => {
    expect(standingPoints([{ points: 471.54, rank: 1 }, { points: 471.52, rank: 2 }])).toEqual(['471.54', '471.52']);
  });

  it('shows teams tied to the hundredth with the same total, whatever order their points were summed in', () => {
    // 178.1 + 147.7 + 145.7 is 471.49999999999994; the same numbers from the other end add up to 471.5.
    const rosters = [[178.1, 147.7, 145.7], [145.7, 147.7, 178.1]].map((points, teamIndex) =>
      points.map((value, index) => p(`${String(teamIndex)}-${String(index)}`, (['QB', 'RB', 'WR'] as const)[index] ?? 'WR', value)));
    const league = buildDraftReview(input(rosters))?.league ?? [];
    expect(league.map((row) => row.rank)).toEqual([1, 1]);
    expect(standingPoints(league)).toEqual(['472', '472']);
    expect(league.map((row) => row.points)).toEqual([471.5, 471.5]);
  });
});
