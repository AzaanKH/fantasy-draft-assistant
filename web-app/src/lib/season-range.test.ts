import { describe, expect, it } from 'vitest';
import type { SeasonRange } from '@fantasy-draft/shared/draft';
import type { Position } from '@fantasy-draft/shared/league';
import {
  expertRankText,
  expertRanksById,
  isUsableSeasonRange,
  positionRangeScale,
  rangePercent,
  rangeScale,
  seasonRangeArtifactReady,
  seasonRangeLabel,
} from './season-range';

const range = (floor: number, projection: number, ceiling: number): SeasonRange => ({ floor, projection, ceiling });

describe('rangeScale', () => {
  it('runs from the lowest floor to the highest ceiling in whole steps', () => {
    expect(rangeScale([range(259, 284, 313), range(176, 205, 241)])).toEqual({ min: 170, max: 320 });
    expect(rangeScale([range(259, 284, 313)], 50)).toEqual({ min: 250, max: 350 });
  });

  it('spans real bounds from near 0 to the 479-point ceiling', () => {
    const scale = rangeScale([range(0.4, 12, 30), range(402, 441, 478.9)]);
    expect(scale).toEqual({ min: 0, max: 480 });
    expect(scale && rangePercent(scale, 478.9)).toBeCloseTo(99.8, 1);
  });

  it('never divides by zero and has nothing to scale without ranges', () => {
    expect(rangeScale([range(200, 200, 200)])).toEqual({ min: 200, max: 210 });
    expect(rangeScale([])).toBeNull();
  });
});

describe('rangePercent', () => {
  it('places a value on the scale and clamps it to the track', () => {
    const scale = { min: 200, max: 400 };
    expect(rangePercent(scale, 300)).toBe(50);
    expect(rangePercent(scale, 150)).toBe(0);
    expect(rangePercent(scale, 450)).toBe(100);
  });
});

describe('positionRangeScale', () => {
  const positions = new Map<string, { readonly position: Position }>([
    ['te-1', { position: 'TE' }], ['te-2', { position: 'TE' }], ['te-late', { position: 'TE' }], ['wr-1', { position: 'WR' }],
  ]);
  const ranges = new Map([
    ['te-1', range(259, 284, 313)], ['te-2', range(200, 230, 262)], ['te-late', range(60, 80, 101)], ['wr-1', range(300, 340, 390)],
  ]);

  it('scales to the position\'s top projections, never another position', () => {
    expect(positionRangeScale({ id: 'te-1', position: 'TE' }, ranges, positions, 2)).toEqual({ min: 200, max: 320 });
  });

  it('always includes the subject, even below the top projections', () => {
    expect(positionRangeScale({ id: 'te-late', position: 'TE' }, ranges, positions, 2)).toEqual({ min: 60, max: 320 });
  });

  it('has no scale when the position has no ranges', () => {
    expect(positionRangeScale({ id: 'qb', position: 'QB' }, ranges, positions)).toBeNull();
  });
});

describe('isUsableSeasonRange', () => {
  it('draws a skill player\'s real range', () => {
    expect(isUsableSeasonRange('TE', range(259, 284, 313))).toBe(true);
  });

  it.each([
    ['a kicker\'s baseline', 'K', range(120, 140, 160)],
    ['a defense\'s 0/0/24.1 baseline', 'DEF', range(0, 0, 24.1)],
    ['a floor clamped at 0', 'RB', range(0, 12, 40)],
    ['equal ends', 'WR', range(150, 150, 150)],
    ['a projection outside its range', 'WR', range(150, 140, 190)],
  ] as const)('hides %s', (_label, position, bounds) => {
    expect(isUsableSeasonRange(position, bounds)).toBe(false);
  });
});

describe('seasonRangeArtifactReady', () => {
  const rankingsAt = '2026-12-12T18:49:32.969Z';
  const live = { season: 2026, dependencies: [rankingsAt, undefined], now: Date.parse('2026-12-14T00:00:00Z'), enforceMaxAge: true };

  it('accepts a current-season artifact built after its sources, within a week', () => {
    expect(seasonRangeArtifactReady({ season: 2026, generatedAt: '2026-12-13T00:00:00Z' }, live)).toBe(true);
  });

  it.each([
    ['another season', { season: 2025, generatedAt: '2026-12-13T00:00:00Z' }],
    ['no recorded season', { generatedAt: '2026-12-13T00:00:00Z' }],
    ['no build time', { season: 2026, generatedAt: null }],
    ['a build older than the rankings', { season: 2026, generatedAt: '2026-11-27T05:52:23.769Z' }],
  ])('rejects %s', (_label, artifact) => {
    expect(seasonRangeArtifactReady(artifact, live)).toBe(false);
  });

  it('rejects a live artifact past a week, but keeps the fixed demo snapshot', () => {
    const artifact = { season: 2026, generatedAt: '2026-12-13T00:00:00Z' };
    const later = Date.parse('2026-12-21T00:00:00Z');
    expect(seasonRangeArtifactReady(artifact, { ...live, now: later })).toBe(false);
    expect(seasonRangeArtifactReady(artifact, { ...live, now: later, enforceMaxAge: false })).toBe(true);
  });
});

describe('expertRanksById', () => {
  it('joins each player to the ranking row with the same consensus rank', () => {
    const ranks = expertRanksById(
      [{ id: 'te-1', ecrRank: 16 as never }, { id: 'unranked', ecrRank: 999 as never }],
      [{ rank: 16, bestRank: 11, worstRank: 57, avgRank: 16.4 }]
    );
    expect([...ranks]).toEqual([['te-1', { best: 11, worst: 57, average: 16.4 }]]);
  });
});

describe('expertRankText', () => {
  it('shows the average, and the best-to-worst span when the ends differ', () => {
    expect(expertRankText({ best: 11, worst: 57, average: 16.4 })).toEqual({ average: '#16', span: '#11–#57' });
  });

  it('drops the span when best equals worst: that is missing spread data, not agreement', () => {
    expect(expertRankText({ best: 31, worst: 31, average: 31 })).toEqual({ average: '#31', span: null });
  });

  it('has nothing to say without ranks', () => {
    expect(expertRankText(undefined)).toBeNull();
    expect(expertRankText({ best: 0, worst: 0, average: 0 })).toBeNull();
  });
});

it('names the range for screen readers', () => {
  expect(seasonRangeLabel(range(259.4, 284.2, 313.1))).toBe('Range 259 to 313, projection 284');
});
