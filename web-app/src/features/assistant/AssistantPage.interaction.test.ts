import { asProbability, asRank, asVor } from '@fantasy-draft/shared/units';
import { WorkspaceTestProvider } from '@/workspace/workspace-test-helpers';
// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type Player,
  type Position,
  POSITIONS,
} from '@fantasy-draft/shared/league';
import {
  type DecisionLens,
  type PositionNeed,
  type Recommendation,
} from '@fantasy-draft/shared/draft';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { DraftDecisionView } from '@fantasy-draft/shared/draft';
import { createDraftStore } from '@/stores/draftStore';
const draftStore = createDraftStore();
import { VISUAL_PLAYERS } from '@/visual/VisualApp';
import { AssistantPage } from './AssistantPage';
import { ASSISTANT_DOCK_STORAGE_KEY, storeAssistantDock } from './assistant-dock-preference';
import type { AssistantLens } from './assistant-navigation';
import { SuggestionHotkeys } from '@/features/draft-room/useSuggestionHotkeys';
import { SuggestionActionsProvider } from '@/features/draft-room/SuggestionActionsContext';

const RECOMMENDATION_LIMIT = 60;

function player(index: number): Player {
  const base = VISUAL_PLAYERS[0];
  if (!base) throw new Error('Missing player fixture');
  return { ...base, id: `wr-${String(index)}`, name: `Receiver ${String(index)}`, position: 'WR', tier: 1 + Math.floor(index / 10), ecrRank: asRank(index), byeWeek: 5 };
}

function recommendation(source: Player, rank: number): Recommendation {
  return {
    playerId: source.id,
    playerName: source.name,
    position: source.position,
    reason: 'Next-pick timing',
    score: 100 - rank,
    diagnostics: {
      expertRank: asRank(source.ecrRank),
      marketRank: source.ecrRank,
      marketDelta: 0,
      projectedPoints: 250 - rank,
      valueOverReplacement: asVor(60 - rank),
      tier: source.tier,
      tierRemaining: 3,
      nextPickSurvivalProbability: asProbability(0.4),
      nextPickNumber: 24,
      nextPickLabel: '2.12',
    },
  };
}

function view(recommendations: readonly Recommendation[]): DraftDecisionView {
  return {
    recommendations,
    preferred: recommendations[0] ?? null,
    rankByPlayerId: new Map(recommendations.map((item, index) => [item.playerId, index + 1])),
    explanationByPlayerId: new Map(),
    selection: {} as DraftDecisionView['selection'],
  };
}

const players = Array.from({ length: 100 }, (_, index) => player(index + 1));
// The engine ranks at most 60 players per position, so WR #61 onwards has no recommendation.
const wrRecommendations = players.slice(0, RECOMMENDATION_LIMIT).map((item, index) => recommendation(item, index + 1));
const overall = view(wrRecommendations.slice(0, 8));
const byPosition = Object.fromEntries(POSITIONS.map((position) => [position, view(position === 'WR' ? wrRecommendations : [])])) as Record<Position, DraftDecisionView>;
// The survival model's figure for every available player, the ranked ones and the 40 deeper WRs alike.
const nextPickAvailabilityById = new Map(players.map((item) => [item.id, { kind: 'estimate' as const, probability: asProbability(0.9), pickLabel: '2.12' }]));
const needs: PositionNeed[] = [{
  position: 'WR', priority: 'medium', startersNeeded: 2, startersFilled: 2, flexSlotsNeeded: 2, flexSlotsFilled: 0, isFlexEligible: true, scarcityScore: 5,
}];

const mocks = vi.hoisted(() => ({
  provider: 'sleeper',
  synchronizationState: 'confirmed',
  canDraft: true,
  pickInFlight: false,
  draftPlayer: vi.fn(),
  togglePlayerQueued: vi.fn(),
}));

vi.mock('@/features/recommendations/DraftDecisionContext', () => ({
  useDraftDecision: () => ({
    isLoading: false,
    recommendationsBlocked: false,
    recommendationsBlockedByProviderIdentity: false,
    unresolvedProviderPicks: [],
    readiness: null,
    overall,
    byPosition,
    output: { bestPick: overall.preferred, bestPlayer: overall.preferred, decisionDivergenceExplanation: null },
    nextPickAvailabilityById,
    // Writes the store's lens as the real context's workspace command does, so a lens switch re-renders the call.
    setSelectedLens: (lens: DecisionLens) => { draftStore.getState().setDecisionLens(lens); },
  }),
}));
vi.mock('@/features/draft-room/LiveDraftSyncProvider', () => ({
  useLiveDraftSync: () => ({
    connection: mocks.provider ? { provider: mocks.provider } : null,
    synchronizationState: mocks.synchronizationState,
    lastConfirmedPickNumber: 0,
    viewState: { lastSyncAgeMs: 1000 },
  }),
}));
vi.mock('@/hooks/usePlayerData', () => ({ usePlayerDataQuery: () => ({ players, seasonRangeById: new Map(), expertRanksById: new Map() }) }));
vi.mock('@/hooks/useTeamNeeds', () => ({ useTeamNeeds: () => ({ needs }) }));
vi.mock('@/hooks/useDraftPlayerAction', () => ({
  useDraftPlayerAction: () => ({ canDraft: mocks.canDraft, canDraftPlayer: () => mocks.canDraft, isMyTurn: true, draftPlayer: mocks.draftPlayer, pickInFlight: mocks.pickInFlight }),
}));
vi.mock('@/hooks/useQueueActions', () => ({
  useQueueActions: () => ({ togglePlayerQueued: mocks.togglePlayerQueued, removePlayerFromQueue: vi.fn() }),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 0; });
  // Flagged tier rows open a tooltip on focus; Radix measures it with ResizeObserver, which jsdom lacks.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  Element.prototype.scrollIntoView = vi.fn();
  // The dock opens on Roster needs until a test switches it; the choice is remembered across renders.
  storeAssistantDock('roster');
  mocks.provider = 'sleeper';
  mocks.synchronizationState = 'confirmed';
  mocks.draftPlayer.mockClear();
  mocks.pickInFlight = false;
  draftStore.getState().setConfig({ myPickPosition: 1 });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderPage(sessionMode: 'live' | 'mock', pageProps: { readonly initialSelectedPlayerId?: string | null; readonly initialLens?: AssistantLens } = {}): void {
  act(() => { draftStore.setState({ sessionMode }); });
  act(() => {
    // As App mounts them: the shared suggestion actions around the page and the page-wide 1-4 keys.
    root.render(createElement(WorkspaceTestProvider, { store: draftStore, children: createElement(TooltipProvider, null, createElement(SuggestionActionsProvider, null, createElement(AssistantPage, { onReturnToDraft: vi.fn(), ...pageProps }), createElement(SuggestionHotkeys))) }));
  });
}

function button(name: string | RegExp): HTMLButtonElement {
  const match = [...document.querySelectorAll('button')].find((candidate) =>
    typeof name === 'string' ? candidate.textContent.trim() === name : name.test(candidate.textContent));
  if (!match) throw new Error(`No button named ${String(name)}`);
  return match;
}

function labelled(label: string): HTMLButtonElement {
  const match = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!match) throw new Error(`No button labelled ${label}`);
  return match;
}

// Filter buttons take their name from visible text plus sr-only fill counts, not an aria-label.
function positionFilter(position: string, fill: string): HTMLButtonElement {
  const match = Array.from(document.querySelectorAll<HTMLButtonElement>('.rec-filters button'))
    .find((button) => button.querySelector('span')?.textContent === position && button.textContent.includes(`, ${fill}`));
  if (!match) throw new Error(`No ${position} filter showing ${fill}`);
  return match;
}

function click(element: HTMLElement): void {
  act(() => { element.click(); });
}

function type(input: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Expands the best-available list past its collapsed count, when it has more. */
function showAllPlayers(): void {
  const more = [...document.querySelectorAll('.rec-pool-more button')].find((candidate) => /Show more/.test(candidate.textContent));
  if (more instanceof HTMLButtonElement) click(more);
}

function analysisPanel(): HTMLElement {
  const panel = document.querySelector<HTMLElement>('section[aria-label="Viewed player analysis"]');
  if (!panel) throw new Error('Analysis panel is not rendered');
  return panel;
}

function dock(): HTMLElement {
  const element = document.querySelector<HTMLElement>('aside[aria-label="Roster needs, queue and roster"]');
  if (!element) throw new Error('Dock is not rendered');
  return element;
}

describe('Assistant dock', () => {
  it('keeps Roster needs out of the analysis and opens the dock on it by default', () => {
    renderPage('live');
    expect([...analysisPanel().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Why this player?', 'Compare']);
    expect(analysisPanel().querySelector('[data-roster-needs]')).toBeNull();
    expect([...dock().querySelectorAll('[role="tab"]')].map((tab) => [tab.textContent, tab.getAttribute('aria-selected')])).toEqual([['Roster needs', 'true'], ['Queue & roster', 'false']]);
    expect(dock().querySelector('[data-roster-needs]')).not.toBeNull();
    expect(dock().querySelector('#rec-queue-heading')).toBeNull();
  });

  it('switches to the queue and roster, remembers the choice, and follows the viewed player back in Roster needs', () => {
    renderPage('live');
    click(button('Queue & roster'));
    expect(dock().querySelector('#rec-queue-heading')?.textContent).toBe('Your queue');
    expect(dock().querySelector('[data-roster-needs]')).toBeNull();
    expect(window.localStorage.getItem(ASSISTANT_DOCK_STORAGE_KEY)).toBe('queue');
    act(() => { root.unmount(); });
    root = createRoot(container);
    renderPage('live', { initialSelectedPlayerId: 'wr-3' });
    expect(dock().querySelector('#rec-queue-heading')).not.toBeNull();
    click(button('Roster needs'));
    expect(dock().querySelector('[aria-pressed="true"][data-candidate]')?.getAttribute('data-candidate')).toBe('wr-3');
  });

  it('restores a shared player comparison and dock from the URL', () => {
    window.history.replaceState(null, '', '/assistant?analysis=compare&player=wr-3&dock=queue');
    renderPage('mock');
    expect(document.getElementById('rec-tab-compare')?.getAttribute('aria-selected')).toBe('true');
    expect(dock().querySelector('#rec-queue-heading')).not.toBeNull();
    click(button('Roster needs'));
    expect(dock().querySelector('[aria-pressed="true"][data-candidate]')?.getAttribute('data-candidate')).toBe('wr-3');
    expect(new URLSearchParams(window.location.search).get('dock')).toBe('roster');
  });

  it('moves between the dock tabs with the arrow keys', () => {
    renderPage('live');
    const tab = document.getElementById('rec-dock-tab-roster');
    if (!tab) throw new Error('Missing dock tab');
    act(() => { tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(document.getElementById('rec-dock-tab-queue')?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.id).toBe('rec-dock-tab-queue');
  });

  it('opens Roster needs in the dock for a roster-lens navigation, without overriding the stored choice', () => {
    storeAssistantDock('queue');
    renderPage('live', { initialLens: 'roster' });
    expect(document.getElementById('rec-tab-why')?.getAttribute('aria-selected')).toBe('true');
    expect(dock().querySelector('[data-roster-needs]')).not.toBeNull();
    expect(window.localStorage.getItem(ASSISTANT_DOCK_STORAGE_KEY)).toBe('queue');
  });

  it('opens the queue from the summary strip', () => {
    renderPage('live');
    click(button(/^Queue( \(\d+\))? & roster/));
    expect(document.getElementById('rec-dock-tab-queue')?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.id).toBe('rec-queue-heading');
  });
});

describe('Assistant view tabs', () => {
  it('points only the selected tab at its rendered panel', () => {
    renderPage('live');
    const tabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"][id^="rec-view-"]')];
    const check = () => {
      for (const tab of tabs()) {
        const controls = tab.getAttribute('aria-controls');
        if (tab.getAttribute('aria-selected') === 'true') expect(controls && document.getElementById(controls)).toBeTruthy();
        else expect(controls).toBeNull();
      }
    };
    check();
    click(button('Position tiers'));
    check();
  });
});

describe('Assistant navigation to a player the catalog no longer has', () => {
  it('says so beside the leader instead of silently showing someone else, until another player is picked', () => {
    renderPage('live', { initialSelectedPlayerId: 'player-no-longer-in-catalog' });
    const notice = analysisPanel().querySelector('[data-missing-selection]');
    expect(notice?.textContent).toBe('That player isn\u2019t available any more.');
    expect(notice?.getAttribute('role')).toBe('status');
    // The leader is the call's player.
    const leader = document.querySelector('h1')?.textContent.replace(/^Draft /, '');
    expect(analysisPanel().querySelector('.rec-analysis-name')?.textContent).toBe(leader);
    expect(analysisPanel().querySelector('.rec-card-label')?.textContent).toMatch(/#1$/);
    const second = container.querySelectorAll<HTMLButtonElement>('.suggestion-list [data-suggestion-select]')[1];
    if (!second) throw new Error('No second card');
    click(second);
    expect(analysisPanel().querySelector('[data-missing-selection]')).toBeNull();
  });

  it('shows no notice for a known player or no selection', () => {
    renderPage('live', { initialSelectedPlayerId: null });
    expect(analysisPanel().querySelector('[data-missing-selection]')).toBeNull();
  });
});

describe('Assistant tier navigation', () => {
  it('keeps a tier player outside the recommendation limit as the viewed player and focuses the analysis', () => {
    renderPage('live');
    click(button('Position tiers'));
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-tiers input');
    if (!search) throw new Error('Tier search is not rendered');
    type(search, 'Receiver 100');
    click(button(/^Receiver 100/));

    const panel = analysisPanel();
    expect(panel.querySelector('h2')?.textContent).toBe('Receiver 100');
    // Degrades gracefully: what is known, plainly marked, and the player stays queueable.
    expect(panel.textContent).toContain('Limited analysis.');
    expect(panel.textContent).toContain('Outside top 8');
    expect(panel.querySelector('.rec-analysis-heading button')).toBeNull();
    expect(panel.textContent).toContain('90%');
    expect(panel.querySelector('button[aria-label="Add Receiver 100 to queue"]')).not.toBeNull();
    expect(panel.textContent).not.toContain('Receiver 1 ');
    expect(document.activeElement).toBe(panel);
  });

  it('shows the model estimate on rows past the recommendation shortlist, and Final on the last pick', () => {
    renderPage('live');
    click(button('Position tiers'));
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-tiers input');
    if (!search) throw new Error('Tier search is not rendered');
    type(search, 'Receiver 95');
    const deep = (): HTMLElement | null => container.querySelector<HTMLElement>('.rec-tier-column[data-key="WR"] [data-tier-player-id="wr-95"]');
    // WR #95 has no recommendation, but the survival model estimates every available player, as the pool shows.
    expect(deep()?.querySelector('.rec-candidate-value')?.textContent).toBe('90%');

    act(() => { draftStore.getState().setConfig({ totalTeams: 2, totalRounds: 1, myPickPosition: 1 }); });
    renderPage('live');
    click(button('Position tiers'));
    const finalSearch = container.querySelector<HTMLInputElement>('#rec-view-panel-tiers input');
    if (!finalSearch) throw new Error('Tier search is not rendered');
    type(finalSearch, 'Receiver 95');
    expect(deep()?.querySelector('.rec-candidate-value')?.textContent).toContain('Final');
    expect(container.querySelector('.rec-tier-column[data-key="WR"] [data-tier-player-id="wr-5"] .rec-candidate-value')?.textContent ?? 'Final').toContain('Final');
    act(() => { draftStore.getState().setConfig({ totalTeams: 12, totalRounds: 15, myPickPosition: 1 }); });
  });

  it('declares exactly the tracks of the columns a sparse search renders', () => {
    renderPage('live');
    click(button('Position tiers'));
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-tiers input');
    if (!search) throw new Error('Tier search is not rendered');
    type(search, 'Receiver 95');
    const sheet = container.querySelector<HTMLElement>('.rec-tier-columns');
    expect(sheet?.querySelectorAll(':scope > .rec-tier-column')).toHaveLength(2);
    expect(sheet?.getAttribute('data-count')).toBe('2');
    expect(sheet?.style.getPropertyValue('--tier-rest-tracks')).toBe('1');
  });

  it('keeps the cheat sheet, its search and the selection mounted beside the analysis', () => {
    renderPage('live');
    click(button('Position tiers'));
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-tiers input');
    if (!search) throw new Error('Tier search is not rendered');
    type(search, 'Receiver 3');
    click(button(/^Receiver 3/));
    expect(container.querySelector('#rec-view-panel-tiers .rec-tiers')).not.toBeNull();
    expect(container.querySelector<HTMLInputElement>('#rec-view-panel-tiers input')?.value).toBe('Receiver 3');
    expect(container.querySelector('#rec-view-panel-tiers [data-selected="true"]')?.textContent).toContain('Receiver 3');
    click(button('Close analysis'));
    expect(container.querySelector('section[aria-label="Viewed player analysis"]')).toBeNull();
  });

  it('shows the analysis of a ranked tier player', () => {
    renderPage('live');
    click(button('Position tiers'));
    click(button(/^Receiver 3/));
    expect(analysisPanel().querySelector('h2')?.textContent).toBe('Receiver 3');
    expect(analysisPanel().textContent).toContain('Fits my roster, #3 overall');
    expect(analysisPanel().textContent).not.toContain('Analysis unavailable');
  });
});

describe('Assistant tier analysis focus and live text', () => {
  function tierSearch(): HTMLInputElement {
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-tiers .rec-search input');
    if (!search) throw new Error('Tier search is not rendered');
    return search;
  }

  it('returns focus to the originating tier row when the analysis closes', () => {
    renderPage('live');
    click(button('Position tiers'));
    click(button(/^Receiver 3/));
    click(button('Close analysis'));
    expect(document.activeElement?.closest('[data-tier-player-id]')?.getAttribute('data-tier-player-id')).toBe('wr-3');
    expect(document.activeElement?.classList.contains('rec-tier-identity')).toBe(true);
  });

  it('returns focus to the position-column copy when the player also appears in Overall', () => {
    renderPage('live');
    click(button('Position tiers'));
    const copies = [...container.querySelectorAll<HTMLButtonElement>('[data-tier-player-id="wr-3"] .rec-tier-identity')];
    const positionCopy = copies.find((copy) => copy.closest('.rec-tier-column')?.getAttribute('data-key') === 'WR');
    expect(copies.length).toBeGreaterThan(1);
    if (!positionCopy) throw new Error('Missing WR column copy');
    click(positionCopy);
    click(button('Close analysis'));
    expect(document.activeElement).toBe(positionCopy);
  });

  it('falls back to the tier search when the originating row has gone', () => {
    renderPage('live');
    click(button('Position tiers'));
    type(tierSearch(), 'Receiver 3');
    click(button(/^Receiver 3/));
    type(tierSearch(), 'Receiver 4');
    click(button('Close analysis'));
    expect(document.activeElement).toBe(tierSearch());
  });

  it('closes on Escape with the same focus return', () => {
    renderPage('live');
    click(button('Position tiers'));
    click(button(/^Receiver 5/));
    act(() => { analysisPanel().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(container.querySelector('section[aria-label="Viewed player analysis"]')).toBeNull();
    expect(document.activeElement?.closest('[data-tier-player-id]')?.getAttribute('data-tier-player-id')).toBe('wr-5');
  });

  it('drops a stale tier analysis when the assistant view changes', () => {
    renderPage('live');
    click(button('Position tiers'));
    click(button(/^Receiver 3/));
    click(button('Suggestions'));
    click(button('Position tiers'));
    expect(container.querySelector('.rec-tiers-analysis')).toBeNull();
  });

  it('announces only a short sentence for the viewed player, never the whole analysis', () => {
    renderPage('live');
    click(button('Position tiers'));
    click(button(/^Receiver 3/));
    const panel = analysisPanel();
    expect(panel.querySelector('[role="tabpanel"]')?.hasAttribute('aria-live')).toBe(false);
    expect([...panel.querySelectorAll('[aria-live]')].map((node) => node.textContent)).toEqual(['Showing analysis for Receiver 3']);
  });

  it('keeps a Draft action beside the tier analysis in Quick Mock', () => {
    renderPage('mock');
    click(button('Position tiers'));
    click(button(/^Receiver 3/));
    const draft = analysisPanel().querySelector<HTMLButtonElement>('button[aria-label="Draft Receiver 3"]');
    if (!draft) throw new Error('Missing analysis Draft action');
    click(draft);
    expect(mocks.draftPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'wr-3' }));
  });

  it('offers Record beside the analysis in live Manual Continuity', () => {
    mocks.synchronizationState = 'manual-continuity';
    renderPage('live');
    click(button('Position tiers'));
    click(button(/^Receiver 3/));
    const record = analysisPanel().querySelector<HTMLButtonElement>('button[aria-label="Record Receiver 3 as a provisional pick"]');
    if (!record) throw new Error('Missing analysis Record action');
    click(record);
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="Observed player"]')?.value).toBe('wr-3');
  });
});

describe('Assistant main action by draft mode', () => {
  it('names the connected provider in Companion guidance and shows the Sleeper autopick note only for Sleeper', () => {
    renderPage('live');
    click(button('Queue & roster'));
    expect(container.textContent).toContain('Make the pick in Sleeper.');
    expect(container.textContent).toContain('Sleeper autopick uses your Sleeper queue.');
    // Companion never submits: the top suggestion's action is Queue.
    expect(labelled('Add Receiver 1 to queue')).toBeTruthy();

    mocks.provider = 'espn';
    renderPage('live');
    expect(container.textContent).toContain('Make the pick in ESPN.');
    expect(container.textContent).not.toContain('autopick');
  });

  it('shows the call\'s #1 once: the list starts at #2 under "Other options", and the analysis follows a picked row', () => {
    renderPage('live');
    expect(document.querySelector('h1')?.textContent).toBe('Draft Receiver 1');
    expect(container.querySelector('.rec-lead-heading h2')?.textContent).toBe('Other options');
    const cards = container.querySelector('ol[aria-label="Other options, best first"]');
    const rows = [...(cards?.querySelectorAll<HTMLElement>(':scope > li > article') ?? [])];
    // The #1 player is not repeated in the list: it holds #2-#4, each keeping its own number key.
    expect(rows.map((row) => row.querySelector('h3')?.textContent)).toEqual(['Receiver 2', 'Receiver 3', 'Receiver 4']);
    expect(rows.map((row) => row.querySelector('.suggestion-rank')?.textContent)).toEqual(['#2', '#3', '#4']);
    expect(rows.map((row) => row.querySelector('.suggestion-key')?.textContent)).toEqual(['Shortcut key 2', 'Shortcut key 3', 'Shortcut key 4']);
    expect(cards?.getAttribute('aria-keyshortcuts')).toBe('2 3 4');
    expect(cards?.querySelector('[data-suggestion-player="wr-1"]')).toBeNull();
    // The hint names the call's key too.
    expect(container.querySelector('.suggestion-shortcut-hint')?.getAttribute('title')).toContain('1 for the call or 2 to 4 for an option');
    expect(container.querySelectorAll('section[aria-label="Viewed player analysis"]')).toHaveLength(1);
    expect(container.textContent).not.toContain('Deep analysis');
    expect(analysisPanel().querySelector('h2')?.textContent).toBe('Receiver 1');

    const second = cards?.querySelectorAll<HTMLElement>(':scope > li > article')[1];
    if (!second) throw new Error('No second card');
    click(second);
    expect(analysisPanel().querySelector('h2')?.textContent).toBe(second.querySelector('h3')?.textContent);
    expect(second.querySelector('.suggestion-select')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('adds the next option with its own key on "Show more", and drops the extras on a new lens', () => {
    renderPage('live');
    const cards = (): Element | null => container.querySelector('ol[aria-label="Other options, best first"]');
    const inPool = (id: string): boolean => container.querySelector(`.rec-pool-list [data-pool-player="${id}"]`) !== null;
    expect(inPool('wr-5')).toBe(true);
    click(button('Show more'));
    expect(cards()?.getAttribute('aria-keyshortcuts')).toBe('2 3 4 5');
    expect(cards()?.querySelector('[data-suggestion-player="wr-5"] .suggestion-key')?.textContent).toBe('Shortcut key 5');
    // One count for the hint, the pool and the screen reader: Receiver 5 is a card now, not a pool row.
    expect(container.querySelector('.suggestion-shortcut-hint')?.textContent).toBe('Press 1–5');
    expect(inPool('wr-5')).toBe(false);
    expect(container.querySelector('[data-suggestion-added]')?.textContent).toBe('Added Receiver 5, key 5.');
    const lens = draftStore.getState().decisionLens;
    act(() => { draftStore.getState().setDecisionLens(lens === 'best-player' ? 'ranked-fit' : 'best-player'); });
    expect(cards()?.getAttribute('aria-keyshortcuts')).toBe('2 3 4');
    expect(inPool('wr-5')).toBe(true);
    act(() => { draftStore.getState().setDecisionLens(lens); });
  });

  it('hides "Show more" when the lens has no one left, and moves focus to the list', () => {
    // The fixture's lens ranks eight players, so the fifth press adds #8, the last.
    renderPage('live');
    for (let index = 0; index < 4; index += 1) click(button('Show more'));
    const cards = container.querySelector<HTMLElement>('ol[aria-label="Other options, best first"]');
    expect(cards?.getAttribute('aria-keyshortcuts')).toBe('2 3 4 5 6 7 8');
    expect([...container.querySelectorAll('button')].some((item) => item.textContent.includes('Show more'))).toBe(false);
    expect(document.activeElement).toBe(cards);
  });

  it('gives each card a named selection button that carries the selection, beside independent Draft and Queue', () => {
    renderPage('mock');
    const select = labelled('View analysis for Receiver 3');
    expect(select.getAttribute('aria-pressed')).toBe('false');
    click(select);
    expect(analysisPanel().querySelector('h2')?.textContent).toBe('Receiver 3');
    expect(select.getAttribute('aria-pressed')).toBe('true');
    expect(labelled('View analysis for Receiver 2').getAttribute('aria-pressed')).toBe('false');
    // Draft and Queue are separate controls: neither changes the analysis subject.
    click(labelled('Add Receiver 2 to queue'));
    expect(analysisPanel().querySelector('h2')?.textContent).toBe('Receiver 3');
    // The selection button is a shortcut target, so 1-4 still act from it.
    act(() => { select.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })); });
    expect(mocks.draftPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'wr-1' }));
  });

  it('keeps exactly one take-now-or-wait block through repeated selection, layout and view changes', () => {
    renderPage('mock');
    const decisionBlocks = (): number => container.querySelectorAll('.rec-decision').length;
    const subject = (): string | null | undefined => container.querySelector('.rec-decision')?.getAttribute('data-decision-subject');
    expect(decisionBlocks()).toBe(1);
    for (let round = 0; round < 3; round += 1) {
      for (const name of ['Receiver 2', 'Receiver 3', 'Receiver 4']) {
        click(labelled(`View analysis for ${name}`));
        expect(decisionBlocks()).toBe(1);
        expect(analysisPanel().querySelector('h2')?.textContent).toBe(name);
        expect(subject()).toBe(`wr-${name.split(' ')[1] ?? ''}`);
      }
      // A layout change: a window resize, then the tier view and back, which remounts the analysis.
      act(() => { window.dispatchEvent(new Event('resize')); });
      click(button('Position tiers'));
      click(button('Suggestions'));
      expect(decisionBlocks()).toBe(1);
    }
    // Every row shows its availability, the selected one included, so they compare at a glance. The analysis
    // states cost of waiting and the fallback once, and refers to availability once in its secondary style.
    expect(container.querySelectorAll('.suggestion-row [data-card-availability] strong')).toHaveLength(3);
    expect(container.querySelector('.suggestion-row[data-selected] [data-card-availability] strong')?.textContent).toMatch(/^\d+%$/);
    // The card's figure is the only availability display; the analysis adds what waiting costs instead.
    expect(container.querySelectorAll('[data-availability]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-roster-fit]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-risk]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-waiting-cost]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-fallback]')).toHaveLength(1);
  });

  it('shows search matches in place of the four cards, and brings the cards back when the search clears', () => {
    renderPage('live');
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-suggestions .rec-search input');
    if (!search) throw new Error('No search');
    type(search, 'Receiver 7');
    expect(container.querySelector('ol[aria-label="Other options, best first"]')).toBeNull();
    expect(container.querySelector('#rec-pool-heading')?.textContent).toBe('Search results');
    expect(container.querySelector('.rec-pool-list')?.textContent).toContain('Receiver 7');
    click(labelled('Clear search'));
    expect(search.value).toBe('');
    expect(container.querySelectorAll('ol[aria-label="Other options, best first"] > li')).toHaveLength(3);
  });

  it('searches every available player, the model\'s shortlists and the players deeper than them', () => {
    renderPage('mock');
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-suggestions .rec-search input');
    if (!search) throw new Error('No search');
    // Receiver 50 is ranked only in the WR list, far below the 8-player overall list.
    type(search, 'Receiver 50');
    expect(container.querySelector('.rec-pool-list')?.textContent).toContain('Receiver 50');
    // Receiver 100 is beyond the 60-player cap: no analysis, but found, marked, draftable and queueable.
    type(search, 'Receiver 100');
    const row = container.querySelector<HTMLElement>('.rec-pool-list [data-pool-player="wr-100"]');
    expect(row?.textContent).toContain('Limited analysis');
    expect(row?.querySelector('.rec-candidate-rank')?.textContent).toContain('Not in the top 8 overall');
    const draft = row?.querySelector<HTMLButtonElement>('button[aria-label="Draft Receiver 100"]');
    if (!draft) throw new Error('No Draft on the deep row');
    click(draft);
    expect(mocks.draftPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'wr-100' }));
    click(labelled('Add Receiver 100 to queue'));
    expect(mocks.togglePlayerQueued).toHaveBeenCalledWith('wr-100');
  });

  it('orders search results with ranked players first, then unranked ones after them', () => {
    renderPage('live');
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-suggestions .rec-search input');
    if (!search) throw new Error('No search');
    // Receiver 1, Receiver 10-19 and Receiver 100: overall-ranked first, WR-only next, unranked last.
    type(search, 'Receiver 1');
    showAllPlayers();
    const ids = [...container.querySelectorAll('.rec-pool-list [data-pool-player]')].map((row) => row.getAttribute('data-pool-player'));
    expect(ids[0]).toBe('wr-1');
    expect(ids.at(-1)).toBe('wr-100');
    expect(ids.indexOf('wr-10')).toBeLessThan(ids.indexOf('wr-100'));
  });

  it('never changes a player\'s displayed rank when the list is searched or filtered', () => {
    renderPage('live');
    const rankOf = (id: string): string | null | undefined => container.querySelector(`.rec-pool-list [data-pool-player="${id}"] .rec-candidate-rank [aria-hidden="true"]`)?.textContent;
    const announcedRankOf = (id: string): string | null | undefined => container.querySelector(`.rec-pool-list [data-pool-player="${id}"] .rec-candidate-rank .sr-only`)?.textContent;
    // Unfiltered, Receiver 7 is #7 overall.
    showAllPlayers();
    expect(rankOf('wr-7')).toBe('7');
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-suggestions .rec-search input');
    if (!search) throw new Error('No search');
    type(search, 'Receiver 7');
    // The only match (with Receiver 70-79), still shown and announced as #7, never "Rank 1".
    expect(rankOf('wr-7')).toBe('7');
    expect(announcedRankOf('wr-7')).toBe('Overall rank 7');
    click(labelled('Clear search'));
    click(positionFilter('WR', '2 of 2 filled'));
    showAllPlayers();
    expect(rankOf('wr-7')).toBe('7');
    expect(announcedRankOf('wr-7')).toBe('Overall rank 7');
  });

  it('lets a player found by search be compared with anyone the model analyses', () => {
    renderPage('live');
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-suggestions .rec-search input');
    if (!search) throw new Error('No search');
    type(search, 'Receiver 50');
    const result = container.querySelector<HTMLButtonElement>('.rec-pool-list [data-pool-player="wr-50"] [data-pool-select]');
    if (!result) throw new Error('No search result');
    click(result);
    click(button('Compare'));
    click(labelled('Change comparison player'));
    // Receiver 40 is ranked only in the WR list, like the subject: it is a valid second player.
    const option = [...document.querySelectorAll<HTMLButtonElement>('ul[aria-label="Comparison players"] button')].find((candidate) => candidate.textContent.includes('Receiver 40'));
    if (!option) throw new Error('Receiver 40 is not offered for comparison');
    click(option);
    expect(analysisPanel().querySelector('.rec-compare')?.textContent).toContain('Receiver 40');
    expect(analysisPanel().querySelector('.rec-compare')?.textContent).toContain('Receiver 50');
    // Neither has an overall rank, so the model's score decides, not the slot order.
    expect(analysisPanel().querySelector('.rec-answer-title')?.textContent).toBe('Receiver 40 grades ahead of Receiver 50 for this pick.');
    // The named shortcut overrides a manual comparison without replacing the viewed player.
    click(button('Compare with Receiver 1'));
    expect(analysisPanel().querySelector('.rec-compare caption')?.textContent).toContain('Compare Receiver 50 and Receiver 1.');
  });

  it('marks an unranked search result as the viewed row', () => {
    renderPage('live');
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-suggestions .rec-search input');
    if (!search) throw new Error('No search');
    type(search, 'Receiver 100');
    const select = container.querySelector<HTMLButtonElement>('.rec-pool-list [data-pool-player="wr-100"] [data-pool-select]');
    if (!select) throw new Error('No search result');
    click(select);
    expect(select.getAttribute('aria-pressed')).toBe('true');
    expect(select.textContent).toContain('Viewing');
  });

  it('keeps an unranked search result highlighted as Viewing on the Compare tab, which has no pair for it', () => {
    renderPage('live');
    click(button('Compare'));
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-suggestions .rec-search input');
    if (!search) throw new Error('No search');
    type(search, 'Receiver 100');
    const select = container.querySelector<HTMLButtonElement>('.rec-pool-list [data-pool-player="wr-100"] [data-pool-select]');
    if (!select) throw new Error('No search result');
    click(select);
    expect(select.getAttribute('aria-pressed')).toBe('true');
    expect(select.textContent).toContain('Viewing');
    expect(select.textContent).not.toContain('Comparing');
  });

  it('keeps Full reasoning in the analysis beside the rows, never as a link on a row', () => {
    renderPage('live');
    expect(container.querySelectorAll('.suggestion-row .suggestion-reason-toggle')).toHaveLength(0);
    click(labelled('View analysis for Receiver 3'));
    expect(analysisPanel().querySelector('h2')?.textContent).toBe('Receiver 3');
    expect(analysisPanel().querySelector('details[data-full-reasoning]')).not.toBeNull();
    // Nothing inside the card expands.
    expect(container.querySelector('.suggestion-row [aria-expanded], .suggestion-reason-detail')).toBeNull();
  });

  it('moves through search results with the arrow keys, queues with q, and focuses the search with /', () => {
    renderPage('live');
    const search = container.querySelector<HTMLInputElement>('#rec-view-panel-suggestions .rec-search input');
    if (!search) throw new Error('No search');
    act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(search);
    type(search, 'Receiver 2');
    // Other keys in the search are typing, not navigation.
    act(() => { search.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(search);
    act(() => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
    const rows = [...container.querySelectorAll<HTMLButtonElement>('.rec-pool-list [data-pool-select]')];
    expect(document.activeElement).toBe(rows[0]);
    act(() => { rows[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(rows[1]);
    mocks.togglePlayerQueued.mockClear();
    act(() => { rows[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true, cancelable: true })); });
    expect(mocks.togglePlayerQueued).toHaveBeenCalledTimes(1);
    act(() => { rows[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(search);
  });

  it('acts on 1-4 only when focus is on the list or a card, never on a control inside a card; 1 is the call', () => {
    renderPage('mock');
    const queue = container.querySelector<HTMLButtonElement>('ol[aria-label="Other options, best first"] button[aria-label="Add Receiver 2 to queue"]');
    if (!queue) throw new Error('No Queue on the row');
    act(() => { queue.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true })); });
    expect(mocks.draftPlayer).not.toHaveBeenCalled();
    const card = container.querySelector<HTMLElement>('ol[aria-label="Other options, best first"] article');
    if (!card) throw new Error('No card');
    act(() => { card.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true })); });
    expect(mocks.draftPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'wr-2' }));
    act(() => { card.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })); });
    expect(mocks.draftPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'wr-1' }));
  });

  it('drafts the leader in Quick Mock', () => {
    renderPage('mock');
    click(labelled('Draft Receiver 1'));
    expect(mocks.draftPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'wr-1' }));
  });

  it('says another pick is saving beside the Draft action while one is in flight', () => {
    mocks.pickInFlight = true;
    renderPage('mock');
    expect(container.querySelector('.rec-action-note')?.textContent).toMatch(/saving/i);
  });

  it('opens the Provisional Pick dialog with the leader preselected in Manual Continuity', () => {
    mocks.synchronizationState = 'manual-continuity';
    renderPage('live');
    click(button('Record pick'));
    expect(document.body.textContent).toContain('Record a Provisional Pick');
    const observed = document.querySelector<HTMLSelectElement>('select[aria-label="Observed player"]');
    expect(observed?.value).toBe('wr-1');
    expect(document.body.textContent).toContain('Record the selection you saw in Sleeper.');
  });
});

describe('What does my roster need? from the page', () => {
  const rosterPanel = (): HTMLElement => {
    const panel = dock().querySelector<HTMLElement>('[data-roster-needs]');
    if (!panel) throw new Error('Roster needs is not rendered');
    return panel;
  };

  it('previews the slot the viewed player fills and waits for other teams before ranking', () => {
    renderPage('live');
    click(button('Roster needs'));
    const preview = rosterPanel().querySelector('[data-preview]');
    expect(preview?.getAttribute('data-slot')).toBe('WR-0');
    expect(preview?.textContent).toContain('Receiver 1');
    expect(rosterPanel().querySelector('[data-ranks-empty]')).not.toBeNull();
    expect(rosterPanel().querySelector('[aria-pressed="true"][data-candidate]')?.getAttribute('data-candidate')).toBe('wr-1');
  });

  it('ranks your starters against the league\u2019s real rosters and moves with the chosen candidate', () => {
    const pick = (pickNumber: number, index: number, teamIndex: number) => ({
      pickNumber, playerId: `wr-${String(index)}`, playerName: `Receiver ${String(index)}`, position: 'WR' as const, teamIndex, teamName: `Team ${String(teamIndex + 1)}`,
    });
    // Distinct projections: Receiver 1 outscores Team 2's receiver, Receiver 2 does not.
    const [first, second] = players;
    if (!first || !second) throw new Error('Missing receivers');
    const base = players[90]?.projectedPoints ?? 0;
    players[0] = { ...first, projectedPoints: base + 50 };
    players[1] = { ...second, projectedPoints: base - 50 };
    // Live mode first: a provisional pick is recorded only in a live draft. Later tests start from today's store.
    const snapshot = draftStore.getState();
    act(() => { draftStore.setState({ sessionMode: 'live' }); });
    act(() => { draftStore.getState().recordProvisionalPick(pick(2, 91, 1)); });
    try {
      expect(draftStore.getState().draftHistory).toHaveLength(1);
      renderPage('live');
      click(button('Roster needs'));
      // No WR against Team 2's one: 2nd now, 1st once Receiver 1 joins.
      const ladder = rosterPanel().querySelector('[data-ladder="WR"]');
      expect(ladder?.getAttribute('aria-label')).toMatch(/^WR: 2nd of \d+ now, 1st with Receiver 1$/);
      expect(rosterPanel().querySelector('details summary')?.textContent).toMatch(/^See all \d+ teams$/);
      // Choosing another candidate keeps the same ladder element, so its dots can move instead of remounting.
      const candidate = rosterPanel().querySelector<HTMLButtonElement>('[data-candidate="wr-2"]');
      if (!candidate) throw new Error('Missing candidate');
      click(candidate);
      expect(rosterPanel().querySelector('[data-ladder="WR"]')).toBe(ladder);
      expect(ladder?.getAttribute('aria-label')).toMatch(/^WR: 2nd of \d+ now$/);
      expect(rosterPanel().querySelector('[aria-pressed="true"][data-candidate]')?.getAttribute('data-candidate')).toBe('wr-2');
    } finally {
      players[0] = first;
      players[1] = second;
      act(() => { draftStore.setState(snapshot, true); });
    }
  });

  it('keeps the top five candidates when viewing a player outside them, and previews his slot', () => {
    renderPage('live', { initialSelectedPlayerId: 'wr-6' });
    click(button('Roster needs'));
    const chips = [...rosterPanel().querySelectorAll('[data-candidate]')].map((chip) => chip.getAttribute('data-candidate'));
    expect(chips).toEqual(['wr-1', 'wr-2', 'wr-3', 'wr-4', 'wr-5']);
    expect(rosterPanel().querySelector('[aria-pressed="true"][data-candidate]')).toBeNull();
    expect(rosterPanel().querySelector('[data-preview]')?.textContent).toContain('Receiver 6');
  });
});

describe('Assistant decision hero', () => {
  function hero(): HTMLElement {
    const section = document.querySelector<HTMLElement>('section.call[aria-label="Decision"]');
    if (!section) throw new Error('Decision hero is not rendered');
    return section;
  }

  it('calls the lens leader with its Draft action and the model facts', () => {
    renderPage('mock');
    expect(document.querySelector('h1')?.textContent).toBe('Draft Receiver 1');
    expect(hero().querySelector('.call-why')?.textContent).toMatch(/^WR [A-Z]+ Top roster fit, #1 overall$/);
    // Position tiers keeps the call in the hero; the bar no longer repeats the top pick.
    click(button('Position tiers'));
    expect(document.querySelector('.rec-context')?.textContent).not.toContain('Receiver 1');
    click(button('Suggestions'));
    // The availability map's 90% survival, not the recommendation's own 40%: the page's one source for the estimate.
    expect([...hero().querySelectorAll('.call-stat')].map((stat) => stat.textContent)).toEqual(['90%available at 2.12', '+59over fill-in', 'Tier 13 WRs left']);
    const draft = [...hero().querySelectorAll('button')].find((candidate) => candidate.textContent === 'Draft 1');
    if (draft) click(draft);
    expect(mocks.draftPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'wr-1' }));
    // The lens toggle lives in the hero only.
    expect(document.querySelectorAll('[role="group"][aria-label="Recommend by"]')).toHaveLength(1);
    expect(hero().querySelector('[role="group"][aria-label="Recommend by"]')).not.toBeNull();
  });

  it('frames availability one way: never "gone by", on the call, the rows or the analysis', () => {
    renderPage('mock');
    // The analysis's verdict states the same fact as "may not last", with no new number.
    expect(analysisPanel().textContent).toContain('May not last to 2.12.');
    click(labelled('View analysis for Receiver 3'));
    click(button('Position tiers'));
    click(button('Suggestions'));
    expect(document.body.textContent).not.toMatch(/gone by/i);
  });

  it('keeps the recommendation fixed while viewing another player and comparing the pair', () => {
    renderPage('mock');
    expect(hero().querySelector('h1')?.textContent).toBe('Draft Receiver 1');
    expect(analysisPanel().querySelector('.rec-analysis-name')?.textContent).toBe('Receiver 1');
    expect(analysisPanel().querySelector('.rec-analysis-heading button')).toBeNull();

    click(labelled('View analysis for Receiver 3'));
    expect(hero().querySelector('h1')?.textContent).toBe('Draft Receiver 1');
    expect(hero().querySelector('[data-headshot-label]')?.textContent).toBe('R1');
    expect(analysisPanel().querySelector('.rec-analysis-name')?.textContent).toBe('Receiver 3');
    expect(analysisPanel().querySelector('[data-headshot-label]')?.textContent).toBe('R3');
    expect(container.querySelector('.suggestion-row[data-selected] h3')?.textContent).toBe('Receiver 3');

    click(button('Compare with Receiver 1'));
    expect(document.activeElement?.id).toBe('rec-tab-compare');
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
    expect(analysisPanel().querySelector('.rec-compare caption')?.textContent).toContain('Compare Receiver 3 and Receiver 1.');
    expect(analysisPanel().querySelector('.rec-analysis-heading button')).toBeNull();
    expect(mocks.draftPlayer).not.toHaveBeenCalled();
  });

  it('moves focus to the selected lens when the switch button changes the call', () => {
    try {
      renderPage('mock');
      // The mock's Ranked Fit has no leader, so Best Pick's top pick differs and the hero offers the switch.
      const switchButton = [...hero().querySelectorAll('button')].find((candidate) => candidate.textContent.includes('Best value:'));
      if (!switchButton) throw new Error('No lens switch button');
      act(() => { switchButton.focus(); });
      click(switchButton);
      expect(draftStore.getState().decisionLens).toBe('best-pick');
      // The switch now names another lens (or gives way to Compare); focus is on the lens it selected, now pressed.
      expect(document.activeElement?.getAttribute('data-lens')).toBe('best-pick');
      expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true');
      expect(hero().querySelector('[role="group"]')?.contains(document.activeElement)).toBe(true);
    } finally {
      act(() => { draftStore.setState({ decisionLens: 'ranked-fit' }); });
    }
  });

  function compareCards(): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>('.cmp-card')];
  }

  it('opens Compare top 4 in place of the option list, from either view, and returns focus to it on close', () => {
    act(() => { draftStore.setState({ decisionLens: 'best-pick' }); });
    try {
      renderPage('mock');
      click(button('Position tiers'));
      const trigger = button('Compare top 4');
      act(() => { trigger.focus(); });
      click(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(container.querySelector('.suggestion-list')).toBeNull();
      expect(document.activeElement?.id).toBe('cmp-heading');
      expect(compareCards().map((card) => card.querySelector('h3')?.textContent)).toEqual(['Receiver 1', 'Receiver 2', 'Receiver 3', 'Receiver 4']);
      // Best available starts right after the four cards, so no player drops off the page.
      expect(container.querySelector('.rec-pool-list [data-pool-player]')?.getAttribute('data-pool-player')).toBe('wr-5');
      // Every card has the same rows in the same order.
      const rows = compareCards().map((card) => [...card.querySelectorAll('dt')].map((term) => term.textContent).join('|'));
      expect(new Set(rows.map((row) => row.replace(/^At \S+/, 'At'))).size).toBe(1);
      // The call's card holds the view's one filled Draft; the call's own goes quiet and the others Queue.
      const [call, ...others] = compareCards();
      const draft = call?.querySelector<HTMLButtonElement>('button[data-variant="default"]');
      expect(draft?.textContent).toMatch(/^Draft /);
      expect(container.querySelectorAll('main button[data-variant="default"]')).toHaveLength(1);
      others.forEach((card) => { expect(card.querySelector('button')?.textContent.trim()).toBe('Queue'); });
      if (draft) click(draft);
      expect(mocks.draftPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'wr-1' }));

      act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(compareCards()).toHaveLength(0);
      expect(container.querySelector('.suggestion-list')).not.toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    } finally {
      act(() => { draftStore.setState({ decisionLens: 'ranked-fit' }); });
    }
  });

  it('starts Best available right after the four compare cards, even after "Show more" added two', () => {
    act(() => { draftStore.setState({ decisionLens: 'best-pick' }); });
    try {
      renderPage('mock');
      const poolIds = (): (string | null)[] => [...container.querySelectorAll('.rec-pool-list [data-pool-player]')].map((row) => row.getAttribute('data-pool-player'));
      click(button('Show more'));
      click(button('Show more'));
      // Six cards: the list starts after Receiver 6.
      expect(poolIds()[0]).toBe('wr-7');
      click(button('Compare top 4'));
      expect(compareCards().map((card) => card.querySelector('h3')?.textContent)).toEqual(['Receiver 1', 'Receiver 2', 'Receiver 3', 'Receiver 4']);
      // Compare shows four, not the six option cards: Receivers 5 and 6 head the list instead of dropping off the page.
      expect(poolIds().slice(0, 3)).toEqual(['wr-5', 'wr-6', 'wr-7']);
      click(button('Close'));
      expect(poolIds()[0]).toBe('wr-7');
    } finally {
      act(() => { draftStore.setState({ decisionLens: 'ranked-fit' }); });
    }
  });

  it('drafts in Sleeper, not in the compare cards: every card Queues, as the call does', () => {
    act(() => { draftStore.setState({ decisionLens: 'best-pick' }); });
    try {
      renderPage('live');
      click(button('Compare top 4'));
      expect(compareCards()).toHaveLength(4);
      expect(container.querySelector('.cmp-card button[data-variant="default"]')).toBeNull();
      click(labelled('Add Receiver 2 to queue'));
      expect(mocks.togglePlayerQueued).toHaveBeenCalledWith('wr-2');
      click(button('Close'));
      expect(compareCards()).toHaveLength(0);
    } finally {
      act(() => { draftStore.setState({ decisionLens: 'ranked-fit' }); });
    }
  });
});
