import { asProbability, asRank, asVor } from '../../units/brands.js';
import { describe, expect, it } from 'vitest';
import type { Player } from '../../player.js';
import {
  estimateLeagueSurvivalProbability,
  getNextUserPick,
  type LeagueSurvivalModel,
} from './survival.js';

function createPlayer(overrides: Partial<Player> = {}): Player {
  return {
    id: 'p1',
    name: 'Player One',
    position: 'QB',
    team: 'BAL',
    byeWeek: 7,
    ecrRank: asRank(38),
    positionalRank: asRank(6),
    sleeperAdp: 40,
    valueScore: 2,
    marketRank: 40,
    marketAdp: 40,
    marketAdpTrend: 0,
    isContractYear: false,
    offensiveEnvironmentScore: 7,
    projectedPoints: 250,
    valueOverReplacement: asVor(20),
    tier: 1,
    tierDropoffScore: 0.8,
    nextPickSurvivalProbability: asProbability(0.5),
    ceilingScore: 9,
    floorScore: 7,
    upsideScore: 8,
    uncertaintyScore: 4,
    injuryRiskScore: 1,
    predictionSource: 'model',
    newsStatus: 'healthy',
    stackPartnerTeam: 'BAL',
    highlightLevel: 'neutral',
    ...overrides,
  };
}

const historicalPickNumbers: NonNullable<
  LeagueSurvivalModel['historicalPickNumbers']
> = {
  QB: [5, 8, 12, 16, 20, 24, 28, 34, 40, 48, 58, 70],
  RB: [1, 3, 6, 9, 14, 20, 27, 35, 44, 55, 68, 82, 101, 122],
  WR: [2, 4, 7, 11, 16, 22, 29, 37, 46, 57, 70, 86, 104, 126],
  TE: [10, 19, 28, 42, 56, 73, 91, 110, 130],
  K: [105, 112, 118, 123, 128, 132, 136, 140],
  DEF: [102, 110, 117, 124, 129, 133, 137, 140],
};

const model: LeagueSurvivalModel = {
  generatedAt: '2026-05-29T00:00:00.000Z',
  modelVersion: 'test',
  leagueName: 'Test League',
  seasons: [2022, 2023, 2024, 2025],
  sampleSize: 500,
  positions: {
    QB: {
      position: 'QB',
      leagueMedianPick: 47,
      sleeperMedianPick: 62,
      pickPremium: -15,
      top50RateDelta: 0.2,
      top100RateDelta: 0.1,
      sampleSize: 48,
    },
    RB: {
      position: 'RB',
      leagueMedianPick: 55,
      sleeperMedianPick: 50,
      pickPremium: 5,
      top50RateDelta: -0.05,
      top100RateDelta: -0.02,
      sampleSize: 120,
    },
    WR: {
      position: 'WR',
      leagueMedianPick: 60,
      sleeperMedianPick: 60,
      pickPremium: 0,
      top50RateDelta: 0,
      top100RateDelta: 0,
      sampleSize: 130,
    },
    TE: {
      position: 'TE',
      leagueMedianPick: 76,
      sleeperMedianPick: 90,
      pickPremium: -14,
      top50RateDelta: 0.15,
      top100RateDelta: 0.08,
      sampleSize: 45,
    },
    K: {
      position: 'K',
      leagueMedianPick: 130,
      sleeperMedianPick: 145,
      pickPremium: -15,
      top50RateDelta: 0,
      top100RateDelta: 0,
      sampleSize: 20,
    },
    DEF: {
      position: 'DEF',
      leagueMedianPick: 120,
      sleeperMedianPick: 135,
      pickPremium: -15,
      top50RateDelta: 0,
      top100RateDelta: 0,
      sampleSize: 20,
    },
  },
  historicalPickNumbers,
};

describe('getNextUserPick', () => {
  it('finds the next pick in a snake draft', () => {
    expect(getNextUserPick({ draftType: 'snake' as const,
      currentPick: 8,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    })).toBe(13);
  });

  it('keeps round-one order in a linear draft', () => {
    expect(getNextUserPick({
      currentPick: 8,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
      draftType: 'linear',
    })).toBe(18);
  });

  it('returns null after the final user pick', () => {
    expect(getNextUserPick({ draftType: 'snake' as const,
      currentPick: 138,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    })).toBeNull();
  });

  it('skips occupied turns, including when every later turn is reserved', () => {
    const context = { draftType: 'snake' as const, currentPick: 2, myPickPosition: 2, totalTeams: 10, totalRounds: 3 };
    expect(getNextUserPick({ ...context, occupiedPickNumbers: new Set([19]) })).toBe(22);
    expect(getNextUserPick({ ...context, occupiedPickNumbers: new Set([19, 22]) })).toBeNull();
  });
});

describe('estimateLeagueSurvivalProbability', () => {
  it('recalculates probability and timing for the next unreserved selection', () => {
    const player = createPlayer();
    const context = { draftType: 'snake' as const, currentPick: 2, myPickPosition: 2, totalTeams: 10, totalRounds: 14 };
    const ordinary = estimateLeagueSurvivalProbability(player, model, context);
    const reserved = { ...context, occupiedPickNumbers: new Set([19]) };
    const later = estimateLeagueSurvivalProbability(player, model, reserved);
    expect(later.nextPickNumber).toBe(22);
    expect(later.nextPickLabel).toBe('3.02');
    expect(later.picksUntilNextPick).toBe(20);
    expect(later.nextPickSurvivalProbability).toBeLessThan(ordinary.nextPickSurvivalProbability);
    expect(estimateLeagueSurvivalProbability(player, null, reserved).nextPickNumber).toBe(22);
    for (const source of [model, null]) {
      const final = estimateLeagueSurvivalProbability(player, source, {
        ...reserved, totalRounds: 3, occupiedPickNumbers: new Set([19, 22]),
      });
      expect(final.nextPickNumber).toBeUndefined();
      expect(final.nextPickLabel).toBeUndefined();
      expect(final.picksUntilNextPick).toBeUndefined();
    }
  });

  it('lowers survival when the league takes the player position early', () => {
    const player = createPlayer({ position: 'QB', sleeperAdp: 40 });

    const result = estimateLeagueSurvivalProbability(player, model, { draftType: 'snake' as const,
      currentPick: 18,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    });
    const laterRoomResult = estimateLeagueSurvivalProbability(player, {
      ...model,
      historicalPickNumbers: {
        ...historicalPickNumbers,
        QB: historicalPickNumbers.QB?.map((pick) => pick + 30),
      },
    }, { draftType: 'snake' as const,
      currentPick: 18,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    });

    expect(result.survivalModelSource).toBe('league-history');
    expect(result.leagueAdjustedMarketRank).toBeLessThan(player.sleeperAdp);
    expect(result.nextPickSurvivalProbability)
      .toBeLessThan(laterRoomResult.nextPickSurvivalProbability);
    expect(result.nextPickNumber).toBe(28);
    expect(result.nextPickLabel).toBe('3.08');
    expect(result.leaguePositionTendency).toContain('QBs go');
  });

  it('keeps Primary League history dominant over current consensus and Sleeper timing', () => {
    const context = { draftType: 'snake' as const,
      currentPick: 18,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    };
    const basePlayer = createPlayer({
      marketAdp: 40,
      marketRank: 40,
      consensusAdp: 40,
      sleeperAdp: 40,
      sleeperSearchRank: 40,
    });
    const earlyHistory = {
      ...model,
      historicalPickNumbers: {
        ...historicalPickNumbers,
        QB: [10, 12, 14, 16, 18, 20, 22, 24],
      },
    };
    const lateHistory = {
      ...model,
      historicalPickNumbers: {
        ...historicalPickNumbers,
        QB: [40, 42, 44, 46, 48, 50, 52, 54],
      },
    };
    const early = estimateLeagueSurvivalProbability(basePlayer, earlyHistory, context);
    const late = estimateLeagueSurvivalProbability(basePlayer, lateHistory, context);
    const consensusMove = estimateLeagueSurvivalProbability({
      ...basePlayer,
      consensusAdp: 60,
      marketAdp: 60,
      marketRank: 60,
    }, earlyHistory, context);
    const sleeperMove = estimateLeagueSurvivalProbability({
      ...basePlayer,
      sleeperAdp: 80,
      sleeperSearchRank: 80,
    }, earlyHistory, context);

    const historyEffect = (late.leagueAdjustedMarketRank ?? 0) -
      (early.leagueAdjustedMarketRank ?? 0);
    const consensusEffect = (consensusMove.leagueAdjustedMarketRank ?? 0) -
      (early.leagueAdjustedMarketRank ?? 0);
    const sleeperEffect = (sleeperMove.leagueAdjustedMarketRank ?? 0) -
      (early.leagueAdjustedMarketRank ?? 0);

    expect(historyEffect).toBeGreaterThan(consensusEffect);
    expect(consensusEffect).toBeGreaterThan(sleeperEffect);
    expect(early.historicalExpectedPick).toBe(17);
    expect(early.consensusMarketPick).toBe(40);
    expect(early.sleeperTimingPick).toBe(40);
    expect(early.survivalModelSampleSize).toBe(8);
  });

  it('uses current consensus market cost to calibrate the historical estimate', () => {
    const context = { draftType: 'snake' as const,
      currentPick: 18,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    };
    const currentPlayer = createPlayer({
      consensusAdp: 30,
      marketAdp: 30,
      marketRank: 30,
      sleeperAdp: 40,
      sleeperSearchRank: 40,
    });
    const laterMarketPlayer = {
      ...currentPlayer,
      consensusAdp: 50,
      marketAdp: 50,
      marketRank: 50,
    };
    const current = estimateLeagueSurvivalProbability(currentPlayer, model, context);
    const laterMarket = estimateLeagueSurvivalProbability(
      laterMarketPlayer,
      model,
      context
    );

    expect(laterMarket.historicalExpectedPick).toBe(current.historicalExpectedPick);
    expect((laterMarket.leagueAdjustedMarketRank ?? 0) -
      (current.leagueAdjustedMarketRank ?? 0)).toBeCloseTo(5);
    expect(laterMarket.nextPickSurvivalProbability)
      .toBeGreaterThan(current.nextPickSurvivalProbability);
  });

  it('keeps Sleeper search rank as a smaller timing-only calibration', () => {
    const context = { draftType: 'snake' as const,
      currentPick: 18,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    };
    const earlySleeper = createPlayer({
      consensusAdp: 40,
      marketAdp: 40,
      marketRank: 40,
      sleeperAdp: 20,
      sleeperSearchRank: 20,
    });
    const lateSleeper = {
      ...earlySleeper,
      sleeperAdp: 80,
      sleeperSearchRank: 80,
    };
    const early = estimateLeagueSurvivalProbability(earlySleeper, model, context);
    const late = estimateLeagueSurvivalProbability(lateSleeper, model, context);

    expect(late.historicalExpectedPick).toBe(early.historicalExpectedPick);
    expect(late.consensusMarketPick).toBe(early.consensusMarketPick);
    expect((late.leagueAdjustedMarketRank ?? 0) -
      (early.leagueAdjustedMarketRank ?? 0)).toBeCloseTo(3);
    expect(late.ecrRank).toBe(early.ecrRank);
    expect(late.projectedPoints).toBe(early.projectedPoints);
  });

  it('reconditions the same next-pick horizon after each live pick', () => {
    const player = createPlayer();
    const atPick18 = estimateLeagueSurvivalProbability(player, model, { draftType: 'snake' as const,
      currentPick: 18,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    });
    const atPick19 = estimateLeagueSurvivalProbability(player, model, { draftType: 'snake' as const,
      currentPick: 19,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    });

    expect(atPick18.nextPickNumber).toBe(28);
    expect(atPick19.nextPickNumber).toBe(28);
    expect(atPick19.picksUntilNextPick).toBe(9);
    expect(atPick19.nextPickSurvivalProbability)
      .toBeGreaterThan(atPick18.nextPickSurvivalProbability);
  });

  it('falls back cleanly when no model is available', () => {
    const player = createPlayer({
      leagueAdjustedMarketRank: 30,
      leagueMarketDelta: -10,
      leaguePositionTendency: 'QBs go early here',
      survivalModelSource: 'league-history',
    });

    const result = estimateLeagueSurvivalProbability(player, null, { draftType: 'snake' as const,
      currentPick: 28,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    });

    expect(result.nextPickSurvivalProbability).toBeGreaterThan(0);
    expect(result.nextPickSurvivalProbability).toBeLessThan(1);
    expect(result.survivalModelSource).toBe('heuristic');
    expect(result.leagueAdjustedMarketRank).toBeUndefined();
    expect(result.leagueMarketDelta).toBeUndefined();
    expect(result.leaguePositionTendency).toBeUndefined();
  });

  it('uses market cost and the actual next-pick distance without league history', () => {
    const context = { draftType: 'snake' as const, currentPick: 12, myPickPosition: 12, totalTeams: 12, totalRounds: 15 };
    const player = createPlayer({ consensusAdp: 30, sleeperAdp: undefined });
    const near = estimateLeagueSurvivalProbability(player, null, context);
    const far = estimateLeagueSurvivalProbability(player, null, { ...context, myPickPosition: 1 });
    const cheaper = estimateLeagueSurvivalProbability({ ...player, consensusAdp: 80 }, null,
      { ...context, myPickPosition: 1 });

    expect(near.nextPickNumber).toBe(13);
    expect(far.nextPickNumber).toBe(24);
    expect(near.nextPickSurvivalProbability).toBeGreaterThan(far.nextPickSurvivalProbability);
    expect(cheaper.nextPickSurvivalProbability).toBeGreaterThan(far.nextPickSurvivalProbability);
    expect(far.survivalModelSource).toBe('heuristic');
    expect(far.historicalExpectedPick).toBeUndefined();
    expect(far.survivalModelSampleSize).toBeUndefined();
    // Reusing a previously adjusted player must not retain its old probability.
    expect(estimateLeagueSurvivalProbability({ ...player, nextPickSurvivalProbability: asProbability(0.01) }, null,
      context).nextPickSurvivalProbability).toBe(near.nextPickSurvivalProbability);
  });

  it('keeps the conditional ratio for players still available long after their market cost', () => {
    // 12-team snake: pick 100 is 9.04, and the first slot next picks at 120.
    const result = estimateLeagueSurvivalProbability(
      createPlayer({ consensusAdp: 5, marketAdp: 5, marketRank: 5, sleeperAdp: undefined }),
      null,
      { draftType: 'snake' as const, currentPick: 100, myPickPosition: 1, totalTeams: 12, totalRounds: 15 }
    );

    // P(next | now) is about e^(-20 / 7), not the clamped 0.03 floor.
    expect(result.nextPickNumber).toBe(120);
    expect(result.nextPickSurvivalProbability).toBe(0.06);
  });

  it('stops at the manager\'s final selection instead of extending the horizon', () => {
    const player = createPlayer();
    const result = estimateLeagueSurvivalProbability(player, model, { draftType: 'snake' as const,
      currentPick: 138,
      myPickPosition: 8,
      totalTeams: 10,
      totalRounds: 14,
    });

    expect(result.nextPickNumber).toBeUndefined();
    expect(result.nextPickLabel).toBeUndefined();
    expect(result.picksUntilNextPick).toBeUndefined();
    expect(result.survivalModelSource).toBe('heuristic');
  });

  describe('with too few past picks at the position to build a curve', () => {
    const context = { draftType: 'snake' as const, currentPick: 2, myPickPosition: 2, totalTeams: 10, totalRounds: 14 };
    // The market expects this QB at pick 40; this league takes QBs 15 picks early and more often in the top 50.
    const player = createPlayer();
    const expectedPick = (overrides: Partial<LeagueSurvivalModel>): number | undefined =>
      estimateLeagueSurvivalProbability(player, { ...model, ...overrides }, context).historicalExpectedPick;

    it('moves the market pick by the league premium and early-pick rate', () => {
      expect(expectedPick({ historicalPickNumbers: undefined })).toBe(22.6);
      expect(expectedPick({ historicalPickNumbers: { QB: [1, 2, 3, 4, 5, 6, 7] } })).toBe(22.6);
    });

    it('prefers the rate for the matching ADP range over the overall one', () => {
      const bucket = (minPick: number, maxPick: number, rateDelta: number) => {
        const rate = { leaguePickRate: rateDelta, sleeperPickRate: 0, rateDelta };
        return { label: 'range', minPick, maxPick, positions: { QB: rate, RB: rate, WR: rate, TE: rate, K: rate, DEF: rate } };
      };
      expect(expectedPick({ historicalPickNumbers: undefined, adpBuckets: [bucket(1, 30, 0.9), bucket(31, 50, 0.5)] })).toBe(20);
    });
  });

  it('uses market ADP when consensus ADP is missing, and does not treat missing Sleeper timing as an early pick', () => {
    const context = { draftType: 'snake' as const, currentPick: 2, myPickPosition: 2, totalTeams: 10, totalRounds: 14 };
    const estimate = (overrides: Partial<Player>): Player =>
      estimateLeagueSurvivalProbability(createPlayer({ marketAdp: 40, marketRank: 90, ...overrides }), model, context);

    expect(estimate({ consensusAdp: undefined }).consensusMarketPick).toBe(40);
    expect(estimate({ sleeperAdp: 0 }).leagueAdjustedMarketRank).toBe(estimate({ sleeperAdp: 40 }).leagueAdjustedMarketRank);
  });
});
