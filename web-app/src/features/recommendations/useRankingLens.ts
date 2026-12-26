import { DECISION_LENSES, type DecisionLens } from '@fantasy-draft/shared/draft';
import { useDraftState } from '@/workspace/WorkspaceProvider';
import { useViewParam } from '@/lib/use-view-param';

export function useRankingLens(): readonly [DecisionLens, (value: DecisionLens) => void] {
  const stored = useDraftState((state) => state.decisionLens);
  return useViewParam<DecisionLens>('rankBy', stored, DECISION_LENSES);
}
