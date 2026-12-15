import { asProbability, asRank, asVor } from '@fantasy-draft/shared/units';
import type { PositionNeed, Recommendation, RecommendationDecisionFactors } from '@fantasy-draft/shared/draft';
import { DEFAULT_ROSTER_REQUIREMENTS, type Position } from '@fantasy-draft/shared/league';
import { describe, expect, it } from 'vitest';
import type { NextPickAvailability } from '@/lib/next-pick-availability';
import { getDisagreeingLens, getHeroReason, getHeroStats, getSkipRow, getSkipRowLabel, shortPlayerName } from './decision-hero';
import { previewCandidate, startsInLineup, visiblePlayerNames, type RosterPlayer } from './roster-needs';

function rec(playerId: string, position: Position = 'WR', diagnostics: Partial<NonNullable<Recommendation['diagnostics']>> = {}): Recommendation {
  return {
    playerId,
    playerName: `First ${playerId}`,
    position,
    reason: 'ECR champion',
    score: 1,
    diagnostics: { expertRank: asRank(1), marketRank: 1, marketDelta: 0, projectedPoints: 200, valueOverReplacement: asVor(60), tier: 2, ...diagnostics },
  };
}

function decisionFactors(): RecommendationDecisionFactors {
  return {
    playerQuality: { ecrRank: asRank(8), score: -8 },
    leagueValue: {
      score: 2,
      minScore: 0,
      maxScore: 6,
      projectedPoints: 240,
      replacementPoints: 200,
      valueOverReplacement: asVor(40),
      materiallyChangedOrdering: false,
    },
    rosterFit: {
      score: 6,
      minScore: 0,
      maxScore: 8,
      fixedStartersOpen: 2,
      flexSlotsOpen: 1,
      benchSlotsOpen: 5,
      selectionsRemaining: 8,
      legalCompletionPossible: true,
      materiallyChangedOrdering: false,
    },
    depthValue: {
      score: 0,
      minScore: 0,
      maxScore: 4,
      positionCount: 0,
      startersAtPosition: 0,
      reserveCount: 0,
      targetReserveCount: 2,
      reserveDeficit: 2,
      contingencyPoints: 0,
      materiallyChangedOrdering: false,
    },
    tierSupply: {
      score: 3,
      minScore: 0,
      maxScore: 4,
      currentTier: 2,
      remainingInTier: 1,
      nextTier: 3,
      nextTierProjectedPoints: 220,
      dropoffPoints: 20,
      meaningfulCliff: true,
      costOfWaiting: 3,
      materiallyChangedOrdering: false,
    },
    draftTiming: {
      score: 4,
      minScore: 0,
      maxScore: 4,
      nextPickNumber: 25,
      nextPickLabel: '3.05',
      picksUntilNextPick: 10,
      returnProbability: asProbability(0.18),
      candidateValue: 40,
      costOfWaiting: 16.5,
      materiallyChangedOrdering: false,
    },
    conservativeBoundary: {
      ecrRankLimit: asRank(9),
      samePositionTier: false,
      withinBoundary: true,
      feasibilityException: false,
    },
  };
}

const estimate = (probability: number, pickLabel = '6.06'): NextPickAvailability => ({ kind: 'estimate', probability: asProbability(probability), pickLabel });

describe('getDisagreeingLens', () => {
  const a = rec('a');
  const b = rec('b');
  const c = rec('c');

  it('offers the first lens in toggle order whose top pick differs', () => {
    expect(getDisagreeingLens({ rankedFit: a, bestPick: b, bestPlayer: c }, 'ranked-fit')).toEqual({ lens: 'best-pick', recommendation: b });
    expect(getDisagreeingLens({ rankedFit: a, bestPick: a, bestPlayer: c }, 'ranked-fit')).toEqual({ lens: 'best-player', recommendation: c });
    expect(getDisagreeingLens({ rankedFit: a, bestPick: b, bestPlayer: b }, 'best-player')).toEqual({ lens: 'ranked-fit', recommendation: a });
  });

  it('is null when every lens agrees, so the hero offers Compare', () => {
    expect(getDisagreeingLens({ rankedFit: a, bestPick: a, bestPlayer: a }, 'best-pick')).toBeNull();
  });
});

describe('shortPlayerName', () => {
  it('uses the last name, skipping suffixes, and keeps a defense whole', () => {
    expect(shortPlayerName('Malik Hart')).toBe('Hart');
    expect(shortPlayerName('Marvin Harrison Jr.')).toBe('Harrison');
    expect(shortPlayerName('Kenneth Walker III')).toBe('Walker');
    expect(shortPlayerName('Houston Texans', 'DEF')).toBe('Houston Texans');
  });

  it('keeps surname particles and falls back to the full name when the surname is on screen twice', () => {
    expect(shortPlayerName('Amon-Ra St. Brown')).toBe('St. Brown');
    expect(shortPlayerName('Amon-Ra St. Brown', 'WR', ['A.J. Brown'])).toBe('St. Brown');
    expect(shortPlayerName('Amon-Ra St. Brown', 'WR', ['Equanimeous St. Brown'])).toBe('Amon-Ra St. Brown');
    expect(shortPlayerName('Brian Moore', 'QB', ['DeVonta Moore', 'Tank Moore'])).toBe('Brian Moore');
  });

  it('checks every name Roster needs shows, not just the four cards', () => {
    const board = ['Kyren Williams', 'B', 'C', 'D', 'Javonte Williams', 'F'].map((playerName) => ({ playerName }));
    // The fifth candidate shares the leader's surname: the call keeps the full name.
    expect(shortPlayerName('Kyren Williams', 'RB', visiblePlayerNames(board, 4))).toBe('Kyren Williams');
    // So does a player Roster needs previews from outside the candidates.
    const leaders = ['Kyren Williams', 'B', 'C', 'D', 'E'].map((playerName) => ({ playerName }));
    expect(shortPlayerName('Kyren Williams', 'RB', visiblePlayerNames(leaders, 4))).toBe('Williams');
    expect(shortPlayerName('Kyren Williams', 'RB', visiblePlayerNames(leaders, 4, 'Jameson Williams'))).toBe('Kyren Williams');
  });
});

describe('getHeroStats', () => {
  it('states the chance he is available at the next pick, value over a fill-in and tier supply from the model', () => {
    const stats = getHeroStats(rec('a', 'WR', { tierRemaining: 2 }), estimate(0.18));
    expect(stats.map((stat) => [stat.value, stat.label])).toEqual([['18%', 'available at 6.06'], ['+60', 'over fill-in'], ['Tier 2', '2 WRs left']]);
    expect(stats[0]?.urgent).toBe(true);
    // Never the inverse "gone by" framing; urgent only once he is more likely gone than not.
    const likely = getHeroStats(rec('a', 'WR'), estimate(0.72))[0];
    expect([likely?.value, likely?.label, likely?.urgent]).toEqual(['72%', 'available at 6.06', false]);
    expect(likely?.title).toMatch(/still there at 6\.06/);
  });

  it('leaves out the availability figure without a survival estimate', () => {
    const stats = getHeroStats(rec('a', 'RB', { tierRemaining: 1 }), { kind: 'unestimated' });
    expect(stats.map((stat) => stat.key)).toEqual(['value', 'tier']);
    expect(stats[1]?.label).toBe('1 RB left');
  });
});

describe('getSkipRow', () => {
  const hero = rec('hero', 'WR');
  const rbs = [rec('rb1', 'RB'), rec('rb2', 'RB'), rec('rb3', 'RB'), rec('rb4', 'RB'), rec('rb5', 'RB')];

  it('names the next position in the lens and its players likely to last, in lens order', () => {
    const availabilityById = new Map<string, NextPickAvailability>([
      ['rb1', estimate(0.2)], ['rb2', estimate(0.55)], ['rb3', estimate(0.9)], ['rb4', { kind: 'unestimated' }], ['rb5', estimate(0.6)],
    ]);
    const row = getSkipRow({ hero, ranked: [hero, rec('wr2'), rbs[0] ?? hero], byPosition: { RB: rbs }, availabilityById });
    expect(row?.position).toBe('RB');
    expect(row?.players.map((player) => player.playerId)).toEqual(['rb2', 'rb3', 'rb5']);
  });

  it('is omitted when no estimate says anyone lasts', () => {
    expect(getSkipRow({ hero, ranked: [hero, rbs[0] ?? hero], byPosition: { RB: rbs }, availabilityById: new Map() })).toBeNull();
  });
});

describe('getHeroReason', () => {
  const need = (change: Partial<PositionNeed> = {}): PositionNeed => ({
    position: 'RB', priority: 'medium', startersNeeded: 2, startersFilled: 2, flexSlotsNeeded: 1, flexSlotsFilled: 1, isFlexEligible: true, scarcityScore: 0, ...change,
  });
  const withFactors = (change: (factors: RecommendationDecisionFactors) => RecommendationDecisionFactors = (factors) => factors): Recommendation => ({
    ...rec('a', 'RB', { expertRank: asRank(47) }),
    decisionFactors: change(decisionFactors()),
  });
  const moved = (key: 'draftTiming' | 'tierSupply' | 'rosterFit' | 'depthValue' | 'leagueValue') => (factors: RecommendationDecisionFactors): RecommendationDecisionFactors => ({
    ...factors,
    [key]: { ...factors[key], materiallyChangedOrdering: true },
  });

  it('says what Ranked Fit and Best Player rank by, with the overall rank, never model names', () => {
    expect(getHeroReason(withFactors(), 'ranked-fit')).toBe('Highest-ranked player who still fits your roster, #47 overall');
    expect(getHeroReason(withFactors(), 'best-player')).toBe('Highest-ranked player left on the board, #47 overall');
  });

  it('states the Best Pick factor that decided the pick, in plain words', () => {
    expect(getHeroReason(withFactors(moved('draftTiming')), 'best-pick')).toBe('Waiting until 3.05 costs about 17 points');
    expect(getHeroReason(withFactors(moved('tierSupply')), 'best-pick')).toBe('Last RB in Tier 2 before a 20-point drop');
    expect(getHeroReason(withFactors(moved('rosterFit')), 'best-pick', null, need({ startersFilled: 0 }))).toBe('Fills one of your 2 open RB starting spots');
    expect(getHeroReason(withFactors(moved('depthValue')), 'best-pick')).toBe('Adds RB depth: you have 0 of 2 backups');
    expect(getHeroReason(withFactors(moved('leagueValue')), 'best-pick')).toBe('Projects +60 points over a fill-in RB in your scoring');
    expect(getHeroReason(withFactors(), 'best-pick')).toBe('Projects +60 points over a fill-in RB, #47 overall');
    // The divergence factor (why Best Pick differs from Ranked Fit) wins over the factors' own order.
    expect(getHeroReason(withFactors(moved('draftTiming')), 'best-pick', 'roster-fit', need({ startersFilled: 1 }))).toBe('Fills your open RB starting spot');
  });

  it('keeps a roster-completion pick in plain words, and falls back to value without factors', () => {
    const feasibility = withFactors((factors) => ({ ...factors, conservativeBoundary: { ...factors.conservativeBoundary, feasibilityException: true } }));
    expect(getHeroReason(feasibility, 'best-pick')).toBe('Keeps your roster fillable with 8 picks left');
    expect(getHeroReason(rec('a', 'WR'), 'best-pick')).toBe('Projects +60 points over a fill-in WR, #1 overall');
  });

  it('never claims a starting spot the pick cannot fill, and falls through to the next deciding factor', () => {
    // A bench RB while the open starter slot is a TE: both RB starters and the FLEX are filled.
    const full = need();
    expect(getHeroReason(withFactors(moved('rosterFit')), 'best-pick', null, full)).toBe('Projects +60 points over a fill-in RB, #47 overall');
    expect(getHeroReason(withFactors(moved('draftTiming')), 'best-pick', 'roster-fit', full)).toBe('Waiting until 3.05 costs about 17 points');
    // Without the team's needs the slot cannot be checked, so the line never claims one.
    expect(getHeroReason(withFactors(moved('rosterFit')), 'best-pick')).toBe('Projects +60 points over a fill-in RB, #47 overall');
    // A FLEX it can fill still counts; one it cannot does not.
    expect(getHeroReason(withFactors(moved('rosterFit')), 'best-pick', null, need({ flexSlotsFilled: 0 }))).toBe('Fills your open FLEX spot');
    expect(getHeroReason(withFactors(moved('rosterFit')), 'best-pick', null, need({ flexSlotsFilled: 0, isFlexEligible: false }))).toBe('Projects +60 points over a fill-in RB, #47 overall');
  });

  it('uses depth wording when the pick sits on the bench, so it never contradicts Roster needs', () => {
    // Every starter filled: Roster needs shows "Bench" for this pick, so no "+60 over a fill-in" line or stat.
    expect(getHeroReason(withFactors(moved('leagueValue')), 'best-pick', null, need(), false)).toBe('Adds RB depth: you have 0 of 2 backups');
    const stocked = withFactors((factors) => ({ ...factors, depthValue: { ...factors.depthValue, reserveCount: 3, targetReserveCount: 2 } }));
    expect(getHeroReason(stocked, 'best-pick', null, need(), false)).toBe('Adds RB depth behind your starters');
    // A deciding factor that holds either way still leads, and a pick that does start keeps its value line.
    expect(getHeroReason(withFactors(moved('draftTiming')), 'best-pick', null, need(), false)).toBe('Waiting until 3.05 costs about 17 points');
    expect(getHeroReason(withFactors(moved('leagueValue')), 'best-pick', null, need(), true)).toBe('Projects +60 points over a fill-in RB in your scoring');
    expect(getHeroStats(withFactors(), { kind: 'unestimated' }, false).map((stat) => stat.key)).toEqual(['tier']);
    expect(getHeroStats(withFactors(), { kind: 'unestimated' }, true).map((stat) => stat.key)).toEqual(['value', 'tier']);
  });

  it('treats a sub-point upgrade that takes a starting slot as a starter, not a bench pick', () => {
    // 300.3 → 300.6 at QB: the candidate takes QB-0 and the total reads 300 → 301, though the gain rounds to 0.
    const player = (id: string, projectedPoints: number): RosterPlayer => ({ id, name: id, position: 'QB', projectedPoints, ceilingScore: 0, byeWeek: 7 });
    const preview = previewCandidate([player('incumbent', 300.3)], player('candidate', 300.6), DEFAULT_ROSTER_REQUIREMENTS);
    expect(preview.slotKey).toBe('QB-0');
    expect(Math.round(preview.gain)).toBe(0);
    expect(startsInLineup(preview)).toBe(true);
    const qb = { ...withFactors(moved('leagueValue')), position: 'QB' as const };
    expect(getHeroReason(qb, 'best-pick', null, need({ position: 'QB' }), startsInLineup(preview))).toBe('Projects +60 points over a fill-in QB in your scoring');
    expect(getHeroStats(qb, { kind: 'unestimated' }, startsInLineup(preview)).map((stat) => stat.key)).toEqual(['value', 'tier']);
    // The incumbent he displaces is the bench pick: no slot, no gain.
    expect(startsInLineup(previewCandidate([player('candidate', 300.6)], player('incumbent', 300.3), DEFAULT_ROSTER_REQUIREMENTS))).toBe(false);
  });

  it('treats a 0-point or negative pick filling an open slot as a starter, as the lineup seats him', () => {
    // The recommendation carries the same projection and value as the lineup player, so the hero's numbers are checked too.
    // Zero value is stated as 0; a negative one is left out and the line falls through: never a positive claim, never depth wording.
    for (const [projectedPoints, vor, shownValue, shownReason] of [
      [0, 0, '0', 'Projects 0 points over a fill-in QB in your scoring'],
      [-3, -3, undefined, 'Top pick for value, #47 overall'],
    ] as const) {
      const preview = previewCandidate([], { id: 'qb', name: 'qb', position: 'QB', projectedPoints, ceilingScore: 0, byeWeek: 7 }, DEFAULT_ROSTER_REQUIREMENTS);
      expect(preview.slotKey).toBe('QB-0');
      expect(startsInLineup(preview)).toBe(true);
      const base = withFactors(moved('leagueValue'));
      if (!base.diagnostics) throw new Error('the fixture always carries diagnostics');
      const qb = { ...base, position: 'QB' as const, diagnostics: { ...base.diagnostics, projectedPoints, valueOverReplacement: asVor(vor) } };
      expect(getHeroReason(qb, 'best-pick', null, need({ position: 'QB' }), startsInLineup(preview))).toBe(shownReason);
      expect(getHeroStats(qb, { kind: 'unestimated' }, startsInLineup(preview)).find((stat) => stat.key === 'value')?.value).toBe(shownValue);
    }
  });

  it('leaves a negative value over a fill-in out of the line and the stats', () => {
    const late = rec('a', 'WR', { valueOverReplacement: asVor(-109) });
    expect(getHeroStats(late, estimate(0.6)).map((stat) => stat.key)).toEqual(['available', 'tier']);
    expect(getHeroReason(late, 'best-pick')).toBe('Top pick for value, #1 overall');
    // Rounds to 0: still a fact worth showing.
    expect(getHeroStats(rec('a', 'WR', { valueOverReplacement: asVor(-0.4) }), estimate(0.6)).find((stat) => stat.key === 'value')?.value).toBe('0');
  });

  it('states the same value over a fill-in as the stat beside it', () => {
    const recommendation = withFactors(moved('leagueValue'));
    const stat = getHeroStats(recommendation, { kind: 'unestimated' }).find((item) => item.key === 'value');
    expect(stat?.value).toBe('+60');
    expect(getHeroReason(recommendation, 'best-pick')).toContain('+60 points');
  });
});

describe('getSkipRowLabel', () => {
  it('frames the row as availability at the next pick, like the stat beside it', () => {
    expect(getSkipRowLabel('6.06')).toBe('If you wait, available at 6.06');
  });
});
