import { asProbability, asRank, asVor } from '../units/brands.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROSTER_REQUIREMENTS, type RosterRequirements } from '../draft.js';
import { type Player, type Position } from '../player.js';
import {
  estimateMockSurvivalProbabilities, getKeeperAtPick, selectCpuPlayer, simulateCpuDraft,
  type MockDraftEngineConfig, type MockDraftPickLike, type MockKeeperAssignment, type MockLeagueHistoryModel, type SelectCpuPlayerInput,
} from './mock-draft-engine.js';

function player(
  id: string,
  position: Position,
  marketRank: number,
  valueOverReplacement: number = 12
): Player {
  return {
    id,
    name: id,
    position,
    team: 'BUF',
    byeWeek: 7,
    ecrRank: asRank(marketRank),
    positionalRank: asRank(marketRank),
    sleeperAdp: marketRank,
    consensusAdp: marketRank,
    valueScore: 0,
    marketRank,
    marketAdp: marketRank,
    marketAdpTrend: 0,
    isContractYear: false,
    offensiveEnvironmentScore: 7,
    projectedPoints: 250 - marketRank,
    customProjectedPoints: 250 - marketRank,
    valueOverReplacement: asVor(valueOverReplacement),
    tier: Math.ceil(marketRank / 12),
    tierDropoffScore: marketRank % 12 === 0 ? 0.8 : 0.1,
    tierDropoffPoints: marketRank % 12 === 0 ? 10 : 1,
    nextPickSurvivalProbability: asProbability(0.5),
    ceilingScore: 8,
    floorScore: 5,
    upsideScore: 7,
    uncertaintyScore: 3,
    injuryRiskScore: 2,
    predictionSource: 'model',
    newsStatus: 'healthy',
    stackPartnerTeam: 'BUF',
    highlightLevel: 'neutral',
  };
}

const positions: readonly Position[] = [
  'RB', 'WR', 'RB', 'WR', 'TE', 'RB', 'WR', 'QB', 'RB', 'WR', 'K',
];

const players = Array.from({ length: 150 }, (_, index) =>
  player(
    `player-${String(index + 1)}`,
    positions[index % positions.length] ?? 'WR',
    index + 1,
    24 - (index % 20)
  )
);

const config: MockDraftEngineConfig = { draftType: 'snake',
  totalTeams: 10,
  totalRounds: 15,
  myPickPosition: 5,
  rosterRequirements: DEFAULT_ROSTER_REQUIREMENTS,
  randomness: 0.6,
  seed: 42,
};

const javonte: MockKeeperAssignment = {
  playerId: 'javonte',
  playerName: 'Javonte Williams',
  position: 'RB',
  teamIndex: 4,
  round: 10,
};

describe('mock draft engine', () => {
  it.each(['snake', 'auction'] as const)('reserves a %s keeper at its team-round pick (team 5, round 10 = 10.06)', (draftType) => {
    expect(getKeeperAtPick([javonte], 96, 10, draftType)).toEqual(javonte);
    expect(getKeeperAtPick([javonte], 95, 10, draftType)).toBeUndefined();
  });

  it('is reproducible for a seed and samples only the plausible top 10-15', () => {
    const input = {
      players,
      draftedPlayerIds: new Set<string>(),
      history: [],
      keepers: [],
      currentPick: 1,
      config,
    } as const;
    const first = selectCpuPlayer(input);
    const second = selectCpuPlayer(input);

    expect(first?.player.id).toBe(second?.player.id);
    expect(first?.shortlist.length).toBeGreaterThanOrEqual(10);
    expect(first?.shortlist.length).toBeLessThanOrEqual(15);
    expect(first?.shortlist.map((row) => row.player.id)).toContain(first?.player.id);

    const outcomes = new Set(
      Array.from({ length: 20 }, (_, seed) => selectCpuPlayer({
        ...input,
        config: { ...config, seed },
      })?.player.id)
    );
    expect(outcomes.size).toBeGreaterThan(1);
  });

  it('respects roster construction and delays special teams', () => {
    const picks = simulateCpuDraft({
      players,
      keepers: [],
      config,
      freshSelectionLimit: 150,
    }).filter((pick) => pick.source === 'cpu');
    const perTeam = new Map<number, Record<Position, number>>();
    for (const pick of picks) {
      const counts = perTeam.get(pick.teamIndex) ?? {
        QB: 0,
        RB: 0,
        WR: 0,
        TE: 0,
        K: 0,
        DEF: 0,
      };
      counts[pick.position] += 1;
      perTeam.set(pick.teamIndex, counts);
    }

    expect([...perTeam.values()].every((counts) => counts.QB <= 2)).toBe(true);
    expect([...perTeam.values()].every((counts) => counts.TE <= 2)).toBe(true);
    const kickerPicks = picks.filter((pick) => pick.position === 'K');
    expect(kickerPicks.length).toBeGreaterThan(0);
    expect(kickerPicks.every((pick) => Math.ceil(pick.pickNumber / config.totalTeams) >= 13)).toBe(true);
  });

  it('counts a keeper as drafted even when the caller omitted its ID', () => {
    const keeper = { ...javonte, playerId: 'player-1', teamIndex: 0, round: 1 };
    const input = {
      players,
      history: [],
      keepers: [keeper],
      currentPick: 1,
      config,
      iterations: 10,
    };
    const omitted = estimateMockSurvivalProbabilities({
      ...input,
      draftedPlayerIds: new Set<string>(),
    });
    const reserved = estimateMockSurvivalProbabilities({
      ...input,
      draftedPlayerIds: new Set([keeper.playerId]),
    });

    expect(omitted[keeper.playerId]).toBe(0);
    expect(Object.fromEntries(Object.entries(omitted).filter(
      ([id]) => id !== keeper.playerId
    ))).toEqual(reserved);
  });

  it('returns seeded Monte Carlo survival estimates for the next user pick', () => {
    const first = estimateMockSurvivalProbabilities({
      players,
      draftedPlayerIds: new Set<string>(),
      history: [],
      keepers: [],
      currentPick: 1,
      config,
      iterations: 100,
    });
    const second = estimateMockSurvivalProbabilities({
      players,
      draftedPlayerIds: new Set<string>(),
      history: [],
      keepers: [],
      currentPick: 1,
      config,
      iterations: 100,
    });

    expect(first).toEqual(second);
    expect(first['player-1']).toBeLessThan(1);
    expect(first['player-10']).toBeGreaterThan(0);
  });

  it('keeps RBs out of a receiving-only FLEX slot', () => {
    // Team 0 has QB, RB, RB, WR, WR, TE; the last pick must fill the WR/TE FLEX.
    const filled: readonly Position[] = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE'];
    const history = [1, 4, 5, 8, 9, 12].map((pickNumber, index) => ({
      pickNumber,
      playerId: `team-0-${String(index)}`,
      position: filled[index] ?? 'WR',
      teamIndex: 0,
    }));
    const selection = selectCpuPlayer({
      players: [player('surplus-rb', 'RB', 1), player('receiving-wr', 'WR', 60)],
      draftedPlayerIds: new Set(history.map((pick) => pick.playerId)),
      history,
      keepers: [],
      currentPick: 13,
      config: {
        ...config,
        totalTeams: 2,
        totalRounds: 7,
        randomness: 0,
        rosterRequirements: {
          ...DEFAULT_ROSTER_REQUIREMENTS,
          FLEX: { starters: 1, eligiblePositions: ['WR', 'TE'] },
          K: { starters: 0, max: 1 },
          DEF: { starters: 0, max: 1 },
          BENCH: { spots: 0 },
        },
      },
    });

    expect(selection?.player.id).toBe('receiving-wr');
  });

  describe('superflex leagues', () => {
    const superflex: MockDraftEngineConfig = {
      ...config,
      totalTeams: 2,
      totalRounds: 7,
      randomness: 0,
      rosterRequirements: {
        ...DEFAULT_ROSTER_REQUIREMENTS,
        QB: { starters: 1, max: 3 },
        FLEX: { starters: 1, eligiblePositions: ['QB', 'RB', 'WR', 'TE'] },
        K: { starters: 0, max: 1 },
        DEF: { starters: 0, max: 1 },
        BENCH: { spots: 0 },
      },
    };
    // Team 0 picks 1, 4, 5, 8, 9 and 12 in a two-team snake; pick 13 is its last.
    const filled: readonly Position[] = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE'];
    const history = [1, 4, 5, 8, 9, 12].map((pickNumber, index) => ({
      pickNumber,
      playerId: `team-0-${String(index)}`,
      position: filled[index] ?? 'WR',
      teamIndex: 0,
    }));

    it('lets a second QB fill the open superflex slot with the last pick', () => {
      const selection = selectCpuPlayer({
        players: [player('second-qb', 'QB', 20)],
        draftedPlayerIds: new Set(history.map((pick) => pick.playerId)),
        history,
        keepers: [],
        currentPick: 13,
        config: superflex,
      });

      expect(selection?.player.id).toBe('second-qb');
    });

    it('treats a second QB as a superflex need, not a redundant starter', () => {
      const selection = selectCpuPlayer({
        players: [player('second-qb', 'QB', 20), player('extra-k', 'K', 21)],
        draftedPlayerIds: new Set<string>(),
        history: history.slice(0, 5),
        keepers: [],
        currentPick: 12,
        config: { ...superflex, totalRounds: 8 },
      });
      const qb = selection?.shortlist.find((candidate) => candidate.player.id === 'second-qb');

      expect(qb?.components.rosterNeed).toBe(5);
    });
  });

  describe('what decides a CPU pick', () => {
    /** Team 0's pick in a round of a two-team snake: 1, 4, 5, 8, 9, 12, … */
    const teamZeroPick = (round: number): number => round % 2 === 1 ? round * 2 - 1 : round * 2;
    const drafted = (...positions: Position[]): MockDraftPickLike[] => positions.map((position, index) => ({
      pickNumber: teamZeroPick(index + 1), playerId: `mine-${String(index)}`, position, teamIndex: 0,
    }));
    /** The top-scored player when team 0 is on the clock. Without randomness, only the signals decide. */
    function cpuPick(candidates: readonly Player[], round: number, {
      requirements = {}, totalRounds = 20, ...input
    }: Partial<Pick<SelectCpuPlayerInput, 'history' | 'keepers' | 'historyModel'>> & {
      readonly requirements?: Partial<RosterRequirements>;
      readonly totalRounds?: number;
    } = {}): string | undefined {
      return selectCpuPlayer({
        players: candidates, draftedPlayerIds: new Set(), history: [], keepers: [], ...input,
        currentPick: teamZeroPick(round),
        config: { ...config, totalTeams: 2, totalRounds, randomness: 0, rosterRequirements: { ...DEFAULT_ROSTER_REQUIREMENTS, ...requirements } },
      })?.player.id;
    }
    const keeper = (position: Position, round: number): MockKeeperAssignment => ({
      playerId: 'kept', playerName: 'Kept', position, teamIndex: 0, round,
    });

    it('holds back a later round its keeper fills when counting picks left for starters', () => {
      // Rounds 5 and 6 must fill WR and TE because the round 7 pick is already a kept RB.
      expect(cpuPick([player('best-rb', 'RB', 1), player('needed-wr', 'WR', 60)], 5, {
        totalRounds: 7,
        history: drafted('QB', 'RB', 'RB', 'WR'),
        keepers: [keeper('RB', 7)],
        requirements: {
          FLEX: { starters: 0, eligiblePositions: [] }, K: { starters: 0, max: 0 }, DEF: { starters: 0, max: 0 }, BENCH: { spots: 1 },
        },
      })).toBe('needed-wr');
    });

    it('treats a kept TE as the starter before its round arrives', () => {
      const candidates = [player('te', 'TE', 10), player('wr', 'WR', 14)];
      expect(cpuPick(candidates, 8)).toBe('te');
      expect(cpuPick(candidates, 8, { keepers: [keeper('TE', 15)] })).toBe('wr');
    });

    it('counts a keeper once after its pick is on the board', () => {
      const kept = keeper('QB', 1);
      const history = [{ pickNumber: 1, playerId: kept.playerId, position: kept.position, teamIndex: 0, source: 'keeper' as const }];
      const options = { keepers: [kept], history };
      expect(cpuPick([player('second-qb', 'QB', 5)], 2, { ...options, requirements: { QB: { starters: 1, max: 2 } } })).toBe('second-qb');
      expect(cpuPick([player('second-qb', 'QB', 5)], 2, { ...options, requirements: { QB: { starters: 1, max: 1 } } })).toBeUndefined();
    });

    it.each([
      ['league-adjusted rank', { leagueAdjustedMarketRank: 5 }],
      ['market ADP', { marketAdp: 5 }],
      ['consensus ADP when market ADP is missing', { marketAdp: 0, consensusAdp: 5 }],
    ])('follows the %s ahead of the expert rank', (_label, market) => {
      expect(cpuPick([player('expert-favorite', 'WR', 15), { ...player('market-favorite', 'WR', 20), ...market }], 8)).toBe('market-favorite');
    });

    it('waits on a TE in round 1, and on a backup TE once every starter is filled', () => {
      expect(cpuPick([{ ...player('te', 'TE', 3), positionalRank: asRank(1) }, player('wr', 'WR', 8)], 1)).toBe('wr');
      expect(cpuPick([player('te', 'TE', 10), player('wr', 'WR', 20)], 8, {
        history: drafted('TE', 'RB', 'RB', 'WR', 'WR', 'RB', 'WR'),
      })).toBe('wr');
    });

    it('takes the last player before a tier drop or a long wait at the position', () => {
      const wr = player('wr', 'WR', 10);
      const rb = player('rb', 'RB', 14);
      expect(cpuPick([wr, rb, player('next-rb', 'RB', 15)], 8)).toBe('wr');
      expect(cpuPick([wr, rb, player('next-rb', 'RB', 40)], 8)).toBe('rb');
      expect(cpuPick([wr, { ...rb, tierDropoffScore: 1, tierDropoffPoints: 20 }], 8)).toBe('rb');
    });

    it('takes the player worth more in this league when the market is close', () => {
      const wr = player('wr', 'WR', 10);
      expect(cpuPick([wr, player('rb', 'RB', 14)], 8)).toBe('wr');
      expect(cpuPick([wr, player('rb', 'RB', 14, 40)], 8)).toBe('rb');
      expect(cpuPick([wr, { ...player('rb', 'RB', 14), customProjectedPoints: 280 }], 8)).toBe('rb');
    });

    describe('league and manager history', () => {
      // The RB wins this close call unless history points to the WR.
      const candidates = [player('rb', 'RB', 5), player('wr', 'WR', 6)];
      const flat = { picks: 10, pickRate: 0.2, earlyPickRate: 0.2, leaguePickRateDelta: 0 };
      const manager = (draftSlots: readonly number[], wr: Partial<typeof flat>): MockLeagueHistoryModel => ({
        managerTendencies: [{
          managerKey: 'manager', draftSlots, sampleSize: 50,
          positions: { QB: flat, RB: flat, WR: { ...flat, ...wr }, TE: flat, K: flat, DEF: flat },
        }],
      });

      it('drafts a position earlier when the league does, by early rounds first and top 100 after', () => {
        const early: MockLeagueHistoryModel = { positions: { WR: { top50RateDelta: 0.3, top100RateDelta: 0 } } };
        const later: MockLeagueHistoryModel = { positions: { WR: { top50RateDelta: 0, top100RateDelta: 0.3 } } };
        expect([3, 6].map((round) => cpuPick(candidates, round))).toEqual(['rb', 'rb']);
        expect([3, 6].map((round) => cpuPick(candidates, round, { historyModel: early }))).toEqual(['wr', 'rb']);
        expect([3, 6].map((round) => cpuPick(candidates, round, { historyModel: later }))).toEqual(['rb', 'wr']);
      });

      it('gives a manager habit only to the team in that draft slot', () => {
        expect(cpuPick(candidates, 3, { historyModel: manager([1], { leaguePickRateDelta: 0.3 }) })).toBe('wr');
        expect(cpuPick(candidates, 3, { historyModel: manager([2], { leaguePickRateDelta: 0.3 }) })).toBe('rb');
      });

      it('applies a habit of drafting a position early only in the early rounds', () => {
        const historyModel = manager([1], { earlyPickRate: 0.8 });
        expect([3, 6].map((round) => cpuPick(candidates, round, { historyModel }))).toEqual(['wr', 'rb']);
      });

      it('never lets history outweigh a large market gap', () => {
        expect(cpuPick([player('rb', 'RB', 5), player('wr', 'WR', 30)], 3, {
          historyModel: { positions: { WR: { top50RateDelta: 2 } } },
        })).toBe('rb');
      });
    });

    it('joins a QB run only when enough of the last six picks were drafted QBs', () => {
      const candidates = [player('wr', 'WR', 10), player('qb', 'QB', 20)];
      const recent = (positions: readonly Position[], source: 'cpu' | 'keeper' = 'cpu'): string | undefined => cpuPick(candidates, 8, {
        history: positions.map((position, index) => ({
          pickNumber: teamZeroPick(8) - positions.length + index, playerId: `other-${String(index)}`, position, teamIndex: 1, source,
        })),
      });
      expect(recent(['QB', 'QB', 'QB', 'WR', 'WR', 'WR'])).toBe('qb');
      expect(recent(['QB', 'WR', 'WR', 'WR', 'WR', 'WR'])).toBe('wr');
      // The run ended before the last six picks.
      expect(recent(['QB', 'QB', 'QB', 'WR', 'WR', 'WR', 'WR', 'WR', 'WR'])).toBe('wr');
      expect(recent(['QB', 'QB', 'QB', 'WR', 'WR', 'WR'], 'keeper')).toBe('wr');
    });
  });

  it('always takes the top player without randomness, and favors better players with it', () => {
    const candidates = Array.from({ length: 13 }, (_, index) => player(`wr-${String(index)}`, 'WR', index * 3 + 1));
    const picks = (randomness: number): (string | undefined)[] => Array.from({ length: 200 }, (_, seed) => selectCpuPlayer({
      players: candidates, draftedPlayerIds: new Set(), history: [], keepers: [], currentPick: 1, config: { ...config, randomness, seed },
    })?.player.id);
    const count = (ids: readonly (string | undefined)[], id: string): number => ids.filter((item) => item === id).length;

    expect(count(picks(0), 'wr-0')).toBe(200);
    const sampled = picks(0.6);
    expect(count(sampled, 'wr-0')).toBeLessThan(200);
    expect(count(sampled, 'wr-0')).toBeGreaterThan(count(sampled, 'wr-6'));
    expect(count(sampled, 'wr-6')).toBeGreaterThan(count(sampled, 'wr-12'));
  });

  describe('survival to the next user pick', () => {
    // Slot 5 of 10 picks 5, 16 and 25.
    const input = { players, draftedPlayerIds: new Set<string>(), history: [], keepers: [], currentPick: 5, config, iterations: 20 };
    /** Every trial removes one player per CPU pick, so the chances of being gone add up to the CPU picks simulated. */
    const simulatedPicks = (probabilities: Readonly<Record<string, number>>): number =>
      Object.values(probabilities).reduce((total, probability) => total + 1 - probability, 0);

    it('simulates only the CPU picks between the user pick on the clock and the next one', () => {
      expect(simulatedPicks(estimateMockSurvivalProbabilities(input))).toBeCloseTo(10);
      expect(simulatedPicks(estimateMockSurvivalProbabilities({ ...input, currentPick: 7 }))).toBeCloseTo(9);
    });

    it('looks past a user pick that a keeper already fills', () => {
      const keepers = [{ ...javonte, round: 2 }];
      // Picks 6-15 and 17-24.
      expect(simulatedPicks(estimateMockSurvivalProbabilities({ ...input, keepers }))).toBeCloseTo(18);
      expect(estimateMockSurvivalProbabilities({ ...input, keepers, config: { ...config, totalRounds: 2 } })).toEqual({});
    });

    it('remembers a team\'s simulated pick when it drafts again at the turn', () => {
      // Slot 1 of 2 picks 1 and 4, so team 2 picks twice, but it may roster only one of the two QBs.
      expect(simulatedPicks(estimateMockSurvivalProbabilities({
        ...input, currentPick: 1, players: [player('qb-1', 'QB', 1), player('qb-2', 'QB', 2)],
        config: {
          ...config, totalTeams: 2, myPickPosition: 1,
          rosterRequirements: { ...DEFAULT_ROSTER_REQUIREMENTS, QB: { starters: 1, max: 1 } },
        },
      }))).toBeCloseTo(1);
    });

    it('runs different trials in each batch, so batches add up to one longer run', () => {
      const whole = estimateMockSurvivalProbabilities({ ...input, iterations: 25 });
      const batches = [0, 5, 10, 15, 20].map((iterationOffset) => estimateMockSurvivalProbabilities({ ...input, iterations: 5, iterationOffset }));
      expect(batches[0]).not.toEqual(batches[1]);
      for (const [playerId, probability] of Object.entries(whole)) {
        expect(batches.reduce((total, batch) => total + (batch[playerId] ?? 0), 0) / 5).toBeCloseTo(probability, 3);
      }
    });

    it('uses league history for the simulated picks', () => {
      const historyModel: MockLeagueHistoryModel = { positions: { QB: { top50RateDelta: 0.5 } } };
      expect(estimateMockSurvivalProbabilities({ ...input, historyModel })['player-8'])
        .toBeLessThan(estimateMockSurvivalProbabilities(input)['player-8'] ?? 0);
    });
  });

  it('stops at the fresh pick limit and marks keeper picks apart from CPU picks', () => {
    const picks = simulateCpuDraft({ players, keepers: [{ ...javonte, teamIndex: 0, round: 1 }], config, freshSelectionLimit: 3 });
    expect(picks.map((pick) => [pick.pickNumber, pick.source])).toEqual([[1, 'keeper'], [2, 'cpu'], [3, 'cpu'], [4, 'cpu']]);
  });
});
