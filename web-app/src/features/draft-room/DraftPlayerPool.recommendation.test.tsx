// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Recommendation } from '@fantasy-draft/shared/draft';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createDraftStore, type DraftStoreApi } from '@/stores/draftStore';
import { VISUAL_PLAYERS } from '@/visual/VisualApp';
import { WorkspaceTestProvider } from '@/workspace/workspace-test-helpers';
import { DraftDock } from './DraftDock';

const [bestPick, rankedFit] = VISUAL_PLAYERS.slice(0, 2).map((player): Recommendation => ({
  playerId: player.id, playerName: player.name, position: player.position, score: 1, reason: 'trusted ranking',
}));
if (!bestPick || !rankedFit) throw new Error('Fixture needs two players');

const state = vi.hoisted(() => ({ split: true, blocked: false, lens: 'ranked-fit', loading: false }));
vi.mock('@/hooks/usePlayerData', () => ({ usePlayerDataQuery: () => ({ players: VISUAL_PLAYERS, isLoading: false }) }));
vi.mock('./LiveDraftSyncProvider', () => ({ useLiveDraftSync: () => ({ synchronizationState: 'idle' }) }));
vi.mock('@/features/recommendations/DraftDecisionContext', () => ({
  useDraftDecision: () => {
    const recommendations = state.lens === 'ranked-fit' ? [rankedFit, bestPick] : [bestPick, rankedFit];
    return {
      output: { selectedLens: state.lens, selected: recommendations[0], bestPick },
      overall: { recommendations, rankByPlayerId: new Map(recommendations.map((pick, index) => [pick.playerId, index + 1])) },
      isLoading: state.loading, recommendationsBlocked: state.blocked, readiness: null, nextPickAvailabilityById: new Map(),
    };
  },
}));

let container: HTMLDivElement;
let root: Root;
let store: DraftStoreApi;
const onOpenAssistant = vi.fn();

beforeEach(() => {
  Object.assign(state, { split: true, blocked: false, lens: 'ranked-fit', loading: false });
  onOpenAssistant.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(min-width: 80rem)' && state.split, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  // Give the virtualized list a viewport in jsdom.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  store = createDraftStore();
  store.getState().setConfig({ totalTeams: 4, totalRounds: 3, myPickPosition: 1, draftType: 'snake' });
  store.getState().setSessionMode('mock');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function render(): void {
  act(() => {
    root.render(
      <WorkspaceTestProvider store={store}>
        <TooltipProvider>
          <DraftDock expanded onExpandedChange={vi.fn()} onOpenAssistant={onOpenAssistant} />
        </TooltipProvider>
      </WorkspaceTestProvider>
    );
  });
}

const badges = () => container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Recommended player"]');

it.each([true, false])('opens Why for the active recommendation from the player row (split layout %s)', (split) => {
  state.split = split;
  render();
  expect(container.querySelector('.draft-dock')?.classList.contains('is-split')).toBe(split);
  expect(badges()).toHaveLength(1);
  const badge = badges()[0];
  expect(badge?.textContent).toBe('Recommended');
  expect(badge?.closest('.draft-pool-name-line')?.querySelector('.draft-pool-name')?.textContent).toBe(rankedFit.playerName);
  act(() => { badge?.focus(); });
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Fits my roster');
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Highest-ranked player who still fits your roster');
  act(() => { badge?.click(); });
  expect(onOpenAssistant).toHaveBeenCalledWith({ lens: 'why', selectedPlayerId: rankedFit.playerId });
  expect(store.getState().draftHistory).toHaveLength(0);
  expect(store.getState().shortlistedPlayerIds).toHaveLength(0);
});

it('shares the position filter without changing draft settings or treating row clicks as picks', () => {
  window.history.replaceState({ from: 'setup' }, '', `/draft?position=4&poolPosition=${bestPick.position}#players`);
  render();
  expect(container.querySelector('.draft-pool-name')?.textContent).toBe(bestPick.playerName);
  act(() => { container.querySelector<HTMLElement>('[data-player-row]')?.click(); });
  expect(onOpenAssistant).toHaveBeenCalledWith({ lens: 'why', selectedPlayerId: bestPick.playerId });
  expect(store.getState().draftHistory).toHaveLength(0);
  expect(store.getState().shortlistedPlayerIds).toHaveLength(0);
  act(() => { container.querySelector<HTMLButtonElement>('.draft-position-filter[data-position="ALL"]')?.click(); });
  expect(new URLSearchParams(window.location.search).get('position')).toBe('4');
  expect(window.history.state).toEqual({ from: 'setup' });
  expect(window.location.hash).toBe('#players');
  expect(badges()).toHaveLength(1);
  act(() => {
    window.history.replaceState(null, '', `/draft?poolPosition=${bestPick.position}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(badges()).toHaveLength(0);
});

it('keeps the settled pick during a refresh, follows lens changes and never promotes a filtered result', () => {
  state.loading = true;
  render();
  expect(badges()[0]?.ariaLabel).toContain(rankedFit.playerName);
  act(() => { container.querySelector<HTMLButtonElement>(`.draft-position-filter[data-position="${bestPick.position}"]`)?.click(); });
  expect(container.querySelector('.draft-pool-name')?.textContent).toBe(bestPick.playerName);
  expect(badges()).toHaveLength(0);
  state.loading = false;
  state.lens = 'best-pick';
  render();
  expect(badges()[0]?.ariaLabel).toContain(bestPick.playerName);
  state.blocked = true;
  render();
  expect(badges()).toHaveLength(0);
  expect(container.querySelector('.draft-pool-paused')?.textContent).toContain('paused');
});

it('keeps one working Queue and Draft action on the recommended row', () => {
  render();
  const row = badges()[0]?.closest('[data-player-row]');
  const queue = row?.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
  const draft = row?.querySelectorAll<HTMLButtonElement>('button[aria-label^="Draft "]');
  expect(queue).toHaveLength(1);
  expect(draft).toHaveLength(1);
  act(() => { queue?.[0]?.click(); });
  expect(store.getState().shortlistedPlayerIds).toEqual([rankedFit.playerId]);
  act(() => { draft?.[0]?.click(); });
  expect(store.getState().draftHistory.map((pick) => pick.playerId)).toEqual([rankedFit.playerId]);
  expect(badges()).toHaveLength(0);
});

it('gives only the recommended row the primary Draft button; every other row is outline', () => {
  render();
  const drafts = [...container.querySelectorAll<HTMLButtonElement>('[data-player-row] button[aria-label^="Draft "]')];
  expect(drafts.length).toBeGreaterThan(1);
  const primary = drafts.filter((button) => button.dataset.variant === 'default');
  expect(primary).toHaveLength(1);
  expect(primary[0]?.closest('[data-player-row]')?.querySelector('button[aria-label^="Recommended player"]')).not.toBeNull();
  expect(drafts.filter((button) => button !== primary[0]).every((button) => button.dataset.variant === 'outline')).toBe(true);
});

it('labels the availability column with the next pick it estimates', () => {
  render();
  const header = () => [...container.querySelectorAll('[role="columnheader"]')].map((cell) => cell.textContent);
  // 4-team snake from the 1st slot: on the clock at 1.01, so the estimate is for 2.04.
  expect(header()).toContain('At 2.04');
  expect(header().join('|')).not.toContain('Available next pick');
  act(() => { store.getState().markPlayerDrafted(rankedFit.playerId, rankedFit.playerName, rankedFit.position, 0, 'My Team'); });
  // Waiting at 1.02, the next pick is 2.04 still.
  expect(header()).toContain('At 2.04');
});
