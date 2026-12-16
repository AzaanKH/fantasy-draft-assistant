import { RANKING_LABELS } from '@/lib/demo-mode';
import type {
  DecisionDivergenceFactor,
  DecisionLens,
  Recommendation,
} from '@fantasy-draft/shared/draft';
import { formatSignedNumber } from '@fantasy-draft/shared/draft';

function sentenceCase(value: string): string {
  const trimmed = value.trim().replace(/[.]+$/, '');
  return trimmed.length > 0
    ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}.`
    : 'Current roster and draft timing put this player first.';
}

function getReasonFactor(
  recommendation: Recommendation,
  divergenceFactor: DecisionDivergenceFactor | null
): DecisionDivergenceFactor | null {
  if (divergenceFactor) return divergenceFactor;
  const factors = recommendation.decisionFactors;
  if (!factors) return null;
  if (factors.draftTiming.materiallyChangedOrdering) return 'draft-timing';
  if (factors.tierSupply.materiallyChangedOrdering) return 'tier-supply';
  if (factors.depthValue.materiallyChangedOrdering) return 'depth-value';
  if (factors.rosterFit.materiallyChangedOrdering) return 'roster-fit';
  if (factors.leagueValue.materiallyChangedOrdering) return 'league-value';
  return null;
}

export function getRecommendationReason(
  recommendation: Recommendation,
  lens: DecisionLens = 'best-pick',
  divergenceFactor: DecisionDivergenceFactor | null = null
): string {
  const factors = recommendation.decisionFactors;
  // Only Best Pick's order comes from its factors; the other lenses say why they rank the player, in plain words.
  if (lens !== 'best-pick') {
    const rank = recommendation.diagnostics?.expertRank ?? factors?.playerQuality.ecrRank;
    const at = typeof rank === 'number' ? `, ${RANKING_LABELS.short} #${String(rank)}` : '';
    return lens === 'ranked-fit' ? `Highest-ranked player who still fits your roster${at}.` : `Highest-ranked player left${at}.`;
  }
  if (!factors) return sentenceCase(recommendation.reason.split(' · ')[0] ?? recommendation.reason);

  if (factors.conservativeBoundary.feasibilityException) {
    const selectionLabel = factors.rosterFit.selectionsRemaining === 1
      ? 'selection'
      : 'selections';
    return `Keeps your roster fillable with ${String(factors.rosterFit.selectionsRemaining)} ${selectionLabel} left.`;
  }

  const reasonFactor = getReasonFactor(recommendation, divergenceFactor);
  if (reasonFactor === 'draft-timing') {
    return `Waiting costs ${factors.draftTiming.costOfWaiting.toFixed(1)} expected points before your next selection.`;
  }
  if (reasonFactor === 'tier-supply') {
    const optionLabel = factors.tierSupply.remainingInTier === 1 ? 'option remains' : 'options remain';
    return `${String(factors.tierSupply.remainingInTier)} ${recommendation.position} ${optionLabel} in Tier ${String(factors.tierSupply.currentTier)} before a ${factors.tierSupply.dropoffPoints.toFixed(1)} point drop.`;
  }
  if (reasonFactor === 'roster-fit') {
    const openSpots = factors.rosterFit.fixedStartersOpen + factors.rosterFit.flexSlotsOpen;
    return `Roster fit moves ${recommendation.position} first with ${String(openSpots)} starting spots still open.`;
  }
  if (reasonFactor === 'depth-value') {
    return `Depth Value moves ${recommendation.position} first with ${String(factors.depthValue.reserveCount)} reserves against a target of ${String(factors.depthValue.targetReserveCount)}.`;
  }
  if (reasonFactor === 'league-value') {
    return `League value moves this pick first at ${formatSignedNumber(factors.leagueValue.valueOverReplacement, 0)} pts over a fill-in starter.`;
  }

  return `${RANKING_LABELS.short} #${String(factors.playerQuality.ecrRank)} with ${formatSignedNumber(factors.leagueValue.valueOverReplacement, 0)} pts over a fill-in starter.`;
}
