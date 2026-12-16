import { asProbability } from '@fantasy-draft/shared/units';
import type { Player } from '@fantasy-draft/shared/league';
import { describe, expect, it } from 'vitest';
import type { NextPickAvailability } from '@/lib/next-pick-availability';
import { likelyGoneDivider, poolTierBands } from './assistant-pool';

const at = (probability: number): NextPickAvailability => ({ kind: 'estimate', probability: asProbability(probability), pickLabel: '3.05' });
const unestimated: NextPickAvailability = { kind: 'unestimated' };

describe('likelyGoneDivider', () => {
  it('splits only where every row above is likely gone and every row below is not', () => {
    expect(likelyGoneDivider([at(0.1), at(0.3), at(0.64), at(0.4)])).toBe(2);
  });

  it('draws no line when a likely-gone row sits below a likely-there one', () => {
    expect(likelyGoneDivider([at(0.1), at(0.6), at(0.2)])).toBeNull();
    expect(likelyGoneDivider([at(0.6), at(0.1)])).toBeNull();
  });

  it('draws no line when nothing, or everything, is likely gone', () => {
    expect(likelyGoneDivider([at(0.5), at(0.9)])).toBeNull();
    expect(likelyGoneDivider([at(0.1), at(0.2)])).toBeNull();
    expect(likelyGoneDivider([])).toBeNull();
  });

  it('uses the verdict threshold: 35% is not likely gone, and an unestimated row below cannot be vouched for', () => {
    expect(likelyGoneDivider([at(0.34), at(0.35)])).toBe(1);
    expect(likelyGoneDivider([at(0.1), at(0.7), unestimated])).toBeNull();
    expect(likelyGoneDivider([at(0.1), { kind: 'no-next-pick' }])).toBeNull();
  });
});

describe('poolTierBands', () => {
  const player = (id: string, tier: number, projectedPoints: number): Pick<Player, 'id' | 'position' | 'tier' | 'projectedPoints'> =>
    ({ id, position: 'WR', tier, projectedPoints });
  const available = [player('a', 3, 210), player('b', 3, 200), player('c', 4, 181), player('d', 4, 175), player('e', 6, 150)];
  const entry = (id: string): { playerId: string; recommendation: undefined; player: Pick<Player, 'tier'> | undefined } =>
    ({ playerId: id, recommendation: undefined, player: available.find((item) => item.id === id) });

  it('starts a band at each tier change, counting the whole tier and the drop to the next tier left', () => {
    const bands = poolTierBands(['a', 'c', 'd', 'e'].map(entry), available, 'WR');
    expect([...bands]).toEqual([
      ['a', { tier: 3, left: 2, drop: 19 }],
      ['c', { tier: 4, left: 2, drop: 25 }],
      ['e', { tier: 6, left: 1, drop: null }],
    ]);
  });

  it('repeats a band when a tier comes back out of order, and skips rows without a tier', () => {
    const bands = poolTierBands([entry('c'), entry('a'), { playerId: 'x', recommendation: undefined, player: undefined }, entry('d')], available, 'WR');
    expect([...bands.keys()]).toEqual(['c', 'a', 'd']);
  });

  it('ignores other positions when counting and measuring', () => {
    expect(poolTierBands([entry('e')], [...available, { id: 'te', position: 'TE', tier: 7, projectedPoints: 100 }], 'WR').get('e'))
      .toEqual({ tier: 6, left: 1, drop: null });
  });
});
