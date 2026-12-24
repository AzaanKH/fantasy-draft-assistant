import { describe, expect, it } from 'vitest';
import { sortPoolEntries, type PoolEntry } from './assistant-pool';

const entry = (playerId: string, tier: number | undefined): PoolEntry => ({
  playerId,
  playerName: playerId,
  position: 'WR',
  team: 'DET',
  player: undefined,
  recommendation: { playerId, playerName: playerId, position: 'WR', reason: 'Test', score: 0, diagnostics: tier === undefined ? undefined : { tier } } as PoolEntry['recommendation'],
  modelRank: undefined,
});

describe('sortPoolEntries', () => {
  const ranked = [entry('tier-three', 3), entry('no-tier', undefined), entry('tier-one-first', 1), entry('tier-one-second', 1)];

  it('keeps the model order by default', () => {
    expect(sortPoolEntries(ranked, 'recommendation')).toEqual(ranked);
  });

  it('puts lower tiers first, keeps the model order inside a tier, and lists players without a tier last', () => {
    expect(sortPoolEntries(ranked, 'tier').map(({ playerId }) => playerId))
      .toEqual(['tier-one-first', 'tier-one-second', 'tier-three', 'no-tier']);
  });
});
