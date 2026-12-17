import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Effect, Fiber } from 'effect';
import { DEFAULT_SCORING_RULES, FLEX_GROUPS } from '@fantasy-draft/shared/league';
import {
  acquisitionSource,
  adpDelta,
  aggregateSeason,
  classifyRisks,
  classifyStrategy,
  expectedValueBySlot,
  leagueProjection,
  nextSnakePick,
  normalizeName,
  parseCsv,
  pickupStints,
  replacementLevels,
  scoreStats,
  spearman,
  sportsbookProjectionGap,
  starterSlotsFromRoster,
  type RiskInput,
} from './core.js';
import {
  assertPrivateOutputs,
  completedNflWeek,
  lastFinalScheduleWeek,
  lastScoredWeek,
  leagueMarkerProblem,
  missingStatsMessage,
  parseSeasonReviewArgs,
  predraftSnapshotProblem,
  processEffect,
  resolveManagerSlot,
  resolveCutoffs,
  slotEvidence,
  snapshotSeasonProblem,
  stateChangeProblem,
  writePrivateFile,
  writePrivateOutputs,
} from '../generate-season-review.js';
import { decodeSleeperLeague, decodeSleeperState } from './inputs.js';

const scoring = { pass_yd: 0.04, pass_td: 4, rush_yd: 0.1, rush_td: 6, rush_att: 0.2, rec: 1, rec_yd: 0.1, rec_td: 6, bonus_rec_te: 0.5 };

describe('season review scoring', () => {
  it('scores raw stat lines with league weights and ignores unscored keys', () => {
    expect(scoreStats({ rec: 4, rec_yd: 31, bonus_rec_te: 4, rec_tgt: 9, off_snp: 57 }, scoring)).toBe(9.1);
    expect(scoreStats({ rush_att: 20, rush_yd: 100, rush_td: 1 }, scoring)).toBe(20);
  });

  it('counts games from gp and keeps scoreless active weeks', () => {
    const lines = aggregateSeason([
      { week: 2, stats: { a: { gp: 1, rec: 5 } } },
      { week: 1, stats: { a: { gp: 1, rec: 1 }, b: { gp: 0 } } },
      { week: 3, stats: { a: { gp: 1 } } },
    ], scoring);
    expect(lines.get('a')).toMatchObject({ points: 6, games: 3, pointsPerGame: 2, weeklyPoints: [1, 5, 0] });
    expect(lines.has('b')).toBe(false);
  });

  it('re-scores base PPR projections for league rules through the shared calculator', () => {
    const rules = { ...DEFAULT_SCORING_RULES, rushing: { ...DEFAULT_SCORING_RULES.rushing, attemptBonus: 0.2 } };
    expect(leagueProjection({ projectedPoints: 200, projectedReceptions: 80 }, 'TE', rules)).toBe(240);
    expect(leagueProjection({ projectedPoints: 200, projectedRushAttempts: 250, projectedReceptions: 40 }, 'RB', rules)).toBe(250);
    // Half PPR: an 80-catch receiver loses 40 of the full-PPR base, and the base wins over an adjusted total.
    const halfPpr = { ...rules, receiving: { ...rules.receiving, reception: 0.5 } };
    expect(leagueProjection({ projectedPoints: 999, baseProjectedPoints: 200, projectedReceptions: 80 }, 'WR', halfPpr)).toBe(160);
    expect(leagueProjection({ projectedPoints: 5 }, 'DST', rules)).toBeNull();
  });
});

describe('replacement and value over cost', () => {
  it('fills fixed starters first, then FLEX from the best remaining eligible players', () => {
    const slots = starterSlotsFromRoster('QB RB WR FLEX BN'.split(' '), FLEX_GROUPS.standard);
    const players = [
      { position: 'QB', points: 300 }, { position: 'QB', points: 250 }, { position: 'QB', points: 200 },
      { position: 'RB', points: 180 }, { position: 'RB', points: 170 }, { position: 'RB', points: 160 }, { position: 'RB', points: 90 },
      { position: 'WR', points: 175 }, { position: 'WR', points: 150 }, { position: 'WR', points: 100 },
    ];
    // Two teams: QB1×2, RB1×2, WR1×2, then FLEX×2 = RB 160 and WR 100.
    expect(Object.fromEntries(replacementLevels(players, slots, 2))).toEqual({ QB: 200, RB: 90, WR: 0 });
  });

  it('averages realized VOR within the window around each pick', () => {
    const expected = expectedValueBySlot([{ pickNo: 1, vor: 90 }, { pickNo: 2, vor: 30 }, { pickNo: 3, vor: 0 }, { pickNo: 10, vor: 6 }], 1);
    expect([...expected]).toEqual([[1, 60], [2, 40], [3, 15], [10, 6]]);
  });

  it('signs ADP deltas so later-than-ADP picks are values', () => {
    expect(adpDelta(96, 31)).toBe(65);
    expect(adpDelta(5, 8)).toBe(-3);
    expect(adpDelta(5, null)).toBeNull();
  });
});

describe('rank statistics', () => {
  it('computes Spearman rho with average ranks for ties', () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBe(1);
    expect(spearman([1, 2, 3, 4], [40, 30, 20, 10])).toBe(-1);
    expect(spearman([1, 2, 2, 4], [1, 3, 2, 4])).toBeCloseTo(0.949, 3);
    expect(spearman([1, 2], [1, 2])).toBeNull();
    expect(spearman([1, 1, 1], [1, 2, 3])).toBeNull();
  });
});

describe('draft structure', () => {
  it('finds the same slot in the next snake round', () => {
    expect(nextSnakePick(5, 10, 14)).toBe(16);
    expect(nextSnakePick(16, 10, 14)).toBe(25);
    expect(nextSnakePick(136, 10, 14)).toBeNull();
  });

  it('labels builds from early-round positions', () => {
    expect(classifyStrategy(['WR', 'RB', 'WR', 'WR', 'WR', 'QB'])).toEqual(['wr-heavy']);
    expect(classifyStrategy(['RB', 'TE', 'WR', 'QB', 'RB'])).toEqual(['balanced', 'early-qb', 'early-te']);
    expect(classifyStrategy(['WR', 'WR', 'TE', 'WR', 'QB'])).toEqual(['zero-rb', 'wr-heavy', 'early-te']);
    expect(classifyStrategy(['RB', 'WR', 'WR', 'WR', 'TE'])).toEqual(['hero-rb', 'wr-heavy']);
  });
});

describe('risk categories', () => {
  const base: RiskInput = {
    position: 'RB', yearsExp: 4, age: 25, priorSeasonGames: 17, priorTeam: 'DEN', draftTeam: 'DEN', teamQbChanged: false,
    contractYear: false, expertSpread: 0.5, expertSpreadThreshold: 1.2, sportsbookGap: 0.05, adpDelta: 0, isKeeper: false,
  };

  it('flags each supported risk from its own evidence', () => {
    expect(classifyRisks(base)).toEqual([]);
    expect(classifyRisks({
      ...base, age: 28, priorSeasonGames: 9, priorTeam: 'DAL', teamQbChanged: true, contractYear: true,
      expertSpread: 1.2, sportsbookGap: -0.2, adpDelta: -12,
    })).toEqual(['prior-missed-games', 'age-cliff', 'team-change', 'qb-change', 'contract-year', 'expert-disagreement', 'sportsbook-disagreement', 'reach-vs-adp']);
  });

  it('does not treat rookies as injured or traded, or keepers as reaches', () => {
    expect(classifyRisks({ ...base, yearsExp: 0, priorSeasonGames: 0, priorTeam: null, adpDelta: -40, isKeeper: true })).toEqual(['rookie']);
    expect(classifyRisks({ ...base, position: 'QB', teamQbChanged: true })).toEqual([]);
  });

  it('compares sportsbook lines with the projection only on priced markets', () => {
    const gap = sportsbookProjectionGap(
      [{ market: 'rushingYards', line: 1100 }, { market: 'rushingYards', line: 900 }, { market: 'rushingTouchdowns', line: 8.5 }, { market: 'milestones', line: 1 }],
      { rushingYards: 800, rushingTouchdowns: 7, receptions: 50 },
      scoring
    );
    // Books: 100 + 51 = 151 points; projection: 80 + 42 = 122 points.
    expect(gap).toEqual({ gap: 0.238, markets: 2 });
    expect(sportsbookProjectionGap([], { rushingYards: 800 }, scoring)).toBeNull();
  });
});

describe('acquisitions', () => {
  it('attributes a started player to the latest add on or before that week, else the draft', () => {
    const adds = new Map([['4:p1', [
      { week: 3, created: 30, rosterId: 4, playerId: 'p1', type: 'waiver' as const, transactionId: 't1', faabBid: 5 },
      { week: 6, created: 60, rosterId: 4, playerId: 'p1', type: 'trade' as const, transactionId: 't2', faabBid: null },
    ]]]);
    const drafted = new Map([['p2', 4], ['p1', 7]]);
    expect(acquisitionSource(4, 'p1', 2, adds, drafted)).toBe('other');
    expect(acquisitionSource(4, 'p1', 4, adds, drafted)).toBe('waiver');
    expect(acquisitionSource(4, 'p1', 6, adds, drafted)).toBe('trade');
    expect(acquisitionSource(4, 'p2', 6, adds, drafted)).toBe('draft');
  });

  it('keeps separate pickups of the same player by the same roster as separate stints', () => {
    const adds = new Map([['4:p1', [
      { week: 2, created: 20, rosterId: 4, playerId: 'p1', type: 'waiver' as const, transactionId: 'w1', faabBid: 12 },
      { week: 5, created: 50, rosterId: 4, playerId: 'p1', type: 'free_agent' as const, transactionId: 'f1', faabBid: null },
    ]]]);
    const row = (points: number, started: boolean) => ({ roster_id: 4, players: ['p1'], starters: started ? ['p1'] : [], players_points: { p1: points } });
    const stints = pickupStints([
      { week: 2, rows: [row(10, true)] }, { week: 3, rows: [row(4, false)] }, { week: 5, rows: [row(20, true)] }, { week: 6, rows: [row(7, true)] },
    ], adds, 6);
    expect(stints).toEqual([
      { transactionId: 'w1', rosterId: 4, playerId: 'p1', firstWeek: 2, source: 'waiver', faabBid: 12, rostered: 14, started: 10 },
      { transactionId: 'f1', rosterId: 4, playerId: 'p1', firstWeek: 5, source: 'free_agent', faabBid: null, rostered: 27, started: 27 },
    ]);
  });

  it('keeps a pickup dropped before it ever appears in a matchup as a zero-point stint', () => {
    const adds = new Map([
      ['4:p1', [{ week: 2, created: 20, rosterId: 4, playerId: 'p1', type: 'waiver' as const, transactionId: 'w1', faabBid: 3 }]],
      ['4:p2', [{ week: 3, created: 30, rosterId: 4, playerId: 'p2', type: 'free_agent' as const, transactionId: 'f2', faabBid: null }]],
      ['4:p3', [{ week: 9, created: 90, rosterId: 4, playerId: 'p3', type: 'free_agent' as const, transactionId: 'late', faabBid: null }]],
      ['4:p4', [{ week: 2, created: 21, rosterId: 4, playerId: 'p4', type: 'trade' as const, transactionId: 't1', faabBid: null }]],
    ]);
    // p2 is added in week 3's transactions but first plays for the roster in week 4.
    const stints = pickupStints([{ week: 4, rows: [{ roster_id: 4, players: ['p2'], starters: ['p2'], players_points: { p2: 8 } }] }], adds, 6);
    expect(stints).toEqual([
      { transactionId: 'w1', rosterId: 4, playerId: 'p1', firstWeek: 2, source: 'waiver', faabBid: 3, rostered: 0, started: 0 },
      { transactionId: 'f2', rosterId: 4, playerId: 'p2', firstWeek: 4, source: 'free_agent', faabBid: null, rostered: 8, started: 8 },
    ]);
  });
});

describe('parsing helpers', () => {
  it('parses quoted CSV fields and normalizes player names', () => {
    expect(parseCsv('id,name,url\r\n1,"Smith, Jr.","a ""b"""\n2,Lee,\n')).toEqual([
      ['id', 'name', 'url'], ['1', 'Smith, Jr.', 'a "b"'], ['2', 'Lee', ''],
    ]);
    expect(normalizeName("Travis Etienne Jr.")).toBe(normalizeName('Travis Etienne'));
    expect(normalizeName("Ja'Marr Chase")).toBe('jamarr chase');
  });
});

describe('season review entry decisions', () => {
  it('parses flags after pnpm forwarding and rejects unknown or non-numeric values', () => {
    const options = parseSeasonReviewArgs(['--', '--season', '2026', '--through-week', '11', '--out', 'reports'], '/work');
    expect(options).toMatchObject({ season: 2026, throughWeek: 11, outDir: '/work/reports', managerSlot: null, managerRosterId: null });
    expect(parseSeasonReviewArgs(['--manager-roster-id', '4'], '/work').managerRosterId).toBe(4);
    expect(() => parseSeasonReviewArgs(['--manager-roster-id', 'four'], '/work')).toThrow('positive integer');
    expect(() => parseSeasonReviewArgs(['--seasons', '2026'], '/work')).toThrow('Unknown option');
    expect(() => parseSeasonReviewArgs(['--season', 'next'], '/work')).toThrow('positive integer');
  });

  it('refuses to guess the manager slot when evidence is missing or conflicting', () => {
    expect(resolveManagerSlot(null, [{ source: 'keepers', slot: 5 }, { source: 'rehearsal', slot: 5 }]).slot).toBe(5);
    expect(() => resolveManagerSlot(null, [{ source: 'keepers', slot: 5 }, { source: 'rehearsal', slot: 6 }])).toThrow('disagrees');
    expect(() => resolveManagerSlot(null, [])).toThrow('--manager-slot');
    expect(resolveManagerSlot(3, [{ source: 'keepers', slot: 5 }]).slot).toBe(3);
  });

  it('stops at the last fully scored week before the in-progress week', () => {
    const points = new Map([[10, 1400], [11, 1259], [12, 35]]);
    expect(lastScoredWeek(12, 2026, 2026, points)).toBe(11);
    expect(lastScoredWeek(3, 2027, 2026, new Map([[17, 1300], [18, 0]]))).toBe(17);
  });

  it('keeps player stats through the last completed NFL week, never earlier than live standings', () => {
    expect(completedNflWeek(12, 2026, 'regular', 2026)).toBe(11);
    expect(completedNflWeek(18, 2026, 'post', 2026)).toBe(18);
    expect(completedNflWeek(1, 2027, 'pre', 2026)).toBe(18);
    expect(resolveCutoffs(null, 11, 11, 17, 15)).toEqual({ stats: 11, standings: 11 });
    // Full-season rerun: Sleeper scores through last_scored_leg 17, but W-L and PF are regular season (playoffs start week 15).
    expect(resolveCutoffs(18, 18, 17, 17, 15)).toEqual({ stats: 18, standings: 14 });
    expect(resolveCutoffs(null, 18, 17, 17, 15)).toEqual({ stats: 18, standings: 14 });
    expect(resolveCutoffs(14, 18, 17, 17, 15)).toEqual({ stats: 14, standings: 14 });
    expect(resolveCutoffs(null, 18, 17, 17, null)).toEqual({ stats: 18, standings: 17 });
    expect(() => resolveCutoffs(13, 18, 17, 17, 15)).toThrow('standings are live');
    expect(() => resolveCutoffs(12, 11, 11, 17, 15)).toThrow('last completed NFL week');
    expect(() => resolveCutoffs(null, 0, 0, null, null)).toThrow('No scored weeks');
    // Sleeper has partly scored week 12 but nflverse has week 11 as the last final week: stop instead of using week 12.
    expect(() => resolveCutoffs(null, 11, 12, 17, 15)).toThrow('Rerun once week 12 is final');
    expect(() => resolveCutoffs(12, 11, 12, 17, 15)).toThrow('Rerun once week 12 is final');
  });

  it('refuses any output file inside the checkout that git does not ignore', async () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
    const run = (paths: readonly string[]) => Effect.runPromiseExit(assertPrivateOutputs(paths));
    // `..season-review` starts with dots but is a directory inside the checkout.
    const leaked = await run([join(root, '..season-review', 'season-review-week-11.md')]);
    expect(leaked._tag).toBe('Failure');
    const ignored = await run([join(root, 'data', 'season-review', '2026', 'season-review-week-11.md'), join(root, 'data', 'season-review', '2026', 'raw', 'state_nfl.json')]);
    expect(ignored._tag).toBe('Success');
    expect((await run([join(root, '..', 'outside-checkout', 'season-review-week-11.md')]))._tag).toBe('Success');
  });

  it('counts a week as completed only when every regular-season game in it is final', () => {
    const csv = [
      'game_id,season,game_type,week,away_score,home_score',
      ...Array.from({ length: 9 }, (_, index) => `w${String(index + 1)},2026,REG,${String(index + 1)},10,7`),
      'a,2026,REG,10,20,17', 'b,2026,REG,11,24,21', 'c,2026,REG,11,,', 'd,2026,REG,12,,',
      'e,2025,REG,11,10,13', 'f,2026,POST,19,,',
    ].join('\n');
    expect(lastFinalScheduleWeek(csv, 2026)).toBe(10);
    expect(lastFinalScheduleWeek(csv.replace('c,2026,REG,11,,', 'c,2026,REG,11,3,7'), 2026)).toBe(11);
  });

  it('stops the schedule cutoff at a week missing from the schedule', () => {
    const csv = ['game_id,season,game_type,week,away_score,home_score', 'a,2026,REG,1,20,17', 'b,2026,REG,3,24,21'].join('\n');
    expect(lastFinalScheduleWeek(csv, 2026)).toBe(1);
    expect(lastFinalScheduleWeek(csv.replace('a,2026,REG,1', 'a,2026,REG,2'), 2026)).toBe(0);
  });

  it('suggests only a recovery the standings cutoff allows when week stats are missing', () => {
    expect(missingStatsMessage(11, 11)).toContain('no earlier --through-week is valid');
    expect(missingStatsMessage(11, 11)).not.toContain('between');
    expect(missingStatsMessage(13, 11)).toContain('between 11 and 12');
  });

  it('fails when Sleeper rolls its week or season type while the report reads', () => {
    const state = decodeSleeperState({ week: 12, leg: 12, season: '2026', season_type: 'regular' });
    expect(stateChangeProblem(state, { ...state })).toBeNull();
    expect(stateChangeProblem(state, { ...state, week: 13, leg: 13 })).toContain('week 12 (leg 12) to 2026 regular week 13 (leg 13)');
    // A roll that moves only the leg names both legs, not the same week twice.
    expect(stateChangeProblem(state, { ...state, leg: 13 })).toContain('week 12 (leg 12) to 2026 regular week 12 (leg 13)');
    expect(stateChangeProblem({ ...state, leg: null }, { ...state, week: 13, leg: null })).toContain('week 12 to 2026 regular week 13 while');
    expect(stateChangeProblem(state, { ...state, season_type: 'post' })).toContain('Rerun');
    // Equivalent numeric spellings of one week decode to the same state, so they are no change.
    expect(stateChangeProblem(state, decodeSleeperState({ week: '12', leg: '12', season: 2026, season_type: 'regular' }))).toBeNull();
  });

  it('decodes numeric-string NFL state weeks and seasons to numbers, and rejects non-numeric ones', () => {
    expect(decodeSleeperState({ week: '11', leg: '11', season: '2026', season_type: 'regular' })).toEqual({ week: 11, leg: 11, season: 2026, season_type: 'regular' });
    expect(decodeSleeperState({ week: 11, season: 2026, season_type: 'regular' })).toEqual({ week: 11, season: 2026, season_type: 'regular' });
    expect(() => decodeSleeperState({ week: '', season: '2026', season_type: 'regular' })).toThrow();
    expect(() => decodeSleeperState({ week: 'eleven', season: '2026', season_type: 'regular' })).toThrow();
  });

  it('gives a string-valued last_scored_leg the same standings cutoff as a numeric one', () => {
    const league = (settings: Record<string, unknown>) => decodeSleeperLeague({
      league_id: 'l', season: '2026', total_rosters: 2, roster_positions: [], scoring_settings: {}, settings: { name: 'kept', ...settings },
    });
    const numeric = league({ last_scored_leg: 10, leg: 11, playoff_week_start: 15 }).settings;
    const strings = league({ last_scored_leg: '10', leg: '11', playoff_week_start: '15' }).settings;
    expect(strings).toEqual(numeric);
    expect(strings['name']).toBe('kept');
    const cutoff = (settings: typeof numeric) => resolveCutoffs(null, 11, 11, settings.last_scored_leg ?? null, settings.playoff_week_start ?? null);
    expect(cutoff(strings)).toEqual(cutoff(numeric));
    expect(cutoff(strings)).toEqual({ stats: 11, standings: 10 });
    expect(league({}).settings.last_scored_leg).toBeUndefined();
  });

  it('fails when the league scored-week markers move between the league read and the re-read after rosters', () => {
    expect(leagueMarkerProblem({ last_scored_leg: 11, leg: 12 }, { last_scored_leg: 11, leg: 12 })).toBeNull();
    expect(leagueMarkerProblem({ last_scored_leg: 11, leg: 12 }, { last_scored_leg: 12, leg: 12 })).toContain('last_scored_leg moved from 11 to 12');
    expect(leagueMarkerProblem({ last_scored_leg: 11, leg: 12 }, { last_scored_leg: 11, leg: 13 })).toContain('Rerun the report');
    expect(leagueMarkerProblem({ last_scored_leg: null }, { last_scored_leg: null })).toBeNull();
    expect(leagueMarkerProblem({ last_scored_leg: null }, {})).toBeNull();
    expect(leagueMarkerProblem({ last_scored_leg: null }, { last_scored_leg: 11 })).toContain('moved from null to 11');
  });

  it('writes owner-only files whatever they replace, and refuses a temp path git does not ignore', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'season-review-mode-')));
    try {
      await writeFile(join(base, 'report.md'), 'old\n');
      await chmod(join(base, 'report.md'), 0o644);
      expect((await Effect.runPromiseExit(writePrivateFile(join(base, 'report.md'), 'private\n')))._tag).toBe('Success');
      expect((await stat(join(base, 'report.md'))).mode & 0o777).toBe(0o600);
      expect((await Effect.runPromiseExit(writePrivateFile(join(base, 'fresh.md'), 'private\n')))._tag).toBe('Success');
      expect((await stat(join(base, 'fresh.md'))).mode & 0o777).toBe(0o600);
      // The ignore rule covers the report name but not its `.report.md.<uuid>.tmp` sibling: nothing is written.
      const repo = join(base, 'repo');
      await mkdir(join(repo, 'out'), { recursive: true });
      execFileSync('git', ['init', '-q', repo]);
      await writeFile(join(repo, '.gitignore'), 'out/*.md\n');
      expect((await Effect.runPromiseExit(writePrivateFile(join(repo, 'out', 'report.md'), 'private\n', repo)))._tag).toBe('Failure');
      expect(await readdir(join(repo, 'out'))).toEqual([]);
      await writeFile(join(repo, '.gitignore'), 'out/\n');
      expect((await Effect.runPromiseExit(writePrivateFile(join(repo, 'out', 'report.md'), 'private\n', repo)))._tag).toBe('Success');
      expect(await readdir(join(repo, 'out'))).toEqual(['report.md']);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  // The child announces its pid on stdout, so the test waits on that event instead of polling; the generous budget
  // covers process start-up and the ps-based group stop under a loaded machine and is not part of the assertion.
  it('does not complete an interrupted child process until the child has exited', { timeout: 60_000 }, async () => {
    let printed = '';
    let announce!: (pid: number) => void;
    const started = new Promise<number>((resolve) => { announce = resolve; });
    const script = 'process.stdout.write(process.pid + "\\n"); setInterval(() => {}, 1000);';
    const fiber = Effect.runFork(processEffect(process.execPath, ['-e', script], {
      timeoutMs: 60_000,
      onStdout: (text) => { printed += text; if (printed.includes('\n')) announce(Number(printed.trim())); },
    }));
    const pid = await started;
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it('omits optional risk snapshots for another season', () => {
    expect(snapshotSeasonProblem('contracts.json', 2026, 2026)).toBeNull();
    expect(snapshotSeasonProblem('sportsbook-snapshot.json', 2026, 2025)).toContain('sportsbook-snapshot.json is for season 2026, not 2025; omitted');
  });

  it('uses keeper slot evidence only from the requested season', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'season-review-keepers-')));
    try {
      await mkdir(join(base, 'league-history'), { recursive: true });
      await writeFile(join(base, 'league-history', 'current-keepers.json'), JSON.stringify({
        season: 2026, keepers: [{ playerName: 'Keeper', position: 'WR', team: 3, round: 5, isMyKeeper: true }],
      }));
      expect(await Effect.runPromise(slotEvidence(base, 'D', 2026))).toEqual([{ source: 'current-keepers isMyKeeper (Keeper)', slot: 3 }]);
      expect(await Effect.runPromise(slotEvidence(base, 'D', 2025))).toEqual([]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('replaces a hard-linked output instead of writing into the shared inode, and leaves no temp file', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'season-review-hardlink-')));
    try {
      await writeFile(join(base, 'tracked.md'), 'tracked\n');
      await link(join(base, 'tracked.md'), join(base, 'report.md'));
      expect((await Effect.runPromiseExit(writePrivateFile(join(base, 'report.md'), 'private\n')))._tag).toBe('Success');
      expect(await readFile(join(base, 'tracked.md'), 'utf8')).toBe('tracked\n');
      expect(await readFile(join(base, 'report.md'), 'utf8')).toBe('private\n');
      expect((await Effect.runPromiseExit(writePrivateFile(join(base, 'missing-dir', 'report.md'), 'private\n')))._tag).toBe('Failure');
      expect((await readdir(base)).sort()).toEqual(['report.md', 'tracked.md']);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('checks outputs by real path, so a symlink or alternate spelling into the checkout is still git-ignore checked', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'season-review-guard-')));
    try {
      const repo = join(base, 'repo');
      await mkdir(join(repo, 'ignored'), { recursive: true });
      execFileSync('git', ['init', '-q', repo]);
      await writeFile(join(repo, '.gitignore'), 'ignored/\n');
      await symlink(repo, join(base, 'link'));
      const run = (path: string) => Effect.runPromiseExit(assertPrivateOutputs([path], repo));
      expect((await run(join(base, 'link', 'leak', 'report.md')))._tag).toBe('Failure');
      expect((await run(join(base, 'link', 'ignored', 'new', 'report.md')))._tag).toBe('Success');
      expect((await run(join(base, 'elsewhere', 'report.md')))._tag).toBe('Success');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it.skipIf(!existsSync('/System/Volumes/Data'))('matches the checkout by device and inode, so a macOS firmlink spelling is still git-ignore checked', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'season-review-firmlink-')));
    try {
      const repo = join(base, 'repo');
      await mkdir(join(repo, 'ignored'), { recursive: true });
      execFileSync('git', ['init', '-q', repo]);
      await writeFile(join(repo, '.gitignore'), 'ignored/\n');
      const firmlinked = join('/System/Volumes/Data', repo);
      for (const [root, path] of [[repo, join(firmlinked, 'leak', 'report.md')], [firmlinked, join(repo, 'leak', 'report.md')]] as const) {
        expect((await Effect.runPromiseExit(assertPrivateOutputs([path], root)))._tag).toBe('Failure');
      }
      expect((await Effect.runPromiseExit(assertPrivateOutputs([join(firmlinked, 'ignored', 'report.md')], repo)))._tag).toBe('Success');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('refuses to write through a symlink at an output path, dangling or not', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'season-review-symlink-')));
    try {
      const repo = join(base, 'repo');
      const out = join(base, 'out');
      await mkdir(out, { recursive: true });
      execFileSync('git', ['init', '-q', repo]);
      await symlink(join(repo, 'leak.md'), join(out, 'dangling.md'));
      await writeFile(join(base, 'target.md'), 'kept\n');
      await symlink(join(base, 'target.md'), join(out, 'live.md'));
      await symlink(join(repo, 'leakdir'), join(out, 'raw'));
      const run = (path: string) => Effect.runPromiseExit(assertPrivateOutputs([path], repo));
      expect((await run(join(out, 'dangling.md')))._tag).toBe('Failure');
      expect((await run(join(out, 'live.md')))._tag).toBe('Failure');
      expect((await run(join(out, 'raw', 'state_nfl.json')))._tag).toBe('Failure');
      expect((await Effect.runPromiseExit(writePrivateFile(join(out, 'dangling.md'), 'private\n')))._tag).toBe('Failure');
      expect((await Effect.runPromiseExit(writePrivateFile(join(out, 'live.md'), 'private\n')))._tag).toBe('Failure');
      expect(existsSync(join(repo, 'leak.md'))).toBe(false);
      expect(await readFile(join(base, 'target.md'), 'utf8')).toBe('kept\n');
      expect((await Effect.runPromiseExit(writePrivateFile(join(out, 'report.md'), 'private\n')))._tag).toBe('Success');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('accepts only a same-season FantasyPros snapshot refreshed before the draft', () => {
    const draftStart = Date.parse('2026-09-05T20:00:00Z');
    expect(predraftSnapshotProblem({ season: 2026, refreshedAt: '2026-08-30T21:16:15Z' }, 2026, draftStart)).toBeNull();
    expect(predraftSnapshotProblem({ season: 2025, refreshedAt: '2025-08-30T21:16:15Z' }, 2026, draftStart)).toContain('season 2025');
    expect(predraftSnapshotProblem({ season: 2026, refreshedAt: '2026-10-01T00:00:00Z' }, 2026, draftStart)).toContain('not before the draft');
  });
  it('checks every output path before writing any, so a rejected report leaves the raw files untouched', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'season-review-batch-')));
    try {
      const repo = join(base, 'repo');
      const out = join(base, 'out');
      await mkdir(join(out, 'raw'), { recursive: true });
      execFileSync('git', ['init', '-q', repo]);
      await writeFile(join(out, 'raw', 'state_nfl.json'), 'old raw\n');
      await writeFile(join(base, 'target.md'), 'kept\n');
      await symlink(join(base, 'target.md'), join(out, 'report.md'));
      const outputs = new Map([[join(out, 'raw', 'state_nfl.json'), 'new raw\n'], [join(out, 'raw', 'fresh.json'), 'new\n'], [join(out, 'report.md'), 'report\n']]);
      expect((await Effect.runPromiseExit(writePrivateOutputs(outputs, repo)))._tag).toBe('Failure');
      expect(await readFile(join(out, 'raw', 'state_nfl.json'), 'utf8')).toBe('old raw\n');
      expect(existsSync(join(out, 'raw', 'fresh.json'))).toBe(false);
      expect(await readFile(join(base, 'target.md'), 'utf8')).toBe('kept\n');
      // With the symlink gone the same batch writes, creating missing directories, and leaves no temp files.
      await rm(join(out, 'report.md'));
      const nested = new Map([...outputs, [join(out, 'new-dir', 'x.json'), 'x\n']]);
      expect((await Effect.runPromiseExit(writePrivateOutputs(nested, repo)))._tag).toBe('Success');
      expect(await readFile(join(out, 'raw', 'state_nfl.json'), 'utf8')).toBe('new raw\n');
      expect(await readFile(join(out, 'new-dir', 'x.json'), 'utf8')).toBe('x\n');
      expect([...await readdir(out), ...await readdir(join(out, 'raw'))].filter((name) => name.endsWith('.tmp'))).toEqual([]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
