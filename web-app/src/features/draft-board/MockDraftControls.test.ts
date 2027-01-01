import { asRank } from '@fantasy-draft/shared/units';
// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Player } from '@fantasy-draft/shared/league';
import { createDraftStore, type DraftSessionMode, type DraftStoreApi } from '@/stores/draftStore';
import { useLeagueSetupStore } from '@/stores/leagueSetupStore';
import {
  DEFAULT_QUICK_MOCK, createQuickMockSettings, estimateMockSurvivalProbabilities, simulateCpuDraft,
  type MockDraftEngineConfig, type MockLeagueHistoryModel,
} from '@fantasy-draft/shared/draft';
import { WorkspaceTestProvider } from '@/workspace/workspace-test-helpers';
import { getDraftView } from '@/workspace/useDraftView';
import { VISUAL_PLAYERS } from '@/visual/VisualApp';

import { clampBranchPick, MockDraftControls } from './MockDraftControls';
import { MockDraftAutoAdvance } from './mock-auto-advance';

function player(index: number): Player {
  const base = VISUAL_PLAYERS[0];
  if (!base) throw new Error('Missing player fixture');
  return { ...base, id: `wr-${String(index)}`, name: `Receiver ${String(index)}`, position: 'WR', ecrRank: asRank(index) };
}

const receivers = Array.from({ length: 40 }, (_, index) => player(index + 1));
let players: readonly Player[] = receivers;
let historyModel: MockLeagueHistoryModel | null = null;

vi.mock('@/hooks/useLeagueTimingEvidence', () => ({
  useLeagueTimingEvidence: () => ({ model: historyModel }),
}));
vi.mock('@/hooks/usePlayerData', () => ({
  usePlayerDataQuery: () => ({ players, isLoading: false }),
}));

let container: HTMLDivElement;
let root: Root;
let store: DraftStoreApi;

// MockDraftAutoAdvance sits above the routes; the controls exist only on the draft board.
function render({ onBoard, sessionMode = 'mock' }: { readonly onBoard: boolean; readonly sessionMode?: DraftSessionMode }): void {
  act(() => {
    root.render(createElement(WorkspaceTestProvider, {
      store,
      children: createElement(
        Fragment,
        null,
        createElement(MockDraftAutoAdvance),
        onBoard
          ? createElement(MockDraftControls, { players, isMockReady: true, sessionMode })
          : null
      ),
    }));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  players = receivers;
  historyModel = null;
  store = createDraftStore();
  useLeagueSetupStore.setState({ profile: 'quick-mock', quickMock: DEFAULT_QUICK_MOCK });
  store.getState().setConfig({ totalTeams: 4, myPickPosition: 3 });
  store.getState().setMockSettings({ cpuPickPace: 'watch', survivalIterations: 25 });
  store.getState().setSessionMode('mock');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
  vi.useRealTimers();
});

function advance(ms: number): void {
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    act(() => { vi.advanceTimersByTime(100); });
  }
}

function draftMyPick(): void {
  const next = players.find((item) => !getDraftView(store).draftedPlayerIds.has(item.id));
  if (!next) throw new Error('No players left');
  act(() => {
    store.getState().markPlayerDrafted(next.id, next.name, next.position, 2, 'Team 3');
  });
}

function button(label: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll('button'))
    .find((element) => element.textContent.trim() === label);
  if (!match) throw new Error(`Missing button ${label}`);
  return match;
}

/** Buttons and fields in the open dialog, which renders in a portal outside the container. */
function dialogButton(label: string): HTMLButtonElement | undefined {
  return Array.from(document.body.querySelectorAll('button'))
    .find((element) => element.textContent.trim() === label);
}

function field(label: string): HTMLInputElement {
  const input = Array.from(document.body.querySelectorAll('label'))
    .find((element) => element.textContent.trim() === label)
    ?.querySelector('input');
  if (!input) throw new Error(`Missing field ${label}`);
  return input;
}

const setInputValue = (input: HTMLInputElement, value: string): void => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

/** Selects the field's text and types over it one key at a time, the way a person does, then leaves it. */
function typeInto(input: HTMLInputElement, text: string): void {
  act(() => { input.focus(); });
  for (let index = 0; index < text.length; index += 1) {
    act(() => { setInputValue(input, index === 0 ? text.charAt(0) : input.value + text.charAt(index)); });
  }
  act(() => { input.blur(); });
}

describe('mock draft rules', () => {
  it('commits a typed team count once, without clamping each keystroke or moving the draft slot', () => {
    store.getState().setSessionMode('setup');
    store.getState().setConfig({ myPickPosition: 3 });
    render({ onBoard: true, sessionMode: 'setup' });
    act(() => { button('Start mock').click(); });
    typeInto(field('Teams'), '10');
    expect(field('Teams').value).toBe('10');
    expect(store.getState().config).toMatchObject({ totalTeams: 10, myPickPosition: 3 });
    expect(useLeagueSetupStore.getState().quickMock.totalTeams).toBe(10);
  });

  it('offers numbers as lists on a phone, and keeps the slot within a smaller league', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    store.getState().setSessionMode('setup');
    store.getState().setConfig({ totalTeams: 12, myPickPosition: 12 });
    render({ onBoard: true, sessionMode: 'setup' });
    act(() => { button('Start mock').click(); });
    const list = (name: string): HTMLSelectElement => {
      const select = [...document.body.querySelectorAll('label')].find((label) => label.firstElementChild?.textContent === name)?.querySelector('select');
      if (!select) throw new Error(`No list "${name}"`);
      return select;
    };
    expect([...list('Your draft slot').options].at(-1)?.value).toBe('12');
    act(() => {
      list('Teams').value = '10';
      list('Teams').dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(list('Your draft slot').value).toBe('10');
    expect([...list('Your draft slot').options].at(-1)?.value).toBe('10');
    expect(store.getState().config).toMatchObject({ totalTeams: 10, myPickPosition: 10 });
    vi.unstubAllGlobals();
  });

  it('keeps rounds and scoring with the team count in the start dialog', () => {
    store.getState().setSessionMode('setup');
    render({ onBoard: true, sessionMode: 'setup' });
    act(() => { button('Start mock').click(); });
    typeInto(field('Rounds'), '18');
    act(() => { dialogButton('Start mock draft')?.click(); });
    expect(useLeagueSetupStore.getState().quickMock.totalRounds).toBe(18);
    expect(store.getState().config.totalRounds).toBe(18);
    expect(store.getState().sessionMode).toBe('mock');
  });

  it('saves points per carry with the mock rules', () => {
    store.getState().setSessionMode('setup');
    render({ onBoard: true, sessionMode: 'setup' });
    act(() => { button('Start mock').click(); });
    const select = document.body.querySelector<HTMLSelectElement>('#mock-rules-carry');
    if (!select) throw new Error('Missing points per carry');
    expect(select.value).toBe('0');
    act(() => {
      select.value = '0.2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const { quickMock } = useLeagueSetupStore.getState();
    expect(quickMock.rushAttempt).toBe(0.2);
    expect(createQuickMockSettings(quickMock).scoringRules.rushing.attemptBonus).toBe(0.2);
  });

  it('asks before Restart clears picks, then closes and lets the CPU draft again', () => {
    render({ onBoard: true });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);

    act(() => { button('Settings').click(); });
    act(() => { dialogButton('Restart')?.click(); });
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('Clears 2 picks. Rules, slot, and pace stay.');
    expect(store.getState().draftHistory).toHaveLength(2);

    act(() => { dialogButton('Clear and restart')?.click(); });
    expect(store.getState().draftHistory).toEqual([]);
    expect(dialogButton('Return to board')).toBeUndefined();
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);
  });

  it('restarts without asking when there is nothing to clear', () => {
    render({ onBoard: true });
    act(() => { button('Settings').click(); });
    act(() => { dialogButton('Restart')?.click(); });
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
    expect(dialogButton('Return to board')).toBeUndefined();
  });

  it('applies rule changes made after the first pick when the mock restarts', () => {
    render({ onBoard: true });
    advance(3000);
    act(() => { button('Settings').click(); });
    typeInto(field('Teams'), '6');
    expect(store.getState().config.totalTeams).toBe(4);

    act(() => { dialogButton('Restart with new rules')?.click(); });
    act(() => { dialogButton('Clear and restart')?.click(); });
    expect(store.getState().draftHistory).toEqual([]);
    expect(store.getState().config).toMatchObject({ totalTeams: 6, myPickPosition: 3 });
  });

  it('offers Discard changes instead of Return to board when mid-draft rules are edited', () => {
    render({ onBoard: true });
    advance(3000);
    act(() => { button('Settings').click(); });
    expect(dialogButton('Return to board')).toBeDefined();
    typeInto(field('Teams'), '6');
    expect(dialogButton('Return to board')).toBeUndefined();

    act(() => { dialogButton('Discard changes')?.click(); });
    expect(dialogButton('Discard changes')).toBeUndefined();
    expect(store.getState().config.totalTeams).toBe(4);
    expect(store.getState().draftHistory).toHaveLength(2);
    act(() => { button('Settings').click(); });
    expect(field('Teams').value).toBe('4');
  });

  it('says Clear and exit clears the mock before leaving it', () => {
    render({ onBoard: true });
    advance(3000);
    act(() => { button('Settings').click(); });
    act(() => { dialogButton('Clear and exit')?.click(); });
    expect(store.getState().sessionMode).toBe('mock');
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('Returns to the preview.');

    act(() => { dialogButton('Clear and exit')?.click(); });
    expect(store.getState().sessionMode).toBe('setup');
    expect(store.getState().draftHistory).toEqual([]);
  });
});

describe('mock settings dialog on a short phone screen', () => {
  it('focuses the main action without scrolling the form, so the dialog opens at its title', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    render({ onBoard: true });
    act(() => { button('Settings').click(); });
    const primary = dialogButton('Return to board');
    expect(document.activeElement).toBe(primary);
    expect(focus.mock.contexts.map((context, index) => [context, focus.mock.calls[index]?.[0]]))
      .toContainEqual([primary, { preventScroll: true }]);
    focus.mockRestore();
  });

  it('keeps the footer actions and restart confirmation outside the scrolling body', () => {
    render({ onBoard: true });
    advance(3000);
    act(() => { button('Settings').click(); });
    act(() => { dialogButton('Restart')?.click(); });
    const body = document.body.querySelector('[data-slot="dialog-body"]');
    const pinned = [
      document.body.querySelector('[role="alert"]'),
      dialogButton('Cancel'),
      dialogButton('Clear and restart'),
    ];
    expect(body?.contains(dialogButton('Undo') ?? null)).toBe(true);
    for (const element of pinned) {
      expect(element?.closest('[role="dialog"]')).not.toBeNull();
      expect(body?.contains(element ?? null)).toBe(false);
    }
  });
});

describe('clampBranchPick', () => {
  it('keeps the current or an earlier pick', () => {
    expect(clampBranchPick(12, '5')).toBe(5);
    expect(clampBranchPick(12, '12')).toBe(12);
  });

  it('never branches past the current pick', () => {
    expect(clampBranchPick(12, '30')).toBe(12);
  });

  it('falls back to the current pick for unparseable input', () => {
    expect(clampBranchPick(12, '')).toBe(12);
  });
});

describe('mock draft auto-advance', () => {
  it('runs CPU picks to the user slot and resumes after the user drafts', () => {
    render({ onBoard: true });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);

    draftMyPick();
    advance(3000);
    // Snake order: picks 4 and 5 belong to CPU teams, pick 6 to slot 3.
    expect(getDraftView(store).currentPick).toBe(6);
    expect(store.getState().draftHistory.map((pick) => pick.source))
      .toEqual(['cpu', 'cpu', 'manual', 'cpu', 'cpu']);
  });

  it('follows linear draft order', () => {
    store.getState().setConfig({ draftType: 'linear' });
    render({ onBoard: true });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);

    draftMyPick();
    advance(3000);
    // Linear order repeats round one, so slot 3 picks again at 7, not 6.
    expect(getDraftView(store).currentPick).toBe(7);
    expect(store.getState().draftHistory.at(-1)?.teamIndex).toBe(1);
  });

  it('stays paused after the user pauses until they resume', () => {
    render({ onBoard: true });
    act(() => { button('Pause').click(); });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(1);

    act(() => { button('CPU pick').click(); });
    expect(getDraftView(store).currentPick).toBe(2);

    act(() => { button('Resume').click(); });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);
  });

  it('does not run CPU picks while the settings dialog is open', () => {
    render({ onBoard: true });
    act(() => { button('Settings').click(); });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(1);
  });

  it('does not branch past the current pick', () => {
    render({ onBoard: true });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);

    act(() => { button('Settings').click(); });
    const input = Array.from(document.body.querySelectorAll('label'))
      .find((label) => label.textContent.includes('Branch at overall pick'))
      ?.querySelector('input');
    if (!input) throw new Error('Missing branch input');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '96');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const create = Array.from(document.body.querySelectorAll('button'))
      .find((element) => element.textContent.trim() === 'Create branch');
    act(() => { create?.click(); });
    expect(getDraftView(store).currentPick).toBe(3);
    expect(store.getState().draftHistory).toHaveLength(2);
  });

  it('keeps the pause when the user leaves the draft board', () => {
    render({ onBoard: true });
    act(() => { button('Pause').click(); });
    render({ onBoard: false });
    render({ onBoard: true });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(1);
  });

  it('continues after a pick made away from the draft board', () => {
    render({ onBoard: false });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);

    draftMyPick();
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(6);
  });

  it('holds an undone keeper slot until the user resumes', () => {
    store.getState().preloadKeepers([{
      playerId: 'keeper-1', playerName: 'Keeper', position: 'RB', teamIndex: 0, round: 1, isMyKeeper: false,
    }]);
    render({ onBoard: true });
    advance(3000);
    expect(store.getState().draftHistory.map((pick) => pick.source)).toEqual(['keeper', 'cpu']);

    act(() => {
      store.getState().undoLastPick();
      store.getState().undoLastPick();
    });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(1);
    expect(store.getState().draftHistory).toEqual([]);

    act(() => { button('Resume').click(); });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);
  });

  it('runs a CPU pick at a keeper slot whose keeper Provider Truth drafted earlier', () => {
    // Snake order: pick 7 is team 2's round-2 slot; Provider Truth took the keeper at pick 6.
    store.getState().preloadKeepers([{
      playerId: 'keeper-1', playerName: 'Keeper', position: 'TE', teamIndex: 1, round: 2, isMyKeeper: false,
    }]);
    store.getState().reconcileSyncedPicks([1, 2, 3, 4, 5, 6].map((pickNumber) => {
      const teamIndex = [0, 1, 2, 3, 3, 2][pickNumber - 1] ?? 0;
      return {
        pickNumber,
        playerId: pickNumber === 6 ? 'keeper-1' : `synced-${String(pickNumber)}`,
        playerName: pickNumber === 6 ? 'Keeper' : `Synced ${String(pickNumber)}`,
        position: pickNumber === 6 ? 'TE' : 'RB',
        teamIndex,
        teamName: `Team ${String(teamIndex + 1)}`,
        isMyPick: teamIndex === 2,
      };
    }), 7);
    render({ onBoard: true });
    advance(3000);

    const history = store.getState().draftHistory;
    expect(history.map((pick) => pick.pickNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(history.find((pick) => pick.pickNumber === 7)).toMatchObject({ source: 'cpu', teamIndex: 1 });
    expect(getDraftView(store).currentPick).toBe(11);
  });

  it('stops for the user at their keeper slot when Provider Truth drafted the keeper earlier', () => {
    // Snake order: pick 6 is the user's round-2 slot; Provider Truth took the keeper at pick 5.
    store.getState().preloadKeepers([{
      playerId: 'keeper-1', playerName: 'Keeper', position: 'TE', teamIndex: 2, round: 2, isMyKeeper: true,
    }]);
    store.getState().reconcileSyncedPicks([1, 2, 3, 4, 5].map((pickNumber) => {
      const teamIndex = [0, 1, 2, 3, 3][pickNumber - 1] ?? 0;
      return {
        pickNumber,
        playerId: pickNumber === 5 ? 'keeper-1' : `synced-${String(pickNumber)}`,
        playerName: pickNumber === 5 ? 'Keeper' : `Synced ${String(pickNumber)}`,
        position: pickNumber === 5 ? 'TE' : 'RB',
        teamIndex,
        teamName: `Team ${String(teamIndex + 1)}`,
        isMyPick: teamIndex === 2,
      };
    }), 6);
    render({ onBoard: true });
    advance(3000);

    expect(store.getState().draftHistory.map((pick) => pick.pickNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(getDraftView(store)).toMatchObject({ currentPick: 6, isMyTurn: true, canDraft: true });
  });

  it('holds keeper slots while the settings dialog is open', () => {
    store.getState().preloadKeepers([{
      playerId: 'keeper-1', playerName: 'Keeper', position: 'RB', teamIndex: 0, round: 1, isMyKeeper: false,
    }]);
    render({ onBoard: true });
    act(() => { button('Settings').click(); });
    advance(3000);
    expect(store.getState().draftHistory).toEqual([]);
  });
});

describe('what the mock hands to the engine', () => {
  const mixed = receivers.map((item, index): Player => ({
    ...item, position: index % 2 === 0 ? 'RB' : 'WR', marketAdp: index + 1, leagueAdjustedMarketRank: undefined,
  }));
  const runsOnReceivers: MockLeagueHistoryModel = { positions: { WR: { top50RateDelta: 0.5 } } };
  const engineConfig = (): MockDraftEngineConfig => {
    const { config, mockSettings } = store.getState();
    return {
      totalTeams: config.totalTeams, totalRounds: config.totalRounds, myPickPosition: config.myPickPosition, draftType: config.draftType,
      rosterRequirements: config.rosterRequirements, randomness: mockSettings.randomness, seed: mockSettings.seed,
    };
  };

  beforeEach(() => {
    players = mixed;
    historyModel = runsOnReceivers;
  });

  it('drafts CPU picks with the board randomness, seed, and league history', () => {
    store.getState().setMockSettings({ randomness: 1, seed: 7 });
    const expected = (config: Partial<MockDraftEngineConfig>, model: MockLeagueHistoryModel | null): string[] => simulateCpuDraft({
      players, keepers: [], config: { ...engineConfig(), ...config }, historyModel: model, freshSelectionLimit: 2,
    }).map((pick) => pick.playerId);
    render({ onBoard: false });
    advance(3000);

    const drafted = store.getState().draftHistory.map((pick) => pick.playerId);
    expect(drafted).toEqual(expected({}, historyModel));
    // Each setting matters here, so leaving one out would change the picks.
    expect(drafted).not.toEqual(expected({ randomness: 0 }, historyModel));
    expect(drafted).not.toEqual(expected({ seed: 8 }, historyModel));
    expect(drafted).not.toEqual(expected({}, null));
  });

  it('saves the odds of one full simulation, with keepers and league history, though it runs in small batches', () => {
    store.getState().preloadKeepers([
      { playerId: 'kept-cpu', playerName: 'Kept', position: 'TE', teamIndex: 1, round: 1, isMyKeeper: false },
    ]);
    const survival = (keepers: Parameters<typeof estimateMockSurvivalProbabilities>[0]['keepers'], model: MockLeagueHistoryModel | null) =>
      estimateMockSurvivalProbabilities({
        players, draftedPlayerIds: getDraftView(store).draftedPlayerIds, history: [], keepers, currentPick: 1,
        config: engineConfig(), historyModel: model, iterations: 25,
      });
    // Paused at pick 1, so the estimate under test is for an untouched board.
    store.getState().setMockAutoAdvancePaused(true);
    render({ onBoard: true });
    advance(1000);

    const saved = store.getState().mockSurvivalProbabilities;
    const keepers = getDraftView(store).effectiveKeepers;
    const expected = survival(keepers, historyModel);
    expect(Object.keys(saved)).toHaveLength(players.length);
    for (const [playerId, probability] of Object.entries(expected)) expect(saved[playerId]).toBeCloseTo(probability, 5);
    expect(expected).not.toEqual(survival([], historyModel));
    expect(expected).not.toEqual(survival(keepers, null));
  });

  it('names the pick after a kept one as the survival target', () => {
    // Slot 3 of 4 picks 3, 6, and 11; the keeper takes pick 6.
    store.getState().preloadKeepers([
      { playerId: 'kept-mine', playerName: 'Kept', position: 'TE', teamIndex: 2, round: 2, isMyKeeper: true },
    ]);
    render({ onBoard: true });
    advance(3000);
    expect(getDraftView(store).currentPick).toBe(3);
    act(() => { button('Settings').click(); });
    expect(document.body.textContent).toContain('Available at 3.03');
  });

  it('pauses when no CPU candidate is left to draft', () => {
    players = mixed.slice(0, 1);
    render({ onBoard: false });
    advance(3000);
    expect(store.getState().draftHistory).toHaveLength(1);
    expect(store.getState().mockAutoAdvance.paused).toBe(true);
  });
});
