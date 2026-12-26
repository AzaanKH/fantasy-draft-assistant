import { describe, expect, it, vi } from 'vitest';
import type { ECRPlayer } from '../../catalog/decoders.js';
import type { FantasyProsProjection } from '../../fantasypros.js';
import type { NFLTeam, Player } from '../../player.js';
import type { TeamEnvironment } from '../../team-environment.js';
import { clampName, MAX_PLAYER_NAME_LENGTH } from '../../limits.js';
import { DEFAULT_SCORING_RULES } from '../../league/scoring.js';
import {
  filterDrafted,
  mergePlayerData,
  seasonRangesById,
  type SleeperADPPlayer,
} from './player-value.js';

const teamEnvironment = {
  DET: {
    team: 'DET',
    name: 'Detroit Lions',
    offenseScore: 8,
    passVolume: 'high',
    rushVolume: 'medium',
    pointsRank: 2,
    passAttemptsRank: 10,
    rushAttemptsRank: 12,
    coachingStability: true,
  },
  SEA: {
    team: 'SEA',
    name: 'Seattle Seahawks',
    offenseScore: 6,
    passVolume: 'medium',
    rushVolume: 'medium',
    pointsRank: 16,
    passAttemptsRank: 15,
    rushAttemptsRank: 15,
    coachingStability: true,
  },
} as unknown as Record<NFLTeam, TeamEnvironment>;

function createEcrPlayer(overrides: Partial<ECRPlayer> = {}): ECRPlayer {
  return {
    rank: 1,
    name: 'Test Player',
    position: 'WR',
    team: 'DET',
    byeWeek: 5,
    positionalRank: 1,
    bestRank: 1,
    worstRank: 3,
    avgRank: 2,
    ...overrides,
  };
}

function createSleeperPlayer(overrides: Partial<SleeperADPPlayer> = {}): SleeperADPPlayer {
  return {
    playerId: '123',
    name: 'Test Player',
    position: 'WR',
    team: 'DET',
    sleeperAdp: 10,
    age: 25,
    yearsExp: 4,
    status: 'Active',
    ...overrides,
  };
}

describe('mergePlayerData', () => {
  it('carries the Primary League scoring delta into the live player record', () => {
    const projection: FantasyProsProjection = {
      name: 'Test Player',
      position: 'TE',
      team: 'DET',
      projectedPoints: 200,
      baseProjectedPoints: 200,
      projectedRushAttempts: 10,
      projectedReceptions: 80,
    };
    const players = mergePlayerData(
      [createEcrPlayer({ position: 'TE' })],
      [projection],
      [],
      [createSleeperPlayer({ position: 'TE' })],
      teamEnvironment
    );

    expect(players[0]?.projectedPoints).toBe(242);
    expect(players[0]?.leagueScoringAdjustment).toBe(42);
  });

  it('treats inactive sleeper statuses as out instead of healthy', () => {
    const players = mergePlayerData(
      [createEcrPlayer()],
      [],
      [],
      [createSleeperPlayer({ status: 'Inactive' })],
      teamEnvironment
    );

    expect(players[0]?.newsStatus).toBe('out');
  });

  it.each([
    ['PUP', 8],
    ['NFI', 8],
    ['Questionable', 6.5],
    ['Active', 2],
  ])('rates a Sleeper status of %s as injury risk %d', (status, risk) => {
    const [player] = mergePlayerData([createEcrPlayer()], [], [], [createSleeperPlayer({ status })], teamEnvironment);
    expect(player?.injuryRiskScore).toBe(risk);
  });

  it.each([
    ['Out', 'out', 9], ['IR', 'out', 9], ['PUP', 'out', 9],
    ['Questionable', 'questionable', 6.5], ['Doubtful', 'questionable', 6.5],
    ['NA', 'healthy', 2], [null, 'healthy', 2],
  ] as const)('reads a Sleeper injury designation of %s on an active roster as %s', (injuryStatus, newsStatus, risk) => {
    const [player] = mergePlayerData([createEcrPlayer()], [], [], [createSleeperPlayer({ status: 'Active', injuryStatus })], teamEnvironment);
    expect(player).toMatchObject({ newsStatus, injuryRiskScore: risk });
  });

  it.each([' Jr.', ' Jr', ' Sr.', ' II', ' III'])('matches a name whose%s suffix only one source has', (suffix) => {
    const [player] = mergePlayerData([createEcrPlayer({ name: `Test Player${suffix}` })], [], [], [createSleeperPlayer()], teamEnvironment);
    expect(player?.id).toBe('123');
  });

  it('never guesses between two players who share a name and position', () => {
    const namesakes = ['1', '2'].map((playerId) => createSleeperPlayer({ playerId, team: 'SEA' }));
    const [player] = mergePlayerData([createEcrPlayer()], [], [], namesakes, teamEnvironment);
    expect(player?.id).toBe('ecr-1');
  });

  it('joins a model prediction by player ID ahead of a matching name', () => {
    const prediction = { position: 'WR' as const, team: 'DET' as const, source: 'model' as const };
    const [player] = mergePlayerData([createEcrPlayer()], [], [], [createSleeperPlayer()], teamEnvironment, {
      modelPredictions: [
        { ...prediction, playerId: '999', name: 'Test Player', projectedPoints: 100 },
        { ...prediction, playerId: '123', name: 'T. Player', projectedPoints: 241.5 },
      ],
    });
    expect(player?.projectedPoints).toBe(241.5);
  });

  it('lets explicit out news override active sleeper status for injury risk', () => {
    const players = mergePlayerData(
      [createEcrPlayer()],
      [],
      [{
        name: 'Test Player',
        position: 'WR',
        team: 'DET',
        status: 'out',
        headline: 'Ruled out',
        updatedAt: '2026-05-29T00:00:00.000Z',
      }],
      [createSleeperPlayer({ status: 'Active' })],
      teamEnvironment
    );

    expect(players[0]?.newsStatus).toBe('out');
    expect(players[0]?.injuryRiskScore).toBe(9);
  });

  it('keeps the published FantasyPros tier separate from the local tier source', () => {
    const players = mergePlayerData(
      [createEcrPlayer({ fantasyProsTier: 3 })],
      [],
      [],
      [createSleeperPlayer()],
      teamEnvironment
    );

    expect(players[0]?.fantasyProsTier).toBe(3);
    expect(players[0]?.tierSource).toBe('ecr-fallback');
    expect(players[0]?.tier).toBe(1);
  });

  it('falls back to name-plus-position matching when offseason team data drifts', () => {
    const players = mergePlayerData(
      [createEcrPlayer({ name: 'Kenneth Walker III', position: 'RB', team: 'KC' })],
      [],
      [],
      [createSleeperPlayer({
        name: 'Kenneth Walker',
        position: 'RB',
        team: 'SEA',
        playerId: '8151',
        sleeperAdp: 42,
      })],
      teamEnvironment
    );

    expect(players[0]?.id).toBe('8151');
    expect(players[0]?.team).toBe('SEA');
    expect(players[0]?.sleeperAdp).toBe(42);
  });

  it('uses the Sleeper-resolved team for enrichment lookups', () => {
    const players = mergePlayerData(
      [createEcrPlayer({ name: 'Kenneth Walker III', position: 'RB', team: 'KC' })],
      [],
      [{
        name: 'Kenneth Walker',
        position: 'RB',
        team: 'SEA',
        status: 'out',
        headline: 'Ruled out',
        updatedAt: '2026-05-29T00:00:00.000Z',
      }],
      [createSleeperPlayer({
        name: 'Kenneth Walker',
        position: 'RB',
        team: 'SEA',
        playerId: '8151',
        sleeperAdp: 42,
        status: 'Active',
      })],
      teamEnvironment,
      {
        contractPlayers: [{
          name: 'Kenneth Walker',
          position: 'RB',
          team: 'SEA',
          contractEndYear: 2026,
          isContractYear: true,
        }],
        modelPredictions: [{
          name: 'Kenneth Walker',
          position: 'RB',
          team: 'SEA',
          projectedPoints: 180,
          source: 'model',
        }],
      }
    );

    expect(players[0]?.team).toBe('SEA');
    expect(players[0]?.isContractYear).toBe(true);
    expect(players[0]?.newsStatus).toBe('out');
    expect(players[0]?.projectedPoints).toBe(180);
    expect(players[0]?.predictionSource).toBe('model');
  });

  it('uses model prediction overrides before heuristic projections', () => {
    const players = mergePlayerData(
      [createEcrPlayer()],
      [],
      [],
      [createSleeperPlayer({ playerId: '123' })],
      teamEnvironment,
      {
        modelPredictions: [{
          playerId: '123',
          name: 'Test Player',
          position: 'WR',
          team: 'DET',
          projectedPoints: 241.5,
          valueOverReplacement: 44.2,
          ceilingScore: 9.1,
          floorScore: 6.4,
          uncertaintyScore: 4.8,
          injuryRiskScore: 2.5,
          source: 'model',
          modelVersion: 'test',
        }],
      }
    );

    expect(players[0]?.projectedPoints).toBe(241.5);
    expect(players[0]?.valueOverReplacement).toBe(44.2);
    expect(players[0]?.ceilingScore).toBe(9.1);
    expect(players[0]?.floorScore).toBe(6.4);
    expect(players[0]?.uncertaintyScore).toBe(4.8);
    expect(players[0]?.injuryRiskScore).toBe(2.5);
    expect(players[0]?.predictionSource).toBe('model');
  });

  it('uses model risk as information without enabling model point projections', () => {
    const players = mergePlayerData(
      [createEcrPlayer()],
      [],
      [],
      [createSleeperPlayer({ playerId: '123', status: 'Active' })],
      teamEnvironment,
      {
        informationalRiskPredictions: [{
          playerId: '123',
          name: 'Test Player',
          position: 'WR',
          team: 'DET',
          projectedPoints: 999,
          uncertaintyScore: 6,
          injuryRiskScore: 7,
          source: 'model',
        }],
      }
    );

    expect(players[0]?.projectedPoints).not.toBe(999);
    expect(players[0]?.predictionSource).toBe('heuristic');
    expect(players[0]?.uncertaintyScore).toBe(6);
    expect(players[0]?.injuryRiskScore).toBe(7);
  });

  it('raises uncertainty for rookies without treating them as injured', () => {
    const veteran = mergePlayerData(
      [createEcrPlayer()],
      [],
      [],
      [createSleeperPlayer({ yearsExp: 4, status: 'Active' })],
      teamEnvironment
    )[0];

    const rookie = mergePlayerData(
      [createEcrPlayer()],
      [],
      [],
      [createSleeperPlayer({ yearsExp: 0, status: 'Active' })],
      teamEnvironment
    )[0];

    expect(rookie?.uncertaintyScore).toBeGreaterThan(veteran?.uncertaintyScore ?? 0);
    expect(rookie?.injuryRiskScore).toBe(2);
  });

  it('keeps missing Sleeper status at neutral availability risk', () => {
    const players = mergePlayerData(
      [createEcrPlayer()],
      [],
      [],
      [],
      teamEnvironment
    );

    expect(players[0]?.injuryRiskScore).toBe(2);
  });

  it('reports each unmatched ECR player cohort once', () => {
    const warn = vi.fn();
    const unmatchedPlayer = createEcrPlayer({ name: 'Unmatched Player' });

    try {
      mergePlayerData([unmatchedPlayer], [], [], [], teamEnvironment, { onWarning: warn });
      mergePlayerData([unmatchedPlayer], [], [], [], teamEnvironment, { onWarning: warn });
      mergePlayerData(
        [createEcrPlayer({ name: 'Unmatched Player', team: 'SEA' })],
        [],
        [],
        [],
        teamEnvironment,
        { onWarning: warn }
      );

      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('does not consume a cohort warning before a listener is supplied', () => {
    const player = createEcrPlayer({ name: 'Deferred Warning Player' });
    const warn = vi.fn();

    mergePlayerData([player], [], [], [], teamEnvironment);
    mergePlayerData([player], [], [], [], teamEnvironment, { onWarning: warn });
    mergePlayerData([player], [], [], [], teamEnvironment, { onWarning: warn });

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[mergePlayerData] 1 ECR players not found in Sleeper data'
    );
  });

  it('treats the Sleeper unranked sentinel as neutral market data', () => {
    const players = mergePlayerData(
      [createEcrPlayer({ rank: 318, name: 'Greg Dulcich', position: 'TE' })],
      [],
      [],
      [createSleeperPlayer({
        name: 'Greg Dulcich',
        position: 'TE',
        sleeperAdp: 9_999_999,
      })],
      teamEnvironment
    );

    expect(players[0]?.sleeperAdp).toBe(318);
    expect(players[0]?.marketRank).toBe(318);
    expect(players[0]?.valueScore).toBe(0);
  });

  it('treats Sleeper placeholder rank 999 as neutral market data', () => {
    const players = mergePlayerData(
      [createEcrPlayer({ rank: 186, name: 'Brandon Aubrey', position: 'K' })],
      [],
      [],
      [createSleeperPlayer({
        name: 'Brandon Aubrey',
        position: 'K',
        sleeperAdp: 999,
      })],
      teamEnvironment
    );

    expect(players[0]?.sleeperAdp).toBe(186);
    expect(players[0]?.marketRank).toBe(186);
    expect(players[0]?.valueScore).toBe(0);
  });

  it('uses Fantasy Football Calculator ADP ahead of static ADP fallbacks', () => {
    const players = mergePlayerData(
      [createEcrPlayer({ rank: 20 })],
      [],
      [],
      [createSleeperPlayer({ sleeperAdp: 30 })],
      teamEnvironment,
      {
        fantasyProsAdp: [{
          rank: 25,
          name: 'Test Player',
          position: 'WR',
          team: 'DET',
          positionalRank: 10,
          bestRank: 20,
          worstRank: 30,
          averageRank: 25,
        }],
        leagueContext: {
          marketAdp: [{
            externalId: 'ffc-1',
            name: 'Test Player',
            position: 'WR',
            team: 'DET',
            adp: 42.5,
          }],
        },
      }
    );

    expect(players[0]?.marketAdp).toBe(42.5);
    expect(players[0]?.marketRank).toBe(42.5);
    expect(players[0]?.valueScore).toBe(22.5);
  });
});

describe('seasonRangesById', () => {
  const prediction = { playerId: '123', name: 'Test Player', position: 'WR' as const, team: 'DET' as const, projectedPoints: 270, customScoringAdjustment: 0, source: 'model' as const };
  const projection = (position: 'WR' | 'RB'): FantasyProsProjection => ({ name: 'Test Player', position, team: 'DET', projectedPoints: 284, projectedRushAttempts: position === 'RB' ? 320 : 0 });
  const [player] = mergePlayerData([createEcrPlayer({ fantasyProsId: 'fp-1' })], [projection('WR')], [], [createSleeperPlayer()], teamEnvironment,
    { identities: [{ canonicalId: 'canon-1', fantasyProsId: 'fp-1', sleeperId: '123', name: 'Test Player', position: 'WR', team: 'DET', aliases: [] }] });

  it('joins the model range through the identity\'s Sleeper ID, with the league-scored projection as the median', () => {
    expect(player?.id).toBe('canon-1');
    const ranges = seasonRangesById(player ? [player] : [],
      [{ ...prediction, customProjectedPoints: 284, floorProjectedPoints: 259, ceilingProjectedPoints: 313 }],
      [{ canonicalId: 'canon-1', sleeperId: '123', name: 'Test Player', position: 'WR', team: 'DET', aliases: [] }]);
    expect(ranges.get('canon-1')).toEqual({ floor: 259, projection: 284, ceiling: 313 });
  });

  it('falls back to name and team, and skips a prediction without both ends', () => {
    const players = player ? [player] : [];
    const byName = seasonRangesById(players, [{ ...prediction, playerId: 'other', floorProjectedPoints: 200, ceilingProjectedPoints: 300 }]);
    expect(byName.get('canon-1')).toEqual({ floor: 200, projection: 270, ceiling: 300 });
    expect(seasonRangesById(players, [{ ...prediction, floorProjectedPoints: 200 }]).size).toBe(0);
  });

  it.each([
    ['full PPR, no rush bonus', 0, 284],
    ['the Primary League, +0.2 per rush', 0.2, 348],
    ['a league with +0.5 per rush', 0.5, 444],
  ])('re-scores the artifact for %s, so the range sits on the player\'s own projection', (_label, attemptBonus, median) => {
    const scoringRules = { ...DEFAULT_SCORING_RULES, rushing: { ...DEFAULT_SCORING_RULES.rushing, attemptBonus } };
    const [back] = mergePlayerData([createEcrPlayer({ position: 'RB' })], [projection('RB')], [], [createSleeperPlayer({ position: 'RB' })],
      teamEnvironment, { leagueContext: { scoringRules } });
    if (!back) throw new Error('No player');
    // The artifact is scored at +0.2 per rush: 320 attempts put 64 points in every number.
    const range = seasonRangesById([back], [{ ...prediction, position: 'RB', projectedPoints: 348, customScoringAdjustment: 64,
      floorProjectedPoints: 319, ceilingProjectedPoints: 381 }]).get(back.id);
    expect(back.projectedPoints).toBeCloseTo(median);
    expect(range?.projection).toBeCloseTo(median);
    expect(range?.floor).toBeCloseTo(median - 29);
    expect(range?.ceiling).toBeCloseTo(median + 33);
  });

  it('leaves out a range it cannot re-score', () => {
    const { customScoringAdjustment: _scored, ...unscored } = { ...prediction, floorProjectedPoints: 200, ceilingProjectedPoints: 300 };
    expect(seasonRangesById(player ? [player] : [], [unscored]).size).toBe(0);
    const [unprojected] = mergePlayerData([createEcrPlayer()], [], [], [createSleeperPlayer()], teamEnvironment);
    expect(seasonRangesById(unprojected ? [unprojected] : [], [{ ...unscored, customScoringAdjustment: 0 }]).size).toBe(0);
  });
});

describe('filterDrafted', () => {
  it('excludes a drafted player by name and position when provider IDs differ', () => {
    const matthewStafford = {
      id: '421',
      name: 'Matthew Stafford',
      position: 'QB',
    } as Player;

    expect(filterDrafted(
      [matthewStafford],
      new Set(['12483']),
      [{ playerName: 'Matthew Stafford', position: 'QB' }]
    )).toEqual([]);
  });
});

describe('clamped name joins', () => {
  const alice = clampName(`${'x'.repeat(79)} Alice`, MAX_PLAYER_NAME_LENGTH);
  const bob = clampName(`${'x'.repeat(79)} Bob`, MAX_PLAYER_NAME_LENGTH);

  it('never joins a clamped ECR name to a Sleeper player by name', () => {
    const players = mergePlayerData(
      [createEcrPlayer({ name: alice })],
      [],
      [],
      [createSleeperPlayer({ playerId: 'b', name: bob })],
      teamEnvironment
    );
    expect(players[0]?.id).not.toBe('b');
  });

  it('marks only the drafted ID unavailable when clamped names collide', () => {
    const players = [{ id: 'a', name: alice, position: 'WR' }, { id: 'b', name: bob, position: 'WR' }] as Player[];
    expect(filterDrafted(players, new Set(['a']), [{ playerName: alice, position: 'WR' }]).map((player) => player.id))
      .toEqual(['b']);
  });
});
