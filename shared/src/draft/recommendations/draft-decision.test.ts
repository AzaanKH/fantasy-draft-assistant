import { asProbability, asRank, asVor } from '../../units/brands.js';
import { describe, expect, it } from 'vitest';
import type { DecisionDivergenceFactor, Recommendation, RecommendationDecisionFactors } from '../../draft.js';
import { createDraftDecisionOutput, getRecommendationPolicyLabel, type DraftDecisionOutput } from './draft-decision.js';

function recommendation(
  playerId: string,
  playerName: string,
  expertRank: number
): Recommendation {
  return {
    playerId,
    playerName,
    position: 'WR',
    reason: `ECR #${String(expertRank)}`,
    score: -expertRank,
    diagnostics: {
      expertRank: asRank(expertRank),
      marketRank: expertRank,
      marketDelta: 0,
      projectedPoints: 200,
      valueOverReplacement: asVor(20),
      tier: 1,
    },
  };
}

function policyFactors(
  factor: DecisionDivergenceFactor,
  preferred: boolean
): RecommendationDecisionFactors {
  return {
    playerQuality: { ecrRank: asRank(preferred ? 3 : 1), score: preferred ? -3 : -1 },
    leagueValue: {
      score: preferred ? 2 : 0,
      minScore: 0,
      maxScore: 6,
      projectedPoints: preferred ? 245 : 202,
      replacementPoints: 200,
      valueOverReplacement: asVor(preferred ? 45 : 2),
      materiallyChangedOrdering: preferred && factor === 'league-value',
    },
    rosterFit: {
      score: preferred ? 8 : 1,
      minScore: 0,
      maxScore: 8,
      fixedStartersOpen: 2,
      flexSlotsOpen: 0,
      benchSlotsOpen: 3,
      selectionsRemaining: 3,
      legalCompletionPossible: true,
      materiallyChangedOrdering: preferred && factor === 'roster-fit',
    },
    depthValue: {
      score: preferred ? 4 : 0,
      minScore: 0,
      maxScore: 4,
      positionCount: preferred ? 2 : 5,
      startersAtPosition: 2,
      reserveCount: preferred ? 0 : 3,
      targetReserveCount: 2,
      reserveDeficit: preferred ? 2 : 0,
      contingencyPoints: preferred ? 20 : 0,
      materiallyChangedOrdering: preferred && factor === 'depth-value',
    },
    tierSupply: {
      score: preferred ? 4 : 0,
      minScore: 0,
      maxScore: 4,
      currentTier: 2,
      remainingInTier: 1,
      nextTier: 3,
      nextTierProjectedPoints: 230,
      dropoffPoints: 15,
      meaningfulCliff: true,
      costOfWaiting: 4,
      materiallyChangedOrdering: preferred && factor === 'tier-supply',
    },
    draftTiming: {
      score: preferred ? 3 : 0,
      minScore: 0,
      maxScore: 4,
      nextPickNumber: 13,
      nextPickLabel: '2.03',
      picksUntilNextPick: 5,
      returnProbability: asProbability(preferred ? 0.05 : 0.8),
      candidateValue: preferred ? 45 : 2,
      costOfWaiting: preferred ? 18 : 0,
      materiallyChangedOrdering: preferred && factor === 'draft-timing',
    },
    conservativeBoundary: {
      ecrRankLimit: asRank(9),
      samePositionTier: false,
      withinBoundary: true,
      feasibilityException: false,
    },
  };
}

function policyRecommendation(
  playerId: string,
  playerName: string,
  expertRank: number,
  factor: DecisionDivergenceFactor,
  preferred: boolean
): Recommendation {
  return {
    ...recommendation(playerId, playerName, expertRank),
    position: preferred ? 'RB' : 'WR',
    decisionFactors: policyFactors(factor, preferred),
  };
}

describe('createDraftDecisionOutput', () => {
  it('always exposes every answer, the selected lens, and divergence', () => {
    const bestPick = recommendation('roster-fit', 'Roster Fit', 8);
    const bestPlayer = recommendation('ecr-leader', 'ECR Leader', 4);

    const output = createDraftDecisionOutput(
      {
        draftNow: [bestPick, bestPlayer],
        selection: { preferredPlayerId: bestPick.playerId, policy: 'league-aware-score' },
        bestAvailable: [bestPlayer, bestPick],
        rankedFit: [bestPlayer, bestPick],
      },
      'best-player'
    );

    expect(output).toMatchObject({
      rankedFit: bestPlayer,
      bestPick,
      bestPlayer,
      selectedLens: 'best-player',
      selected: bestPlayer,
      decisionDivergence: true,
    });
    expect(output.bestPickView.preferred).toBe(bestPick);
    expect(output.bestPlayerView.preferred).toBe(bestPlayer);
    expect(output.selectedView).toBe(output.bestPlayerView);
    expect(output.decisionDivergenceFactor).toBeNull();
    expect(output.decisionDivergenceExplanation).toBeNull();
  });

  it.each([
    {
      factor: 'league-value' as const,
      expected: '45 pts over a fill-in starter, 43 more than ECR Leader in this league',
    },
    {
      factor: 'roster-fit' as const,
      expected: "Roster Builder's RB roster fit matters with 2 starting spots open and 3 selections left",
    },
    {
      factor: 'depth-value' as const,
      expected: 'Roster Builder adds RB depth with 0 current reserves against a target of 2',
    },
    {
      factor: 'tier-supply' as const,
      expected: 'only 1 RB remains in Tier 2 before a 15 point drop',
    },
    {
      factor: 'draft-timing' as const,
      expected: 'a 5% chance of still being there at pick 2.03, and waiting costs 18 expected points',
    },
  ])('explains a $factor divergence from the factor that changed the order', ({
    factor,
    expected,
  }) => {
    const bestPick = policyRecommendation(
      'roster-fit',
      'Roster Builder',
      3,
      factor,
      true
    );
    const bestPlayerPolicyVersion = policyRecommendation(
      'ecr-leader',
      'ECR Leader',
      1,
      factor,
      false
    );
    const bestPlayer = recommendation('ecr-leader', 'ECR Leader', 1);

    const output = createDraftDecisionOutput(
      {
        draftNow: [bestPick, bestPlayerPolicyVersion],
        selection: { preferredPlayerId: bestPick.playerId, policy: 'primary-league-policy' },
        bestAvailable: [bestPlayer],
        rankedFit: [bestPlayer],
      },
      'ranked-fit'
    );

    expect(output.decisionDivergenceFactor).toBe(factor);
    expect(output.decisionDivergenceExplanation).toContain('Best value prefers Roster Builder over ECR Leader because');
    expect(output.decisionDivergenceExplanation).toContain(expected);
    expect(output.decisionDivergenceExplanation).toContain(
      'while ECR Leader stays first in Fits my roster at ECR #1.'
    );
  });

  describe('choosing which reason to give for a divergence', () => {
    // Roster fit is the best pick's biggest edge (7 points); league value adds 2.
    const decide = (change: (factors: RecommendationDecisionFactors) => RecommendationDecisionFactors): DraftDecisionOutput => {
      const pick = policyRecommendation('pick', 'Roster Builder', 3, 'league-value', true);
      const leader = policyRecommendation('leader', 'ECR Leader', 1, 'league-value', false);
      const bestPick = { ...pick, decisionFactors: change(policyFactors('league-value', true)) };
      return createDraftDecisionOutput({
        draftNow: [bestPick, leader],
        selection: { preferredPlayerId: 'pick', policy: 'primary-league-policy' },
        bestAvailable: [leader],
        rankedFit: [leader],
      }, 'ranked-fit');
    };

    it('names the biggest edge when several factors changed the order', () => {
      expect(decide((factors) => ({
        ...factors, rosterFit: { ...factors.rosterFit, materiallyChangedOrdering: true },
      })).decisionDivergenceFactor).toBe('roster-fit');
    });

    it('names a factor that changed the order over a bigger edge that did not', () => {
      expect(decide((factors) => factors).decisionDivergenceFactor).toBe('league-value');
    });

    it('falls back to the biggest edge when no single factor changed the order', () => {
      expect(decide((factors) => ({
        ...factors, leagueValue: { ...factors.leagueValue, materiallyChangedOrdering: false },
      })).decisionDivergenceFactor).toBe('roster-fit');
    });

    it('says the pick keeps a legal roster possible when that forced it', () => {
      const output = decide((factors) => ({
        ...factors, conservativeBoundary: { ...factors.conservativeBoundary, feasibilityException: true },
      }));
      expect(output.decisionDivergenceFactor).toBe('roster-fit');
      expect(output.decisionDivergenceExplanation).toContain('keeps a legal roster possible with only 3 selections left');
    });
  });

  it('reports no divergence when Best Pick and Ranked Fit agree', () => {
    const player = recommendation('consensus', 'Consensus Player', 1);
    const output = createDraftDecisionOutput(
      {
        draftNow: [player],
        selection: { preferredPlayerId: player.playerId, policy: 'ecr-anchor' },
        bestAvailable: [player],
        rankedFit: [player],
      },
      'best-pick'
    );

    expect(output.selected).toBe(player);
    expect(output.selectedView).toBe(output.bestPickView);
    expect(output.decisionDivergence).toBe(false);
    expect(output.decisionDivergenceFactor).toBeNull();
    expect(output.decisionDivergenceExplanation).toBeNull();
  });

  it('compares Best Pick with Ranked Fit, not Best Player', () => {
    const bestPlayer = recommendation('illegal-qb', 'Third QB', 1);
    const rankedFit = recommendation('legal-rb', 'Needed RB', 5);
    const output = createDraftDecisionOutput(
      {
        draftNow: [rankedFit],
        selection: { preferredPlayerId: rankedFit.playerId, policy: 'roster-feasibility' },
        bestAvailable: [bestPlayer, rankedFit],
        rankedFit: [rankedFit],
      },
      'ranked-fit'
    );

    expect(output.selectedView).toBe(output.rankedFitView);
    expect(output.selected).toBe(rankedFit);
    expect(output.rankedFitView.selection.policy).toBe('ranked-fit');
    expect(output.bestPlayer).toBe(bestPlayer);
    expect(output.decisionDivergence).toBe(false);
  });

  it('explains each view in its own lens, so Ranked Fit never claims Best Pick factors set its order', () => {
    const player = policyRecommendation('fit', 'Fit Player', 3, 'league-value', true);
    const output = createDraftDecisionOutput(
      {
        draftNow: [player],
        selection: { preferredPlayerId: player.playerId, policy: 'primary-league-policy' },
        bestAvailable: [player],
        rankedFit: [player],
      },
      'ranked-fit'
    );

    expect(output.selectedView.explanationByPlayerId.get('fit')).toMatch(/Fits my roster orders .* Best value analysis, which does not change this order: .*to his Best value score/);
    expect(output.bestPickView.explanationByPlayerId.get('fit')).toMatch(/value adds 2\.0 to his score/);
    expect(output.bestPlayerView.explanationByPlayerId.get('fit')).toMatch(/^Best overall follows the rankings alone/);
  });
});

it.each([
  ['roster-feasibility', 'Roster feasibility'],
  ['primary-league-policy', 'Primary League policy'],
  ['ecr-anchor', 'ECR anchor'],
  ['ranked-fit', 'Ranked Fit'],
] as const)('labels the %s order as %s', (policy, label) => {
  expect(getRecommendationPolicyLabel({ policy })).toBe(label);
});
