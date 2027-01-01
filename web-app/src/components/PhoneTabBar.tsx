import * as React from 'react';
import { DraftIcon } from './DraftIcon';
import type { AppRoute } from '@/lib/app-route';
import { useViewParam } from '@/lib/use-view-param';
import { useTurnStatus } from '@/features/draft-room/DraftTurnBanner';

/** The lists in the phone's draft panel, kept in the dock's own `tools` URL key so a link opens the same one. */
export const PHONE_DRAFT_TABS = ['players', 'queue', 'roster'] as const;
export type PhoneDraftTab = (typeof PHONE_DRAFT_TABS)[number];

export function usePhoneDraftTab(): readonly [PhoneDraftTab, (tab: PhoneDraftTab) => void] {
  return useViewParam<PhoneDraftTab>('tools', 'players', PHONE_DRAFT_TABS);
}

/** Phone navigation, within thumb reach: the draft room, and the advice. */
export function PhoneTabBar({ route, onNavigate }: {
  readonly route: AppRoute;
  readonly onNavigate: (route: AppRoute) => void;
}): React.ReactElement {
  const complete = useTurnStatus()?.kind === 'complete';
  const tab = (id: 'draft' | 'assistant', label: string): React.ReactElement => (
    <button type="button" aria-current={route === id ? 'page' : undefined} onClick={() => { if (route !== id) onNavigate(id); }}>
      <DraftIcon name={id} className="size-5" />
      <span>{label}</span>
    </button>
  );
  return (
    <nav className="phone-tabs" aria-label="Primary navigation">
      {tab('draft', 'Draft')}
      {tab('assistant', complete ? 'Review' : 'Assistant')}
    </nav>
  );
}
