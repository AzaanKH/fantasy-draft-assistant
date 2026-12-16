// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDraftStore, type DraftStoreApi } from '@/stores/draftStore';
import { WorkspaceTestProvider } from '@/workspace/workspace-test-helpers';
import { VISUAL_PLAYERS } from '@/visual/VisualApp';
import { DraftBoard } from './DraftBoard';

vi.mock('@/hooks/usePlayerData', () => ({ usePlayerDataQuery: () => ({ players: VISUAL_PLAYERS, isLoading: false }) }));

const motion = vi.hoisted(() => ({ reduce: false }));
let container: HTMLDivElement;
let root: Root;
let store: DraftStoreApi;

beforeEach(() => {
  motion.reduce = false;
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion') ? motion.reduce : true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  store = createDraftStore();
  store.getState().setConfig({ totalTeams: 4, totalRounds: 3, myPickPosition: 2, draftType: 'snake' });
  store.getState().setSessionMode('mock');
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function render(): void {
  act(() => { root.render(createElement(WorkspaceTestProvider, { store, children: createElement(DraftBoard) })); });
}
function draft(index: number, teamIndex: number): void {
  const player = VISUAL_PLAYERS[index];
  if (!player) throw new Error('Missing fixture player');
  act(() => { store.getState().markPlayerDrafted(player.id, player.name, player.position, teamIndex, `Team ${String(teamIndex + 1)}`); });
}
const landing = () => [...container.querySelectorAll('.board-filled-pick.is-landing')];
const chip = () => container.querySelector('.board-current-pick');

it('does not animate picks already in the history on first render', () => {
  draft(0, 0);
  draft(1, 1);
  render();
  expect(container.querySelectorAll('.board-filled-pick')).toHaveLength(2);
  expect(landing()).toHaveLength(0);
});

it('wipes in only the pick that just landed, then drops the class', () => {
  draft(0, 0);
  render();
  draft(1, 1);
  expect(landing()).toHaveLength(1);
  expect(landing()[0]?.closest('.board-slot')?.getAttribute('aria-label')).toContain('Pick 1.02');
  act(() => { vi.advanceTimersByTime(250); });
  expect(landing()).toHaveLength(0);
});

it('does not animate a landing pick under reduced motion', () => {
  motion.reduce = true;
  render();
  draft(0, 0);
  expect(container.querySelectorAll('.board-filled-pick')).toHaveLength(1);
  expect(landing()).toHaveLength(0);
});

it('names the pick in a neutral chip on your turn; the on-the-clock cell carries the turn', () => {
  draft(0, 0);
  render();
  expect(chip()?.textContent).toBe('Pick 1.02');
  expect(chip()?.className).not.toContain('is-your-turn');
  expect(container.querySelector('.board-slot.is-on-clock')?.textContent).toContain('Your turn');
  expect(container.querySelector('.board-round.is-active-round')?.textContent).toBe('R1');
});
