// @vitest-environment jsdom
import { asRank } from '@fantasy-draft/shared/units';
import { POSITIONS, type Player, type Position } from '@fantasy-draft/shared/league';
import { createSlotSequence, type DraftDecisionView } from '@fantasy-draft/shared/draft';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SuggestionActionsProvider } from '@/features/draft-room/SuggestionActionsContext';
import { createDraftMockStore, draftMockFormat } from '@/stores/draft/draft-fixture';
import { VISUAL_PLAYERS } from '@/visual/VisualApp';
import { WorkspaceTestProvider } from '@/workspace/workspace-test-helpers';
import { AssistantPage } from './AssistantPage';

const mocks = vi.hoisted(() => ({ synchronizationState: 'disconnected', zeroKickers: false, onlyKnownBye: null as string | null }));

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
vi.mock('@/hooks/usePlayerData', () => ({ usePlayerDataQuery: () => ({ players: mocks.onlyKnownBye !== null ? players.map((item) => (item.id === mocks.onlyKnownBye ? item : { ...item, byeWeek: 0 })) : mocks.zeroKickers ? players.map((item) => (item.position === 'K' ? { ...item, projectedPoints: 0 } : item)) : players, seasonRangeById: new Map(), expertRanksById: new Map() }) }));
vi.mock('@/hooks/useTeamNeeds', () => ({ useTeamNeeds: () => ({ needs: [] }) }));
vi.mock('@/hooks/useQueueActions', () => ({ useQueueActions: () => ({ togglePlayerQueued: vi.fn(), removePlayerFromQueue: vi.fn() }) }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  mocks.synchronizationState = 'disconnected';
  mocks.zeroKickers = false;
  mocks.onlyKnownBye = null;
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
  renderStore(createDraftMockStore(completedPicks));
}

function renderStore(store: ReturnType<typeof createDraftMockStore>): void {
  act(() => {
    root.render(createElement(WorkspaceTestProvider, { store, children: createElement(TooltipProvider, null,
      createElement(SuggestionActionsProvider, null, createElement(AssistantPage, { onReturnToDraft: vi.fn() }))) }));
  });
}

const $ = (selector: string): HTMLElement => {
  const element = container.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
};
const click = (element: Element): void => { act(() => { (element as HTMLElement).click(); }); };
const key = (element: Element, name: string): void => {
  act(() => { element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })); });
};
const selectedTab = (): string | null | undefined => container.querySelector('[role=tab][aria-selected=true]')?.textContent;

describe('AssistantPage after the draft', () => {
  it('shows the draft review, not the empty suggestion states, once every pick is in', () => {
    render(140);
    const text = container.textContent;
    expect(container.querySelector('h2')?.textContent).toMatch(/^Your draft, ranked \d+(st|nd|rd|th) of 10$/);
    expect(container.querySelector('.review-grade')?.textContent).toMatch(/^[A-DF][+−]?$/);
    expect(text).toContain('projected starter points');
    expect([...container.querySelectorAll('[role=tab]')].map((tab) => tab.textContent)).toEqual(['Overview', 'Picks', 'League']);
    expect(selectedTab()).toBe('Overview');
    expect(text).not.toContain('No available player fits your roster.');
    expect(text).not.toContain('No available recommendation for this draft state.');
  });

  it('switches tabs by click and by arrow keys, moving focus with the selection', () => {
    render(140);
    click($('#review-tab-picks'));
    expect(selectedTab()).toBe('Picks');
    expect($('#review-panel').getAttribute('aria-labelledby')).toBe('review-tab-picks');
    const picks = $('#review-tab-picks');
    picks.focus();
    key(picks, 'ArrowRight');
    expect(selectedTab()).toBe('League');
    expect(document.activeElement?.id).toBe('review-tab-league');
    key($('#review-tab-league'), 'ArrowRight');
    expect(selectedTab()).toBe('Overview');
    key($('#review-tab-overview'), 'End');
    expect(selectedTab()).toBe('League');
    key($('#review-tab-league'), 'Home');
    expect(selectedTab()).toBe('Overview');
    expect([...container.querySelectorAll('[role=tab]')].map((tab) => tab.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });

  it('opens the starter bye grid from a closed toggle', () => {
    render(140);
    const toggle = $('button[aria-controls=review-byes]');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('table[aria-label="Starters on bye by week"]')).toBeNull();
    click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelectorAll('table[aria-label="Starters on bye by week"] tbody tr').length).toBeGreaterThan(1);
  });

  it('claims no clear bye weeks while a starter’s bye is unknown', () => {
    mocks.onlyKnownBye = 'player-5';
    render(140);
    click($('button[aria-controls=review-byes]'));
    const text = $('#review-byes').textContent;
    expect(text).toContain('bye unknown');
    expect(text).toContain('No two known starter byes share a week.');
    expect(text).not.toContain('No week has two starters on bye.');
  });

  it('expands a position row into my starters and the best other team', () => {
    render(140);
    const toggle = $('button.review-strip');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const panel = $(`#${toggle.getAttribute('aria-controls') ?? ''}`);
    expect(panel.textContent).toMatch(/starters: /);
    expect(panel.textContent).toMatch(/Best other team: Team \d+, [\d,]+ points\./);
    // Every team's points are in the expansion, since the bars are hover-only decoration.
    expect(panel.textContent).toMatch(/Every team: ((You|Team \d+) [\d,]+( · )?){10}$/);
    const bars = toggle.querySelectorAll('.review-bars [data-tip]');
    expect(bars.length).toBe(10);
    expect(bars[0]?.getAttribute('data-tip')).toMatch(/^(You|Team \d+): [\d,]+ points$/);
    // The bars hold nothing focusable, so the row stays one valid button.
    expect(toggle.querySelectorAll('button, [tabindex]')).toHaveLength(0);
  });

  it('toggles a position row from a click anywhere on it, bars included', () => {
    render(140);
    const toggle = $('button.review-strip');
    click(toggle.querySelector('.review-bars [data-tip] i') as Element);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    click(toggle.querySelector('.review-letter') as Element);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps focus on a late pick row and shows its detail right under it, without scrolling away', () => {
    render(140);
    click($('#review-tab-picks'));
    const row = [...container.querySelectorAll<HTMLButtonElement>('section[aria-label="All your picks"] .review-row')].at(-1);
    if (!row) throw new Error('Missing pick row');
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    row.focus();
    click(row);
    expect(document.activeElement).toBe(row);
    // Only ever nudged into view past the sticky header, never scrolled to the top.
    expect(scroll.mock.contexts).toEqual([row]);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    const inline = row.nextElementSibling;
    expect(inline?.classList.contains('review-detail-inline')).toBe(true);
    expect(inline?.textContent).toContain(`Pick ${row.firstElementChild?.textContent ?? 'missing'}`);
    // Only the list the row came from repeats the detail; a timeline selection drops it.
    expect(container.querySelectorAll('.review-detail-inline')).toHaveLength(1);
    click($('.review-dot'));
    expect(container.querySelectorAll('.review-detail-inline')).toHaveLength(0);
  });

  it('keeps focus on each row selected in turn and shows one copy of the detail per layout', () => {
    render(140);
    click($('#review-tab-picks'));
    const rows = [...container.querySelectorAll<HTMLButtonElement>('section[aria-label="All your picks"] .review-row')];
    const aside = $('aside[aria-label="Pick detail"]');
    for (const row of [rows[11], rows[12], rows[0], rows[1]]) {
      if (!row) throw new Error('Missing pick row');
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      row.focus();
      click(row);
      expect(document.activeElement).toBe(row);
      expect(scroll.mock.contexts).toEqual([row]);
      expect(container.querySelectorAll('.review-detail-inline')).toHaveLength(1);
      // Narrow layouts hide the side copy while a row shows its own; wide layouts hide the inline one.
      expect(aside.dataset.inline).toBe('true');
    }
    click($('.review-dot'));
    expect(aside.dataset.inline).toBeUndefined();
  });

  it('shows a pick’s detail when a list row or a timeline dot is selected, keyboard included', () => {
    render(140);
    click($('#review-tab-picks'));
    const rows = [...container.querySelectorAll<HTMLButtonElement>('section[aria-label="All your picks"] .review-row')];
    expect(rows).toHaveLength(14);
    const row = rows[3];
    if (!row) throw new Error('Missing pick row');
    click(row);
    expect(row.getAttribute('aria-pressed')).toBe('true');
    const label = row.firstElementChild?.textContent ?? '';
    const detail = $('aside[aria-label="Pick detail"]');
    expect(detail.textContent).toContain(`Pick ${label}`);
    expect(detail.textContent).toContain(row.querySelector('.review-name')?.textContent.trim() ?? 'missing');
    expect(detail.textContent).toMatch(/Projected[\d,]+ points/);

    const dots = [...container.querySelectorAll<HTMLButtonElement>('.review-dot')];
    expect(dots.length).toBeGreaterThan(1);
    click(dots[0] as HTMLButtonElement);
    expect(dots[0]?.getAttribute('aria-pressed')).toBe('true');
    (dots[0] as HTMLButtonElement).focus();
    key(dots[0] as HTMLButtonElement, 'ArrowRight');
    expect(document.activeElement).toBe(dots[1]);
    expect(dots[1]?.getAttribute('aria-pressed')).toBe('true');
    expect(detail.textContent).toContain(`Pick ${dots[1]?.getAttribute('aria-label')?.split(' ')[0] ?? 'missing'}`);
  });

  it('states the one-point threshold when nobody missed cleared it', () => {
    // Every fixture player is worth the same over a fill-in starter.
    render(140);
    click($('#review-tab-picks'));
    const row = [...container.querySelectorAll<HTMLButtonElement>('section[aria-label="All your picks"] .review-row')]
      .find((item) => item.querySelector('.review-name')?.textContent.startsWith('TE'));
    if (!row) throw new Error('Missing TE pick');
    click(row);
    expect($('aside[aria-label="Pick detail"]').textContent).toContain('Nobody you missed was worth a full point more over a fill-in starter.');
  });

  it('compares my starters with any team from the League tab', () => {
    render(140);
    click($('#review-tab-league'));
    const rows = [...container.querySelectorAll<HTMLButtonElement>('.review-standing')];
    expect(rows).toHaveLength(10);
    const mine = rows.find((row) => row.dataset.mine !== undefined);
    expect(mine?.querySelector('.review-name')?.textContent).toBe('You');
    const other = rows.filter((row) => row !== mine).at(-1);
    if (!other) throw new Error('Missing team row');
    click(other);
    const name = other.querySelector('.review-name')?.textContent ?? '';
    expect(other.getAttribute('aria-pressed')).toBe('true');
    const compare = $('section[aria-label="Team comparison"]');
    expect(compare.querySelector('h3')?.textContent).toBe(`You vs ${name}`);
    expect([...compare.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['Slot', 'You', name]);
    expect(container.querySelectorAll('table[aria-label="Projected starter points by team and position"] tbody tr')).toHaveLength(10);
    expect(container.querySelector('table[aria-label="Projected starter points by team and position"] tr[data-mine] th')?.textContent).toBe('You');
  });

  it('keeps a position every team ties on as a No projection column in slot order', () => {
    mocks.zeroKickers = true;
    render(140);
    click($('#review-tab-league'));
    const table = $('table[aria-label="Projected starter points by team and position"]');
    const headers = [...table.querySelectorAll('thead th')].map((cell) => cell.textContent);
    expect(headers.at(-2)).toBe('K');
    expect(headers.at(-1)).toBe('Total');
    const index = headers.indexOf('K');
    const cells = [...table.querySelectorAll('tbody tr')].map((row) => row.children[index]?.textContent);
    expect(cells).toHaveLength(10);
    expect(cells.every((text) => text === 'No projection—')).toBe(true);
  });

  it('never shows two differently ranked teams with the same standing total', () => {
    render(140);
    click($('#review-tab-league'));
    const totals = [...container.querySelectorAll('.review-standing')].map((row) => row.lastElementChild?.textContent);
    expect(totals).toHaveLength(10);
    expect(new Set(totals).size).toBe(10);
    expect(container.querySelector('.review-standing svg')).toBeNull();
  });

  it('keeps the live Assistant while picks remain', () => {
    render(139);
    expect(container.querySelector('.review')).toBeNull();
  });

  it('shows the review when the provider reports the live draft complete', () => {
    mocks.synchronizationState = 'complete';
    const store = createDraftMockStore(139);
    store.getState().setSessionMode('live');
    renderStore(store);
    expect(container.querySelector('.review')).not.toBeNull();
  });

  it('keeps advising in an unfinished mock while a finished live draft stays connected', () => {
    mocks.synchronizationState = 'complete';
    render(139);
    expect(container.querySelector('.review')).toBeNull();
  });

  it('treats a keeper as kept when the provider drafts him in another round than configured', () => {
    const store = createDraftMockStore(0);
    store.getState().setConfig({ myPickPosition: 10 });
    store.getState().setSessionMode('live');
    // Team 10 keeps keeper-70 (configured at 7.10, ADP 70); the provider has him at 3.10, 40 picks before his ADP.
    const order = createSlotSequence(draftMockFormat);
    store.getState().reconcileSyncedPicks(order.slots.map(({ pick, teamIndex }) => ({
      pickNumber: pick, playerId: pick === 30 ? 'keeper-70' : `player-${String(pick)}`, playerName: `Player ${String(pick)}`,
      position: pick === 30 ? 'RB' : POSITIONS[(pick - 1) % POSITIONS.length] ?? 'WR', teamIndex, teamName: `Team ${String(teamIndex + 1)}`, isMyPick: teamIndex === 9,
    })), 141);
    renderStore(store);
    click($('#review-tab-picks'));
    // Every list he appears in shows him as a keeper with no ADP gap, so he is no reach.
    const rows = [...container.querySelectorAll('.review-row')].map((row) => row.textContent).filter((text) => text.startsWith('3.10'));
    expect(rows).toEqual([expect.stringMatching(/Keeper$/)]);
  });
});
