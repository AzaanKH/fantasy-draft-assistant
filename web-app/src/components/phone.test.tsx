// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DraftQueuePanel } from '@/features/draft-room/DraftQueuePanel';
import { createDraftStore, type DraftStoreApi } from '@/stores/draftStore';
import { VISUAL_PLAYERS } from '@/visual/VisualApp';
import { WorkspaceTestProvider } from '@/workspace/workspace-test-helpers';
import { PhoneQueueToggle, PhoneTabBar } from './PhoneTabBar';
import { BottomSheet } from './ui/sheet';

vi.mock('@/hooks/usePlayerData', () => ({ usePlayerDataQuery: () => ({ players: VISUAL_PLAYERS, isLoading: false }) }));

let root: Root;
let store: DraftStoreApi;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  HTMLElement.prototype.setPointerCapture = vi.fn();
  window.history.replaceState(null, '', '/draft');
  store = createDraftStore();
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => { root.unmount(); });
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const render = (children: ReactElement): void => {
  act(() => { root.render(createElement(WorkspaceTestProvider, { store, children })); });
};
const button = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === name);
  if (!found) throw new Error(`No button "${name}"`);
  return found;
};
const tap = (name: string): void => { act(() => { button(name).click(); }); };

it('opens a draft screen from the Assistant and leads to the review once the draft is complete', () => {
  const onNavigate = vi.fn();
  store.getState().setConfig({ totalTeams: 2, totalRounds: 1, myPickPosition: 1 });
  store.getState().setSessionMode('mock');
  render(createElement(PhoneTabBar, { route: 'assistant', onNavigate }));
  expect(button('Assistant').getAttribute('aria-current')).toBe('page');
  tap('Board');
  expect(onNavigate).toHaveBeenCalledWith('draft');
  expect(window.location.search).toBe('?tools=board');
  VISUAL_PLAYERS.slice(0, 2).forEach((player, index) => {
    act(() => { store.getState().markPlayerDrafted(player.id, player.name, player.position, index, 'Team'); });
  });
  expect(button('Review')).toBeTruthy();
});

it('opens the queue inside Players and goes back from the same button', () => {
  const [first] = VISUAL_PLAYERS;
  if (!first) throw new Error('Missing fixture');
  store.getState().togglePlayerShortlisted(first.id);
  render(createElement('div', null, createElement(PhoneQueueToggle), createElement(PhoneTabBar, { route: 'draft', onNavigate: vi.fn() })));
  tap('Queue, 1 player');
  expect(window.location.search).toBe('?tools=queue');
  expect(button('Queue, 1 player').getAttribute('aria-pressed')).toBe('true');
  expect(button('Players').getAttribute('aria-current')).toBe('page');
  tap('Queue, 1 player');
  expect(button('Queue, 1 player').getAttribute('aria-pressed')).toBe('false');
});

it('swaps Draft for the order controls while the queue is edited', () => {
  const [first, second] = VISUAL_PLAYERS;
  if (!first || !second) throw new Error('Missing fixture');
  store.getState().togglePlayerShortlisted(first.id);
  store.getState().togglePlayerShortlisted(second.id);
  const onView = vi.fn();
  render(createElement(DraftQueuePanel, { onView }));
  expect(button('Draft')).toBeTruthy();
  tap(`View analysis for ${first.name}`);
  expect(onView).toHaveBeenCalledWith(first.id);
  tap('Edit');
  expect(() => button('Draft')).toThrow();
  expect(button(`Move ${first.name} up in queue`).disabled).toBe(true);
  tap(`Move ${first.name} down in queue`);
  expect(store.getState().shortlistedPlayerIds).toEqual([second.id, first.id]);
  tap(`Remove ${first.name} from queue`);
  expect(store.getState().shortlistedPlayerIds).toEqual([second.id]);
});

it.each([
  { gesture: 'a long pull', to: 150, held: 0, closes: true },
  { gesture: 'a flick', to: 50, held: 0, closes: true },
  { gesture: 'a flick held still before lifting', to: 50, held: 200, closes: false },
])('closes the sheet after $gesture: $closes', ({ to, held, closes }) => {
  const onClose = vi.fn();
  render(createElement(BottomSheet, { open: true, title: 'Player analysis', closeLabel: 'Close analysis', onClose, children: 'Body' }));
  const bar = document.querySelector('.bottom-sheet-bar');
  const send = (type: string, clientY: number, timeStamp: number): void => {
    const event = new MouseEvent(type, { bubbles: true, clientY });
    Object.defineProperties(event, { pointerId: { value: 1 }, timeStamp: { value: timeStamp } });
    act(() => { bar?.dispatchEvent(event); });
  };
  send('pointerdown', 0, 1000);
  send('pointermove', to, 1040);
  send('pointerup', to, 1040 + held);
  expect(onClose).toHaveBeenCalledTimes(closes ? 1 : 0);
});
