import { useDraftView } from '@/workspace/useDraftView';
import * as React from 'react';
import { PositionLabel } from '@/components/PositionLabel';
import { ArrowRight, Check, ListPlus } from 'lucide-react';
import { MotionFade } from '@/components/motion';
import { Button } from '@/components/ui/button';
import { MetricHelp } from '@/features/help/MetricHelp';
import type { AssistantNavigationTarget } from '@/features/assistant/assistant-navigation';
import { useDraftDecision } from '@/features/recommendations/DraftDecisionContext';
import { usePlayerDataQuery } from '@/hooks/usePlayerData';
import { useQueueActions } from '@/hooks/useQueueActions';
import { getDraftDecisionBarReason } from './draft-decision-bar-reason';
import { ProvisionalPickDialog } from './ProvisionalPickDialog';
import { useSuggestionActions } from './useSuggestionActions';
import { DECISION_LENS_LABELS, type DecisionLens, type Recommendation } from '@fantasy-draft/shared/draft';

/**
 * Draft on your turn in a mock, Record pick during Manual Continuity: the strip's one-step action for its own
 * recommendation, with the cards' rules and pick lock. It renders no inline failure (the strip stays one line), so
 * it registers no failure reporter and a failed save reaches the workspace notice with Retry.
 */
function BestPickAction({ bestPick }: { readonly bestPick: Recommendation }): React.ReactElement | null {
  const picks = React.useMemo(() => [bestPick], [bestPick]);
  const { actionById, draft, actOnSuggestion, recordPlayerId, setRecordPlayerId } = useSuggestionActions(picks, 'external');
  const action = actionById.get(bestPick.playerId);
  if (action !== 'draft' && action !== 'record') return null;
  const pending = draft.draftStatus?.state === 'pending' && draft.draftStatus.playerId === bestPick.playerId;
  return (
    <>
      <Button size="sm" className="draft-best-pick-draft pointer-coarse:h-11" disabled={draft.pickInFlight} aria-busy={pending || undefined}
        aria-label={action === 'draft' ? `Draft ${bestPick.playerName}` : `Record ${bestPick.playerName} as a provisional pick`}
        onClick={() => { actOnSuggestion(0); }}>
        {pending ? 'Saving…' : action === 'draft' ? 'Draft' : 'Record pick'}
      </Button>
      {recordPlayerId ? (
        <ProvisionalPickDialog open initialPlayerId={recordPlayerId} onOpenChange={(open) => { if (!open) setRecordPlayerId(null); }} />
      ) : null}
    </>
  );
}

const LENS_HELP_METRIC = {
  'ranked-fit': 'rankedFit',
  'best-pick': 'bestPick',
  'best-player': 'bestPlayer',
} as const satisfies Record<DecisionLens, string>;

export function DraftDecisionBar({
  onOpenAssistant,
}: {
  readonly onOpenAssistant: (target: AssistantNavigationTarget) => void;
}): React.ReactElement {
  const { output, isLoading: decisionLoading, recommendationsBlocked } = useDraftDecision();
  const { isLoading: playersLoading } = usePlayerDataQuery();
  // Readiness reads as blocked until player data arrives, so loading wins over the paused message.
  const isLoading = decisionLoading || playersLoading;
  // The bar follows the active Decision Lens, so its pick and actions match the ordered player pool.
  const bestPick = output.selected;
  const lensLabel = DECISION_LENS_LABELS[output.selectedLens];
  const isQueued = useDraftView((view) =>
    bestPick ? view.shortlistedPlayerIds.includes(bestPick.playerId) : false
  );
  const queuePlayerIdentity = React.useMemo(
    () => bestPick ? [{ id: bestPick.playerId, name: bestPick.playerName }] : [],
    [bestPick]
  );
  const { togglePlayerQueued } = useQueueActions(queuePlayerIdentity);

  if (!bestPick) {
    return (
      <section className="draft-best-pick-inline" aria-label="Current recommendation" aria-live="polite" aria-busy={isLoading}>
        <div className="draft-best-pick-content">
          <span className="shrink-0 whitespace-nowrap text-xs font-semibold text-primary">{lensLabel}</span>
          {/* One line in every state, so a status change never resizes the bar; the setup checklist sits directly below. */}
          <p className="min-w-0 truncate text-sm text-muted-foreground">
            {isLoading
              ? 'Finding your best pick…'
              : recommendationsBlocked
                ? 'Paused until setup is finished.'
                : 'No pick available'}
          </p>
        </div>
      </section>
    );
  }

  const reason = getDraftDecisionBarReason(
    bestPick,
    output.selectedLens,
    output.decisionDivergenceFactor
  );

  return (
    <section className="draft-best-pick-inline" aria-label="Current recommendation" aria-live="polite">
      <div className="draft-best-pick-content">
        <span className="draft-best-pick-label">
          <MetricHelp metric={LENS_HELP_METRIC[output.selectedLens]} context={<p><strong>{bestPick.playerName}.</strong> {reason}</p>} />
        </span>
        <MotionFade motionKey={bestPick.playerId} className="draft-best-pick-recommendation">
          <div className="draft-best-pick-identity">
            <strong title={bestPick.playerName}>{bestPick.playerName}</strong>
            <PositionLabel position={bestPick.position} />
          </div>
          <p title={reason}>{reason}</p>
        </MotionFade>
      </div>
      <div className="draft-best-pick-actions">
        <BestPickAction bestPick={bestPick} />
        <Button variant={isQueued ? 'secondary' : 'outline'} size="sm" className="draft-best-pick-queue pointer-coarse:h-11" aria-pressed={isQueued}
          aria-label={isQueued ? `Remove ${bestPick.playerName} from queue` : `Add ${bestPick.playerName} to queue`}
          onClick={() => { togglePlayerQueued(bestPick.playerId); }}>
          {isQueued ? <Check className="size-4" /> : <ListPlus className="size-4" />}
          {isQueued ? 'Queued' : 'Queue'}
        </Button>
        <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => { onOpenAssistant({ lens: 'why', selectedPlayerId: bestPick.playerId }); }}>
          Why this pick <ArrowRight className="size-3.5" />
        </Button>
      </div>
    </section>
  );
}
