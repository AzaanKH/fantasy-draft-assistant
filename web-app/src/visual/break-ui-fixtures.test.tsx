// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VisualApp, VISUAL_NOW, VISUAL_PLAYERS, createVisualDraftStore } from '@/visual/VisualApp';
import { BREAK_UI_DATASETS, getBreakUiDataset, seedBreakUiData } from './break-ui-fixtures';
import { breakUiHref } from './BreakUiToggle';
import { MISSING_SELECTION_NOTICE } from '@/features/assistant/assistant-navigation';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  vi.stubGlobal('scrollTo', vi.fn());
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
  window.history.replaceState(null, '', '/');
});

function renderVisual(url: string): HTMLElement {
  window.history.replaceState(null, '', url);
  act(() => { root.render(createElement(VisualApp, { key: url })); });
  return container;
}

describe('break-UI datasets', () => {
  it('reads the dataset from ?data= and keeps the toggle off without it', () => {
    expect(getBreakUiDataset('')).toBeNull();
    expect(getBreakUiDataset('?data=worst')).toBe('worst');
    expect(getBreakUiDataset('?data=nonsense')).toBe('demo');
    expect(breakUiHref({ pathname: '/__visual/assistant', search: '?state=why&data=demo', hash: '' }, 'huge')).toBe('/__visual/assistant?state=why&data=huge');
    expect(renderVisual('/__visual/assistant?state=why').querySelector('[data-break-ui-toggle]')).toBeNull();
  });

  it('seeds each dataset through the store and catalog, with the realistic worst cases', () => {
    const worstStore = createVisualDraftStore();
    const worst = seedBreakUiData('worst', worstStore, VISUAL_PLAYERS, VISUAL_NOW);
    const { config, draftHistory } = worstStore.getState();
    expect(config.totalTeams).toBe(16);
    expect(draftHistory).toHaveLength(13 * 16);
    const drafted = new Set(draftHistory.map((pick) => pick.playerId));
    const available = worst.filter((player) => !drafted.has(player.id));
    expect(available.filter((player) => player.name === 'Mike Williams')).toHaveLength(1);
    expect(worst.filter((player) => player.name === 'Mike Williams')).toHaveLength(2);
    expect(available.some((player) => player.position === 'K')).toBe(false);
    expect(available.some((player) => player.byeWeek === 0)).toBe(true);
    expect(new Set(worst.map((player) => player.id)).size).toBe(worst.length);
    expect(worst.filter((player) => player.position === 'TE' && player.tier === 12)).toHaveLength(1);
    expect(new Set(worst.filter((player) => player.position === 'DEF').map((player) => player.team)).size)
      .toBe(worst.filter((player) => player.position === 'DEF').length);

    expect(seedBreakUiData('empty', createVisualDraftStore(), VISUAL_PLAYERS, VISUAL_NOW)).toHaveLength(0);

    const oneStore = createVisualDraftStore();
    const one = seedBreakUiData('one', oneStore, VISUAL_PLAYERS, VISUAL_NOW);
    expect(one.length - oneStore.getState().draftHistory.length).toBe(1);

    const hugeStore = createVisualDraftStore();
    const huge = seedBreakUiData('huge', hugeStore, VISUAL_PLAYERS, VISUAL_NOW);
    expect(huge).toHaveLength(1300);
    expect(hugeStore.getState().draftHistory).toHaveLength(240);
    expect(huge.length - hugeStore.getState().draftHistory.length).toBeGreaterThan(1000);
    // Every round fits the roster, so my fifteen picks leave legal picks to recommend.
    const { rosterRequirements, totalRounds } = hugeStore.getState().config;
    const spots = Object.entries(rosterRequirements).reduce((total, [slot, rule]) => total + (slot === 'BENCH' ? (rule as { spots: number }).spots : (rule as { starters: number }).starters), 0);
    expect(spots).toBe(totalRounds);
  });

  it.each(BREAK_UI_DATASETS.map((dataset) => dataset.id))('renders the Assistant with the %s dataset and the toggle', (dataset) => {
    const page = renderVisual(`/__visual/assistant?state=roster&data=${dataset}`);
    const toggle = page.querySelector('[data-break-ui-toggle]');
    expect(toggle?.querySelector('[aria-current="page"]')?.getAttribute('data-break-ui-dataset')).toBe(dataset);
    expect(page.querySelector('[data-visual-screen="assistant"]')).not.toBeNull();
    if (dataset === 'empty') expect(page.querySelector('.call-name')).toBeNull();
    else {
      // Huge included: a 1,000+ player board still has a call, other options and a lineup preview. With one player,
      // the call is the only option, so the list says there are no others.
      expect(page.querySelector('.call-name')?.textContent).toMatch(/^Draft /);
      if (dataset === 'one') expect(page.querySelector('[data-suggestions-empty]')?.textContent).toBe('No other options.');
      else expect(page.querySelectorAll('[data-suggestion-list] > li').length).toBeGreaterThan(0);
      expect(page.querySelector('[data-starter-points]')).not.toBeNull();
    }
    // A swapped catalog opens on its leader, never on a demo player it doesn't have.
    expect(page.textContent).not.toContain(MISSING_SELECTION_NOTICE);
    // The shortcut hint names only keys that have a pick (1 is the call): none, one, or four.
    const hint = page.querySelector('.rec-lead-hint');
    if (dataset === 'empty') expect(hint?.hasAttribute('data-hidden')).toBe(true);
    else expect(hint?.querySelector('.suggestion-shortcut-hint')?.textContent).toBe(dataset === 'one' ? 'Press 1' : 'Press 1–4');
  });

  it('holds up under the worst case: names, byes, counts, the cliff and the tier notes', () => {
    const page = renderVisual('/__visual/assistant?state=roster&data=worst&lens=best-player');
    // "St. Brown" is shared with a rostered player, and three Moores are on screen: full names, not "Brown"/"Moore".
    expect(page.querySelector('.call-name')?.textContent).toBe('Draft Amon-Ra St. Brown');
    expect(page.querySelector('.call-secondary')?.textContent).toBe('Best value: Brian Moore');
    // A late pick's negative value over a fill-in is left out.
    expect([...page.querySelectorAll('.call-stat')].map((stat) => stat.textContent)).not.toContainEqual(expect.stringContaining('over fill-in'));
    // The unknown bye reads like the missing ADP.
    expect([...page.querySelectorAll('.suggestion-meta')].map((meta) => meta.textContent)).toContain('WR75 NO Bye — ADP —');
    // Every starter is filled: one total, and the chips say Bench rather than "+0".
    expect(page.querySelector('[data-starter-points]')?.textContent).toBe('2,106');
    expect([...page.querySelectorAll('.roster-candidate em')]).toHaveLength(0);

    act(() => { page.querySelector<HTMLButtonElement>('#rec-view-tiers')?.click(); });
    // Every drop is a few points, so there is no cliff to call.
    expect(page.querySelector('.rec-tier-cliff')).toBeNull();
    expect([...page.querySelectorAll('.rec-tier-exhausted')].map((note) => note.textContent)).toContain('Tiers 1–11 drafted. Showing Tier 12 onward.');
    // DEF has no starter in this league: no "0/0".
    const def = [...page.querySelectorAll('.rec-filters button')].find((button) => button.textContent.startsWith('DEF'));
    expect(def?.querySelector('small')).toBeNull();
    // One mark per flag slot: "LIM", with the combined risk in its detail.
    expect([...page.querySelectorAll('.rec-tier-flags .status-chip')].map((chip) => chip.textContent)).not.toContainEqual(expect.stringContaining('+'));
  });

  it('reveals the next page of a 1,000+ player board on demand', () => {
    const page = renderVisual('/__visual/assistant?state=roster&data=huge');
    act(() => { page.querySelector<HTMLButtonElement>('#rec-view-tiers')?.click(); });
    const more = page.querySelector<HTMLButtonElement>('.rec-tier-more button');
    expect(more?.textContent.trim()).toBe('Show more');
    const count = () => page.querySelectorAll('.rec-tier-row').length;
    const before = count();
    act(() => { more?.click(); });
    expect(count()).toBe(before + 40);
  });
});
