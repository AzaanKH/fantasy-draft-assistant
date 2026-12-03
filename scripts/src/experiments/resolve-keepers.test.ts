import { describe, expect, it } from 'vitest';
import { decodeKeeperFile } from '@fantasy-draft/shared/catalog';
import type { Player } from '@fantasy-draft/shared/league';
import { asProbability, asRank, asVor, clampName, MAX_PLAYER_NAME_LENGTH } from '@fantasy-draft/shared/units';
import { resolveKeepers } from './resolve-keepers.js';

function player(id: string, name: string): Player {
  return {
    id, name, position: 'WR', team: 'BAL', byeWeek: 7, ecrRank: asRank(38), positionalRank: asRank(6),
    sleeperAdp: 40, valueScore: 2, marketRank: 40, marketAdp: 40, marketAdpTrend: 0, isContractYear: false,
    offensiveEnvironmentScore: 7, projectedPoints: 250, valueOverReplacement: asVor(20), tier: 1,
    tierDropoffScore: 0.8, nextPickSurvivalProbability: asProbability(0.5), ceilingScore: 9, floorScore: 7,
    upsideScore: 8, uncertaintyScore: 4, injuryRiskScore: 1, predictionSource: 'model', newsStatus: 'healthy',
    stackPartnerTeam: 'BAL', highlightLevel: 'neutral',
  };
}

const keeperFile = (keeper: { playerId?: string; playerName: string }) => decodeKeeperFile({
  updatedAt: null, season: 2026, keepers: [{ ...keeper, position: 'WR', team: 2, round: 3 }],
});

describe('experiment keeper resolution', () => {
  // Two 80+ character names that clamp to the same text once decoded.
  const longA = `${'x'.repeat(79)} Alice`;
  const longB = `${'x'.repeat(79)} Bob`;
  const players = [player('a', clampName(longA, MAX_PLAYER_NAME_LENGTH)), player('b', clampName(longB, MAX_PLAYER_NAME_LENGTH))];

  it('resolves a keeper by its player ID even when its clamped name matches another player first', () => {
    expect(resolveKeepers(players, keeperFile({ playerId: 'b', playerName: longB }))[0]?.playerId).toBe('b');
  });

  it('refuses a clamped keeper name without an ID instead of picking whichever player comes first', () => {
    expect(() => resolveKeepers(players, keeperFile({ playerName: longB }))).toThrow('Missing keeper player');
  });

  it('refuses a name and position two players share, and resolves a unique one', () => {
    const twins = [player('c', 'Mike Williams'), player('d', 'Mike Williams'), player('e', 'Solo Name')];
    expect(() => resolveKeepers(twins, keeperFile({ playerName: 'Mike Williams' }))).toThrow('Missing keeper player');
    expect(resolveKeepers(twins, keeperFile({ playerName: 'Solo Name' }))[0]?.playerId).toBe('e');
  });
});
