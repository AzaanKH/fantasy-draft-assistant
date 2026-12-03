// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VisualApp, VISUAL_NOW, VISUAL_PLAYERS, createVisualDraftStore } from '@/visual/VisualApp';
import { BREAK_UI_DATASETS, getBreakUiDataset, seedBreakUiData } from './break-ui-fixtures';
import { breakUiHref } from './BreakUiToggle';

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
    expect(huge).toHaveLength(1200);
    expect(hugeStore.getState().draftHistory).toHaveLength(240);
  });

  it.each(BREAK_UI_DATASETS.map((dataset) => dataset.id))('renders the Assistant with the %s dataset and the toggle', (dataset) => {
    const page = renderVisual(`/__visual/assistant?state=roster&data=${dataset}`);
    const toggle = page.querySelector('[data-break-ui-toggle]');
    expect(toggle?.querySelector('[aria-current="page"]')?.getAttribute('data-break-ui-dataset')).toBe(dataset);
    expect(page.querySelector('[data-visual-screen="assistant"]')).not.toBeNull();
    if (dataset === 'worst') expect(page.querySelector('.call-name')?.textContent).toMatch(/^Draft /);
    if (dataset === 'empty') expect(page.querySelector('.call-name')).toBeNull();
  });
});
