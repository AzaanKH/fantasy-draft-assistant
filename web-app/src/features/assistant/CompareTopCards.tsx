import * as React from 'react';
import type { Recommendation } from '@fantasy-draft/shared/draft';
import { formatSignedNumber } from '@fantasy-draft/shared/draft';
import { Check, ListPlus, X } from 'lucide-react';
import { RangeBar } from '@/components/RangeBar';
import { Button } from '@/components/ui/button';
import { useDraftPlayerAction } from '@/hooks/useDraftPlayerAction';
import { formatAvailabilityPercent, getNextPickAvailability } from '@/lib/next-pick-availability';
import { expertRankText, rangeScale } from '@/lib/season-range';
import { useAssistantData } from './AssistantDataContext';
import { heroValueOverReplacement, shortPlayerName } from './decision-hero';

export const COMPARE_CARD_COUNT = 4;

/**
 * "Compare top 4": the call and the next options as value cards, in place of the option list. Every card has the same
 * rows in the same order, and every range sits on one scale so the bars compare. Only the call's card can Draft (a
 * mock on your turn, like the call itself); the others, and every card in a companion or recorded draft, Queue.
 */
export const CompareTopCards = React.forwardRef<HTMLHeadingElement, {
  readonly recommendations: readonly Recommendation[];
  readonly callId: string | undefined;
  readonly onClose: () => void;
}>(function CompareTopCards({ recommendations, callId, onClose }, headingRef): React.ReactElement {
  const { playerById, seasonRangeById, expertRanksById, availabilityById, finalPick, nextPickLabel, queuedSet, onQueue, mode } = useAssistantData();
  const { canDraft, canDraftPlayer, draftPlayer, draftStatus, pickInFlight } = useDraftPlayerAction([]);
  // The call first, then the options in order: the same four the call and the option list show.
  const cards = [...recommendations.filter((card) => card.playerId === callId), ...recommendations.filter((card) => card.playerId !== callId)]
    .slice(0, COMPARE_CARD_COUNT);
  const scale = rangeScale(cards.flatMap((card) => seasonRangeById.get(card.playerId) ?? []));
  const names = cards.map((card) => card.playerName);
  return (
    <section id="cmp" className="cmp" aria-labelledby="cmp-heading"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        onClose();
      }}>
      <div className="rec-section-heading">
        <h2 id="cmp-heading" ref={headingRef} tabIndex={-1}>Compare top {cards.length}</h2>
        <Button variant="ghost" size="sm" className="ml-auto" aria-keyshortcuts="Escape" onClick={onClose}>
          <X className="size-4" aria-hidden="true" /> Close
        </Button>
      </div>
      <ul className="cmp-cards">
        {cards.map((card) => {
          const player = playerById.get(card.playerId);
          const range = seasonRangeById.get(card.playerId);
          const experts = expertRankText(expertRanksById.get(card.playerId));
          const availability = finalPick ? null : availabilityById.get(card.playerId) ?? getNextPickAvailability(card.diagnostics);
          const vor = heroValueOverReplacement(card);
          const tier = card.diagnostics?.tier ?? player?.tier;
          const queued = queuedSet.has(card.playerId);
          const status = draftStatus?.playerId === card.playerId ? draftStatus.state : undefined;
          const drafts = card.playerId === callId && mode === 'mock' && player !== undefined && canDraft && canDraftPlayer(player);
          return (
            <li key={card.playerId} className="cmp-card">
              <h3>{card.playerName}</h3>
              <p className="text-muted-foreground">{[player?.team, card.position, player?.byeWeek ? `Bye ${String(player.byeWeek)}` : null].filter(Boolean).join(' · ')}</p>
              <p className="cmp-tier">{tier ? `Tier ${String(tier)} ${card.position}` : card.position}</p>
              <dl>
                <div><dt>{availability ? `At ${nextPickLabel ?? 'next pick'}` : 'Next pick'}</dt><dd>{availability ? formatAvailabilityPercent(availability) : 'Final pick'}</dd></div>
                <div>
                  <dt>Range</dt><dd>{range ? `${String(Math.round(range.floor))}–${String(Math.round(range.ceiling))}` : '—'}</dd>
                  {range && scale ? <RangeBar range={range} scale={scale} mini /> : null}
                </div>
                <div><dt>Over fill-in</dt><dd>{vor === undefined ? '—' : formatSignedNumber(Math.round(vor))}</dd></div>
                <div><dt>Experts avg</dt><dd>{experts?.average ?? '—'}</dd></div>
              </dl>
              {drafts ? (
                <Button disabled={pickInFlight} variant={status === 'failed' ? 'destructive' : 'default'} aria-busy={status === 'pending' || undefined}
                  onClick={() => { draftPlayer(player); }}>
                  {status === 'pending' ? 'Saving…' : status === 'failed' ? 'Retry draft' : `Draft ${shortPlayerName(card.playerName, card.position, names)}`}
                </Button>
              ) : (
                <Button variant="outline" aria-pressed={queued} aria-label={`${queued ? 'Remove' : 'Add'} ${card.playerName} ${queued ? 'from' : 'to'} queue`}
                  onClick={() => { onQueue(card.playerId); }}>
                  {queued ? <Check className="size-4" aria-hidden="true" /> : <ListPlus className="size-4" aria-hidden="true" />} {queued ? 'Queued' : 'Queue'}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
});
