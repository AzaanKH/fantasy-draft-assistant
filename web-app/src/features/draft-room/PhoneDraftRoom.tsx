import * as React from 'react';
import { flushSync } from 'react-dom';
import { Search, X } from 'lucide-react';
import { PHONE_DRAFT_TABS, usePhoneDraftTab, type PhoneDraftTab } from '@/components/PhoneTabBar';
import type { AssistantNavigationTarget } from '@/features/assistant/assistant-navigation';
import { useViewParam } from '@/lib/use-view-param';
import { useDraftState } from '@/workspace/WorkspaceProvider';
import { useDraftView } from '@/workspace/useDraftView';
import { DraftBoard } from './DraftBoard';
import { DraftPlayerPool } from './DraftPlayerPool';
import { DraftQueuePanel } from './DraftQueuePanel';
import { DraftRosterPanel } from './DraftRosterPanel';
import { nextPanelStop, type PanelStop } from './phone-panel';

const TAB_LABELS: Record<PhoneDraftTab, string> = { players: 'Players', queue: 'Queue', roster: 'Roster' };
/** A finger must travel this far before a press on the bar becomes a drag instead of a tap. */
const DRAG_SLOP = 6;
/** Just past --motion-duration-layout: the board and the list take their resting heights once the panel has arrived. */
const SETTLE_MS = 240;

/** Kept while the Assistant is open, so coming back finds the panel where it was left. */
let lastStop: PanelStop = 'split';

/** A phone's draft room: the board, and over its lower part a panel of players, queue and roster that drags up or down. */
export function PhoneDraftRoom({ onOpenAssistant, roundWindowSize }: {
  readonly onOpenAssistant: (target: AssistantNavigationTarget) => void;
  readonly roundWindowSize?: number | undefined;
}): React.ReactElement {
  const [tab, setTab] = usePhoneDraftTab();
  const [query, setQuery] = useViewParam<string>('q', '');
  // The field replaces the filters, so a search always covers every position.
  const [, setPosition] = useViewParam<string>('poolPosition', 'ALL');
  const [searchOpen, setSearchOpen] = React.useState(query !== '');
  const [stop, setStopState] = React.useState<PanelStop>(lastStop);
  const queued = useDraftView((view) => view.shortlistedPlayerIds.length);
  const totalPicks = useDraftState((state) => state.config.totalTeams * state.config.totalRounds);
  // Once every pick is made the Assistant is the review, so queued names have no analysis to open.
  const draftOver = useDraftView((view) => view.currentPick > totalPicks);
  const roomRef = React.useRef<HTMLDivElement>(null);
  const stopBeforeSearch = React.useRef<PanelStop>('split');
  const splitRef = React.useRef<HTMLDivElement>(null);
  const barRef = React.useRef<HTMLDivElement>(null);
  const settle = React.useRef(0);
  const dragListeners = React.useRef<AbortController | null>(null);
  const suppressClick = React.useRef(false);

  React.useEffect(() => () => { window.clearTimeout(settle.current); dragListeners.current?.abort(); }, []);

  /** While the panel travels, the board and the list are laid out at full height, so neither shows a gap. */
  const travel = (): void => {
    window.clearTimeout(settle.current);
    roomRef.current?.setAttribute('data-moving', '');
  };
  const setStop = (next: PanelStop): void => {
    travel();
    roomRef.current?.style.removeProperty('--panel-top');
    settle.current = window.setTimeout(() => { roomRef.current?.removeAttribute('data-moving'); }, SETTLE_MS);
    lastStop = next;
    setStopState(next);
  };
  const stopTops = (): Record<PanelStop, number> => {
    const height = roomRef.current?.clientHeight ?? 0;
    return { list: 0, split: splitRef.current?.offsetHeight ?? 0, board: height - (barRef.current?.offsetHeight ?? 0) };
  };

  const openTab = (next: PhoneDraftTab): void => {
    setTab(next);
    if (stop === 'board') setStop('split');
  };
  const closeSearch = (): void => {
    flushSync(() => { setQuery(''); setSearchOpen(false); if (stop === 'list') setStop(stopBeforeSearch.current); });
    roomRef.current?.querySelector<HTMLElement>('.draft-position-filters button')?.focus({ preventScroll: true });
  };
  const openSearch = (): void => {
    stopBeforeSearch.current = stop;
    // iOS only raises the keyboard for a focus inside the tap itself, so the field must exist before this returns.
    flushSync(() => { setPosition('ALL'); setSearchOpen(true); setStop('list'); });
    roomRef.current?.querySelector<HTMLInputElement>('.draft-search-input')?.focus({ preventScroll: true });
  };

  const startDrag = (event: React.PointerEvent): void => {
    if (event.button !== 0) return;
    suppressClick.current = false;
    dragListeners.current?.abort();
    const listeners = new AbortController();
    dragListeners.current = listeners;
    const { pointerId, clientY: startY } = event;
    const startTop = stopTops()[stop];
    let moved = false;
    let top = startTop;
    let velocity = 0;
    let lastY = startY;
    let lastAt = event.timeStamp;
    const move = (next: PointerEvent): void => {
      if (next.pointerId !== pointerId) return;
      if (!moved) {
        if (Math.abs(next.clientY - startY) < DRAG_SLOP) return;
        moved = true;
        suppressClick.current = true;
        travel();
        roomRef.current?.setAttribute('data-dragging', '');
      }
      velocity = (next.clientY - lastY) / Math.max(1, next.timeStamp - lastAt);
      lastY = next.clientY;
      lastAt = next.timeStamp;
      top = Math.min(stopTops().board, Math.max(0, startTop + next.clientY - startY));
      roomRef.current?.style.setProperty('--panel-top', `${String(top)}px`);
    };
    const end = (next: PointerEvent): void => {
      if (next.pointerId !== pointerId) return;
      listeners.abort();
      roomRef.current?.removeAttribute('data-dragging');
      if (!moved) return;
      setStop(next.type === 'pointerup' ? nextPanelStop({ tops: stopTops(), startTop, top, velocity, heldMs: next.timeStamp - lastAt }) : stop);
    };
    // On the window: a fast mouse leaves the bar between two moves, and capturing it would take the tabs' clicks.
    window.addEventListener('pointermove', move, { signal: listeners.signal });
    window.addEventListener('pointerup', end, { signal: listeners.signal });
    window.addEventListener('pointercancel', end, { signal: listeners.signal });
  };

  return (
    <div ref={roomRef} className="phone-room" data-panel={stop}>
      {/* As tall as the split board: the stylesheet decides that height, and dragging reads it here. */}
      <div ref={splitRef} className="phone-split-probe" aria-hidden="true" />
      <div className="phone-room-board" inert={stop === 'list'}><DraftBoard fillsSpace roundWindowSize={roundWindowSize} /></div>
      <section className="draft-dock phone-panel" aria-label="Draft tools" data-focus-return="">
        <div ref={barRef} className="phone-panel-bar"
          onPointerDown={startDrag}
          onClickCapture={(event) => {
            // A drag that began on a tab ends with a click on it; only a tap should switch.
            if (!suppressClick.current) return;
            suppressClick.current = false;
            event.stopPropagation();
            event.preventDefault();
          }}>
          <button type="button" className="phone-panel-grip" aria-label={stop === 'list' ? 'Show the board' : stop === 'split' ? 'Hide the board' : 'Show the list'}
            onClick={() => { setStop(stop === 'split' ? 'list' : 'split'); }}
            onKeyDown={(event) => {
              const next = event.key === 'ArrowUp' ? stop === 'board' ? 'split' : 'list' : event.key === 'ArrowDown' ? stop === 'list' ? 'split' : 'board' : null;
              if (next === null) return;
              event.preventDefault();
              if (next !== stop) setStop(next);
            }} />
          <div className="phone-panel-tabs" role="group" aria-label="Show">
            {PHONE_DRAFT_TABS.map((id) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => { openTab(id); }}>
                <span>{TAB_LABELS[id]}{id === 'queue' && queued > 0 ? ` ${String(queued)}` : ''}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="phone-panel-body" inert={stop === 'board'} data-search={searchOpen || undefined}>
          <div className={tab === 'players' ? 'draft-dock-panel is-pool' : 'draft-dock-panel'}>
            {tab === 'players' ? <DraftPlayerPool onOpenAssistant={onOpenAssistant}
              filtersStart={<button type="button" className="draft-position-filter" aria-label="Search players" onClick={openSearch}><Search className="size-5" aria-hidden="true" /></button>}
              toolbarEnd={searchOpen ? <button type="button" className="draft-position-filter" aria-label="Close search" onClick={closeSearch}><X className="size-5" aria-hidden="true" /></button> : undefined} />
              : tab === 'queue' ? <DraftQueuePanel onBrowse={() => { setTab('players'); }} onView={draftOver ? undefined : (playerId) => { onOpenAssistant({ lens: 'why', selectedPlayerId: playerId }); }} />
                : <DraftRosterPanel />}
          </div>
        </div>
      </section>
    </div>
  );
}
