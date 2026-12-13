import { asProbability, asRank, asVor } from '@fantasy-draft/shared/units';
import type { Recommendation, RecommendationDecisionFactors } from '@fantasy-draft/shared/draft';
import { describe, expect, it } from 'vitest';
import { getRecommendationReason } from './recommendation-reason';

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

function recommendation(
  factors: RecommendationDecisionFactors | null = decisionFactors()
): Recommendation {
  return {
    playerId: 'best-pick',
    playerName: 'Best Pick',
    position: 'RB',
    reason: 'critical roster need · RB Tier 2',
    score: 12,
    ...(factors ? { decisionFactors: factors } : {}),
  };
}

describe('getRecommendationReason', () => {
  it('uses the dominant divergence factor for the short reason', () => {
    expect(getRecommendationReason(recommendation(), 'best-pick', 'draft-timing')).toBe(
      'Waiting costs 16.5 expected points before your next selection.'
    );
    expect(getRecommendationReason(recommendation(), 'best-pick', 'tier-supply')).toBe(
      '1 RB option remains in Tier 2 before a 20.0 point drop.'
    );
    expect(getRecommendationReason(recommendation({
      ...decisionFactors(),
      depthValue: {
        ...decisionFactors().depthValue,
        score: 4,
        reserveCount: 0,
        targetReserveCount: 2,
        reserveDeficit: 2,
        contingencyPoints: 20,
        materiallyChangedOrdering: true,
      },
    }), 'best-pick', 'depth-value')).toBe(
      'Depth Value moves RB first with 0 reserves against a target of 2.'
    );
  });

  it.each([40, -12])('uses neutral replacement wording for signed VOR %s', (value) => {
    const factors = decisionFactors();
    const pick = recommendation({
      ...factors,
      leagueValue: { ...factors.leagueValue, valueOverReplacement: asVor(value) },
    });
    const signedValue = value > 0 ? `+${String(value)}` : String(value);

    expect(getRecommendationReason(pick, 'best-pick', 'league-value')).toBe(
      `League value moves this pick first at ${signedValue} pts over a fill-in starter.`
    );
    expect(getRecommendationReason(pick)).toBe(
      `ECR #8 with ${signedValue} pts over a fill-in starter.`
    );
  });

  it('puts a legal-roster requirement ahead of other factors', () => {
    const factors = decisionFactors();
    const feasibilityFactors: RecommendationDecisionFactors = {
      ...factors,
      conservativeBoundary: {
        ...factors.conservativeBoundary,
        feasibilityException: true,
      },
      rosterFit: {
        ...factors.rosterFit,
        selectionsRemaining: 1,
      },
    };

    expect(getRecommendationReason(
      recommendation(feasibilityFactors),
      'best-pick',
      'draft-timing'
    )).toBe('Keeps a legal roster possible with 1 selection left.');
  });

  it('explains Ranked Fit and Best Player by their own reason, not by attached Best Pick factors', () => {
    const pick = { ...recommendation(), reason: 'Trusted ECR Anchor #8 among players who keep a legal roster' };
    expect(getRecommendationReason(pick, 'ranked-fit', 'draft-timing')).toBe(
      'Trusted ECR Anchor #8 among players who keep a legal roster.'
    );
    expect(getRecommendationReason(pick, 'best-player')).toBe(
      'Trusted ECR Anchor #8 among players who keep a legal roster.'
    );
  });

  it('reduces legacy recommendation text to its first plain-language reason', () => {
    expect(getRecommendationReason(recommendation(null))).toBe(
      'Critical roster need.'
    );
  });
});
