import * as React from 'react';
import { Search } from 'lucide-react';
import { DraftIcon } from './DraftIcon';
import type { AppRoute } from '@/lib/app-route';
import { useViewParam } from '@/lib/use-view-param';
import { useTurnStatus } from '@/features/draft-room/DraftTurnBanner';
import { useDraftView } from '@/workspace/useDraftView';

/** The draft room's phone screens, kept in the dock's own `tools` URL key so a link opens the same one. */
export const PHONE_DRAFT_TABS = ['players', 'board', 'queue', 'roster'] as const;
export type PhoneDraftTab = (typeof PHONE_DRAFT_TABS)[number];

export function usePhoneDraftTab(): readonly [PhoneDraftTab, (tab: PhoneDraftTab) => void] {
  return useViewParam<PhoneDraftTab>('tools', 'players', PHONE_DRAFT_TABS);
}

const ITEMS = [
  { id: 'players', label: 'Players', icon: <Search className="size-5" aria-hidden="true" /> },
  { id: 'board', label: 'Board', icon: <DraftIcon name="draft" className="size-5" /> },
  { id: 'assistant', label: 'Assistant', icon: <DraftIcon name="assistant" className="size-5" /> },
  { id: 'queue', label: 'Queue', icon: <DraftIcon name="queue" className="size-5" /> },
  { id: 'roster', label: 'Roster', icon: <DraftIcon name="roster" className="size-5" /> },
] as const;

/** Phone navigation, within thumb reach: every screen of the draft room and the Assistant, one at a time. */
export function PhoneTabBar({ route, onNavigate }: {
  readonly route: AppRoute;
  readonly onNavigate: (route: AppRoute) => void;
}): React.ReactElement {
  const [draftTab, setDraftTab] = usePhoneDraftTab();
  const queued = useDraftView((view) => view.shortlistedPlayerIds.length);
  const complete = useTurnStatus()?.kind === 'complete';
  const current = route === 'assistant' ? 'assistant' : draftTab;
  return (
    <nav className="phone-tabs" aria-label="Primary navigation">
      {ITEMS.map(({ id, label, icon }) => (
        <button key={id} type="button" aria-current={current === id ? 'page' : undefined}
          onClick={() => {
            if (id === 'assistant') { onNavigate('assistant'); return; }
            // The route first: its history entry then carries the new tab.
            if (route !== 'draft') onNavigate('draft');
            setDraftTab(id);
          }}>
          <span className="phone-tab-icon">
            {icon}
            {id === 'queue' && queued > 0 ? <span className="phone-tab-count" aria-hidden="true">{String(queued)}</span> : null}
          </span>
          <span>{id === 'assistant' && complete ? 'Review' : label}</span>
        </button>
      ))}
    </nav>
  );
}
