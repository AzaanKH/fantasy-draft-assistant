// @vitest-environment jsdom
import { asRank } from '@fantasy-draft/shared/units';
import { POSITIONS, type Player, type Position } from '@fantasy-draft/shared/league';
import type { DraftDecisionView } from '@fantasy-draft/shared/draft';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SuggestionActionsProvider } from '@/features/draft-room/SuggestionActionsContext';
import { createDraftMockStore } from '@/stores/draft/draft-fixture';
import { VISUAL_PLAYERS } from '@/visual/VisualApp';
import { WorkspaceTestProvider } from '@/workspace/workspace-test-helpers';
import { AssistantPage } from './AssistantPage';

const mocks = vi.hoisted(() => ({ synchronizationState: 'disconnected' }));

function player(id: string, position: Position, pick: number): Player {
  const base = VISUAL_PLAYERS[0];
  if (!base) throw new Error('Missing player fixture');
  return { ...base, id, name: `Player ${String(pick)}`, position, ecrRank: asRank(pick), projectedPoints: 400 - pick, consensusAdp: pick, byeWeek: 5 + (pick % 9) };
}

const players = [
  ...Array.from({ length: 160 }, (_, index) => player(`player-${String(index + 1)}`, POSITIONS[index % POSITIONS.length] ?? 'WR', index + 1)),
  ...[1, 70, 140].map((pick) => player(`keeper-${String(pick)}`, 'RB', pick)),
];
const empty: DraftDecisionView = { recommendations: [], preferred: null, rankByPlayerId: new Map(), explanationByPlayerId: new Map(), selection: {} as DraftDecisionView['selection'] };

vi.mock('@/features/recommendations/DraftDecisionContext', () => ({
  useDraftDecision: () => ({
    isLoading: false,
    recommendationsBlocked: false,
    recommendationsBlockedByProviderIdentity: false,
    unresolvedProviderPicks: [],
    readiness: null,
    overall: empty,
    byPosition: Object.fromEntries(POSITIONS.map((position) => [position, empty])),
    output: { bestPick: null, bestPlayer: null, decisionDivergenceExplanation: null },
    nextPickAvailabilityById: new Map(),
    setSelectedLens: vi.fn(),
  }),
}));
vi.mock('@/features/draft-room/LiveDraftSyncProvider', () => ({
  useLiveDraftSync: () => ({ connection: null, synchronizationState: mocks.synchronizationState, lastConfirmedPickNumber: 0, viewState: { lastSyncAgeMs: null } }),
}));
vi.mock('@/hooks/usePlayerData', () => ({ usePlayerDataQuery: () => ({ players, seasonRangeById: new Map(), expertRanksById: new Map() }) }));
vi.mock('@/hooks/useTeamNeeds', () => ({ useTeamNeeds: () => ({ needs: [] }) }));
vi.mock('@/hooks/useQueueActions', () => ({ useQueueActions: () => ({ togglePlayerQueued: vi.fn(), removePlayerFromQueue: vi.fn() }) }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  mocks.synchronizationState = 'disconnected';
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

function render(completedPicks: number): void {
  const store = createDraftMockStore(completedPicks);
  act(() => {
    root.render(createElement(WorkspaceTestProvider, { store, children: createElement(TooltipProvider, null,
      createElement(SuggestionActionsProvider, null, createElement(AssistantPage, { onReturnToDraft: vi.fn() }))) }));
  });
}

describe('AssistantPage after the draft', () => {
  it('shows the draft review, not the empty suggestion states, once every pick is in', () => {
    render(140);
    const text = container.textContent;
    expect(container.querySelector('h2')?.textContent).toMatch(/^Your draft, ranked \d+(st|nd|rd|th) of 10$/);
    expect(container.querySelector('.review-grade')?.textContent).toMatch(/^[A-DF][+−]?$/);
    expect(text).toContain('projected starter points');
    expect(container.querySelectorAll('section[aria-label="League"] tbody tr')).toHaveLength(10);
    expect(container.querySelector('section[aria-label="League"] tr[data-mine] th')?.textContent).toBe('You');
    expect(text).not.toContain('No available player fits your roster.');
    expect(text).not.toContain('No available recommendation for this draft state.');
  });

  it('keeps the live Assistant while picks remain', () => {
    render(139);
    expect(container.querySelector('.review')).toBeNull();
  });

  it('shows the review when the provider reports the draft complete', () => {
    mocks.synchronizationState = 'complete';
    render(139);
    expect(container.querySelector('.review')).not.toBeNull();
  });
});
