import { useRankingLens } from '@/features/recommendations/useRankingLens';
import * as React from 'react';
import type { Recommendation } from '@fantasy-draft/shared/draft';
import { useDraftDecision } from '@/features/recommendations/DraftDecisionContext';
import { useDraftView } from '@/workspace/useDraftView';
import { ProvisionalPickDialog } from './ProvisionalPickDialog';
import { useSuggestionActions } from './useSuggestionActions';

/** Ranked suggestions shown at once, and the keys 1-4 that act on them. */
export const SUGGESTION_COUNT = 4;
/** The Assistant's "Show more" stops here: one row per number key. */
export const MAX_SUGGESTION_COUNT = 9;

export type SuggestionActions = ReturnType<typeof useSuggestionActions> & {
  readonly suggestions: readonly Recommendation[];
  /** The Assistant only: more suggestions from the same lens (one by default), up to key 9. False when there is none to add. */
  readonly showAnother: (more?: number) => boolean;
  /** Back to the first four, as when leaving the Assistant. */
  readonly resetShown: () => void;
};

const SuggestionActionsContext = React.createContext<SuggestionActions | null>(null);

/**
 * The workspace's one set of suggestion actions: the rendered lists and the page-wide 1-4 keys share it, so a press
 * and a click start the same save from the same origin. A list shows that origin's failures inline by registering
 * itself as a reporter while it is visible (`usePickFailureReporter`); with none registered, the workspace notice
 * shows them. A Record opens the one Provisional Pick dialog mounted here.
 */
export function SuggestionActionsProvider({ children }: { readonly children: React.ReactNode }): React.ReactElement {
  const { overall } = useDraftDecision();
  const recommendations = overall.recommendations;
  // Extra rows belong to one lens at one pick: a new pick or lens is a new key, so the list is back to four.
  const [lens] = useRankingLens();
  const currentPick = useDraftView((view) => view.currentPick);
  const key = `${lens}:${String(currentPick)}`;
  const [extra, setExtra] = React.useState<{ readonly key: string; readonly count: number } | null>(null);
  const count = extra?.key === key ? extra.count : SUGGESTION_COUNT;
  const suggestions = React.useMemo(() => recommendations.slice(0, count), [count, recommendations]);
  const actions = useSuggestionActions(suggestions, 'external');
  const canAdd = count < MAX_SUGGESTION_COUNT && recommendations.length > count;
  const showAnother = React.useCallback((more = 1): boolean => {
    if (!canAdd) return false;
    setExtra({ key, count: Math.min(count + more, MAX_SUGGESTION_COUNT, recommendations.length) });
    return true;
  }, [canAdd, count, key, recommendations.length]);
  const resetShown = React.useCallback(() => { setExtra(null); }, []);
  const value = React.useMemo((): SuggestionActions => ({ ...actions, suggestions, showAnother, resetShown }), [actions, resetShown, showAnother, suggestions]);
  const { recordPlayerId, setRecordPlayerId } = actions;
  return (
    <SuggestionActionsContext.Provider value={value}>
      {children}
      {recordPlayerId ? (
        <ProvisionalPickDialog open initialPlayerId={recordPlayerId} onOpenChange={(open) => { if (!open) setRecordPlayerId(null); }} />
      ) : null}
    </SuggestionActionsContext.Provider>
  );
}

/** The shared actions, or null outside a provider (a component rendered on its own then provides them itself). */
export function useSharedSuggestionActions(): SuggestionActions | null {
  return React.useContext(SuggestionActionsContext);
}

/**
 * How many suggestions are on screen: four, or more after "Show more". The pool and labels count from it.
 * Outside a provider it is the first four of `ranked`, the lens's recommendation count.
 */
export function useShownSuggestionCount(ranked: number): number {
  const shared = useSharedSuggestionActions();
  return shared ? shared.suggestions.length : Math.min(ranked, SUGGESTION_COUNT);
}

/** Renders `children` inside the workspace's provider, adding one only when none is mounted above. */
export function WithSuggestionActions({ children }: { readonly children: React.ReactNode }): React.ReactElement {
  return useSharedSuggestionActions() ? <>{children}</> : <SuggestionActionsProvider>{children}</SuggestionActionsProvider>;
}
