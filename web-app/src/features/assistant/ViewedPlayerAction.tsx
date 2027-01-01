import * as React from 'react';
import type { Player } from '@fantasy-draft/shared/league';
import type { DraftProvider } from '@fantasy-draft/shared/sync';
import { Check, ListPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ProvisionalPickDialog } from '@/features/draft-room/ProvisionalPickDialog';
import { useDraftPlayerAction } from '@/hooks/useDraftPlayerAction';
import { useDraftSetupActions } from '@/features/draft-room/draft-setup-actions';
import { useInViewport } from '@/lib/use-in-viewport';
import { getProviderName } from '@/lib/provider-name';
import type { AssistantDraftMode } from './assistant-context';

/**
 * The mode-aware action beside the viewed player's analysis, so a decision made while reading never needs a
 * trip back to the cards: Draft on your turn in a mock, Record (the Provisional Pick dialog) during live Manual
 * Continuity, and plain guidance otherwise. Both actions respect the workspace's shared pick lock.
 */
export function ViewedPlayerAction({ player, playerName, mode, provider, nextPickLabel, isQueued = false, quiet = false, draftLabel = 'Draft', keepsFocus = false, queueLabel, onQueue }: {
  /** Undefined when the viewed player has been drafted. */
  readonly player: Player | undefined;
  readonly playerName: string;
  readonly mode: AssistantDraftMode;
  readonly provider: DraftProvider | null;
  readonly nextPickLabel: string | null;
  readonly isQueued?: boolean;
  /** Outlined, beside the decision hero, whose call holds the page's one filled action. */
  readonly quiet?: boolean;
  /** The Draft button's text; the decision hero names the player ("Draft Hart"). */
  readonly draftLabel?: string;
  /**
   * After a Draft made from the focused button, focus the next enabled Draft button (the next pick's, once it is your
   * turn again) instead of letting focus fall to the page while the button is disabled or gone. The decision hero.
   */
  readonly keepsFocus?: boolean;
  /** A phone's hero: while the manager waits for a turn, queueing the call is the action, so it takes Draft's place. */
  readonly queueLabel?: string;
  /** Queue toggle beside Draft; omitted for a drafted subject. */
  readonly onQueue?: (playerId: string) => void;
}): React.ReactElement {
  // Reports its own failure only while the control itself (Draft, which becomes Retry) is wholly on screen. The
  // wrapper is not enough: a failure message grows it into view while the Retry button stays clipped, so a partly
  // visible control hands the failure to the workspace notice and its Retry instead.
  const [controlRef, onScreen] = useInViewport<HTMLSpanElement>({ fully: true, belowStickyHeader: true });
  const reportsFor = React.useMemo(() => (player && onScreen ? [player.id] : []), [onScreen, player]);
  const { canDraft, canDraftPlayer, draftPlayer, draftStatus, isMyTurn, pickInFlight } = useDraftPlayerAction(reportsFor);
  const [recording, setRecording] = React.useState(false);
  const status = player && draftStatus?.playerId === player.id ? draftStatus : null;
  const draftButtonRef = React.useRef<HTMLElement>(null);
  const refocusDraft = React.useRef(false);
  // Every render: the next enabled Draft button may arrive with any of the pick lock, the turn or the player.
  React.useLayoutEffect(() => {
    const button = draftButtonRef.current;
    if (!refocusDraft.current || !(button instanceof HTMLButtonElement) || button.disabled) return;
    refocusDraft.current = false;
    // Only when focus fell to the page; never take it back from wherever the user has moved it since.
    const active = document.activeElement;
    if (active === null || active === document.body) button.focus({ preventScroll: true });
  });

  const { openMockStart } = useDraftSetupActions();
  let control: React.ReactNode = null;
  let note: string;
  if (mode === 'mock') {
    if (!player) note = `${playerName} can no longer be drafted.`;
    else if (!canDraft && queueLabel && onQueue) {
      note = '';
      control = (
        <Button className="rec-action" variant={isQueued || quiet ? 'outline' : 'default'} aria-pressed={isQueued} onClick={() => { onQueue(player.id); }}>
          {isQueued ? <><Check aria-hidden="true" /> Queued</> : queueLabel}
        </Button>
      );
    }
    else if (!canDraft) note = isMyTurn ? 'A keeper occupies this pick.' : `Waiting for your turn${nextPickLabel ? ` at ${nextPickLabel}` : ''}.`;
    else if (!canDraftPlayer(player)) note = `${player.position} limit reached.`;
    else {
      // Beside a Draft button the mode needs no sentence; only a pick saving elsewhere does.
      note = pickInFlight && status?.state !== 'pending' ? 'Another pick is saving.' : '';
      control = (
        <Button ref={draftButtonRef} size="sm" className="rec-action" variant={status?.state === 'failed' ? 'destructive' : quiet ? 'outline' : 'default'}
          disabled={pickInFlight} aria-busy={status?.state === 'pending' || undefined}
          // A custom label ("Draft Hart") is its own name: an aria-label must contain the visible text.
          aria-label={status?.state === 'failed' ? `Retry drafting ${player.name}` : draftLabel === 'Draft' ? `Draft ${player.name}` : undefined}
          title="Quick Mock. Picks are made here."
          onClick={(event) => {
            refocusDraft.current = keepsFocus && document.activeElement === event.currentTarget;
            draftPlayer(player);
          }}>
          {status?.state === 'pending' ? 'Saving…' : status?.state === 'failed' ? 'Retry draft' : draftLabel}
        </Button>
      );
    }
  } else if (mode === 'manual-continuity') {
    note = player ? '' : 'Record each pick as it happens. It is confirmed when sync returns.';
    if (player) {
      control = (
        <Button size="sm" className="rec-action" variant={quiet ? 'outline' : 'default'} disabled={pickInFlight} aria-label={`Record ${player.name} as a provisional pick`}
          title="Record each pick as it happens. It is confirmed when sync returns."
          onClick={() => { setRecording(true); }}>
          Record pick
        </Button>
      );
    }
  } else if (mode === 'companion') {
    note = keepsFocus ? `Make the pick in ${provider ? getProviderName(provider) : 'your draft room'}.` : '';
  } else {
    note = '';
    if (keepsFocus && openMockStart) {
      control = <Button className="rec-action" onClick={openMockStart}>Start mock</Button>;
    }
  }

  return (
    <div className="rec-viewed-action">
      {control || (player && onQueue) ? (
        <span className="rec-viewed-action-buttons">
          {control ? <span ref={controlRef} className="rec-viewed-action-control">{control}</span> : null}
          {player && onQueue && !queueLabel ? (
            <Button variant={isQueued ? 'secondary' : 'outline'} size="icon-sm" aria-pressed={isQueued}
              aria-label={isQueued ? `Remove ${player.name} from queue` : `Add ${player.name} to queue`}
              title={isQueued ? 'Remove from queue' : 'Add to queue'} onClick={() => { onQueue(player.id); }}>
              {isQueued ? <Check className="size-4" aria-hidden="true" /> : <ListPlus className="size-4" aria-hidden="true" />}
            </Button>
          ) : null}
        </span>
      ) : null}
      {note ? <p className="rec-action-note" data-provider-instruction={mode === 'companion' || undefined}>{note}</p> : null}
      {status?.state === 'failed' ? <p role="alert" className="rec-viewed-action-error">{status.message}</p> : null}
      {recording && player ? (
        <ProvisionalPickDialog open initialPlayerId={player.id} onOpenChange={(open) => { if (!open) setRecording(false); }} />
      ) : null}
    </div>
  );
}
