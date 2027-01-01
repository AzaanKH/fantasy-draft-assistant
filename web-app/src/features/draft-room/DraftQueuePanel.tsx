import { useDraftView } from '@/workspace/useDraftView';
import { RANKING_LABELS } from '@/lib/demo-mode';
import * as React from 'react';
import { ChevronDown, ChevronUp, Trash } from 'lucide-react';
import { PlayerHeadshot } from '@/components/PlayerHeadshot';
import { PositionLabel } from '@/components/PositionLabel';
import { SkeletonBlock } from '@/components/skeletons';
import { PlayerLinesPlaceholder } from './DraftPlayerPool';
import { Button } from '@/components/ui/button';
import { useDraftPlayerAction } from '@/hooks/useDraftPlayerAction';
import { usePlayerDataQuery } from '@/hooks/usePlayerData';
import { useQueueActions } from '@/hooks/useQueueActions';
import { useIsPhone } from '@/hooks/useIsPhone';
import { sendWorkspaceCommand } from '@/workspace/workspace-command';
import { useWorkspace } from '@/workspace/WorkspaceProvider';

function QueueRowPlaceholder({ index }: { readonly index: number }): React.ReactElement {
  return (
    <div aria-hidden="true" className="draft-queue-row">
      <span className="draft-queue-index">{String(index + 1)}</span>
      <SkeletonBlock className="size-9 shrink-0 rounded-full" />
      <PlayerLinesPlaceholder />
      <SkeletonBlock className="h-8 w-16 rounded-sm" />
      <SkeletonBlock className="size-8 rounded-sm" />
    </div>
  );
}

export function DraftQueuePanel({ headingEnd, onBrowse, onView }: {
  /** A phone's way back to every player, kept beside the heading in every state. */
  readonly headingEnd?: React.ReactNode;
  readonly onBrowse?: () => void;
  /** Opens a player's analysis from their name. */
  readonly onView?: ((playerId: string) => void) | undefined;
}): React.ReactElement {
  const { players, isLoading } = usePlayerDataQuery();
  const queuedPlayerIds = useDraftView((view) => view.shortlistedPlayerIds);
  const { removePlayerFromQueue } = useQueueActions(players);
  // The queue renders a failure only on a queued player's row; one removed from the queue falls back to the notice.
  const { canDraft, canDraftPlayer, draftPlayer, draftStatus, pickInFlight } = useDraftPlayerAction(queuedPlayerIds);
  const workspace = useWorkspace();
  // A phone row has room for Draft or for the order controls, not both.
  const isPhone = useIsPhone();
  const [editing, setEditing] = React.useState(false);
  const playerById = React.useMemo(
    () => new Map(players.map((player) => [player.id, player])),
    [players]
  );
  const queuedPlayers = queuedPlayerIds.flatMap((playerId) => {
    const player = playerById.get(playerId);
    return player ? [player] : [];
  });

  const phoneHeading = isPhone ? (
    <div className="phone-queue-heading">
      <h2>Your queue</h2>
      {queuedPlayers.length > 0 ? <Button variant="ghost" className="h-11" aria-pressed={editing} onClick={() => { setEditing(!editing); }}>{editing ? 'Done' : 'Edit'}</Button> : null}
      {headingEnd}
    </div>
  ) : null;

  // The queue's length is known before its players' details load.
  if (isLoading && queuedPlayerIds.length > 0) {
    return (
      <div className="draft-queue-list">
        {phoneHeading}
        {queuedPlayerIds.map((playerId, index) => <QueueRowPlaceholder key={playerId} index={index} />)}
      </div>
    );
  }

  if (queuedPlayers.length === 0) {
    return (
      <>
        {phoneHeading}
        <div className="draft-queue-empty">
          <p className="text-sm font-medium">Your queue is empty</p>
          {onBrowse ? <Button variant="outline" size="sm" className="mt-3" onClick={onBrowse}>Browse players</Button> : null}
        </div>
      </>
    );
  }

  return (
    <div className="draft-queue-list">
      {phoneHeading}
      {queuedPlayers.map((player, index) => (
        <div key={player.id} className="draft-queue-row">
          <span className="draft-queue-index">
            {String(index + 1)}
          </span>
          <PlayerHeadshot
            playerId={player.id}
            name={player.name}
            position={player.position}
            className="size-9 shrink-0 rounded-full"
          />
          <div className="min-w-0 flex-1">
            {onView ? <button type="button" className="draft-pool-name phone-queue-view" aria-label={`View analysis for ${player.name}`} onClick={() => { onView(player.id); }}>{player.name}</button>
              : <div className="draft-pool-name">{player.name}</div>}
            <div className="draft-pool-meta">
              <PositionLabel position={player.position} /> {player.team}, {RANKING_LABELS.short} #{String(player.ecrRank)}
            </div>
            {draftStatus?.state === 'failed' && draftStatus.playerId === player.id
              ? <p role="alert" className="mt-1 text-xs font-semibold text-danger">{draftStatus.message}</p>
              : null}
          </div>
          {isPhone && editing ? <>
            <Button variant="ghost" size="icon" className="size-11" aria-label={`Move ${player.name} up in queue`} disabled={index === 0}
              onClick={() => { sendWorkspaceCommand(workspace, 'moveShortlistedPlayer', player.id, -1); }}><ChevronUp className="size-5" aria-hidden="true" /></Button>
            <Button variant="ghost" size="icon" className="size-11" aria-label={`Move ${player.name} down in queue`} disabled={index === queuedPlayers.length - 1}
              onClick={() => { sendWorkspaceCommand(workspace, 'moveShortlistedPlayer', player.id, 1); }}><ChevronDown className="size-5" aria-hidden="true" /></Button>
          </> : <Button
            size="sm"
            className="draft-pill-action pointer-coarse:h-11"
            variant={draftStatus?.state === 'failed' && draftStatus.playerId === player.id ? 'destructive' : 'outline'}
            disabled={pickInFlight || !canDraftPlayer(player)}
            title={canDraft && !canDraftPlayer(player) ? `${player.position} limit reached` : undefined}
            onClick={() => {
              draftPlayer(player);
            }}
          >
            {draftStatus?.playerId === player.id ? draftStatus.state === 'pending' ? 'Saving…' : 'Retry' : 'Draft'}
          </Button>}
          {isPhone && !editing ? null : <Button
            variant="ghost"
            size="icon-sm"
            className={isPhone ? 'size-11 rounded-sm' : 'rounded-sm'}
            aria-label={`Remove ${player.name} from queue`}
            onClick={() => {
              removePlayerFromQueue(player.id);
            }}
          >
            <Trash className="size-4" />
          </Button>}
        </div>
      ))}
    </div>
  );
}
