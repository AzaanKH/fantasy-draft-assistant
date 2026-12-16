// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROSTER_REQUIREMENTS, POSITIONS, type Player, type Position } from '@fantasy-draft/shared/league';
import type { DraftDecisionView, Recommendation } from '@fantasy-draft/shared/draft';
import { asProbability, asRank, asVor } from '@fantasy-draft/shared/units';
import { VISUAL_PLAYERS } from '@/visual/VisualApp';
import { DecisionHero } from './DecisionHero';

const turn = vi.hoisted(() => ({ canDraft: true, pickInFlight: false, draftPlayer: vi.fn() }));
vi.mock('@/hooks/useDraftPlayerAction', () => ({
  useDraftPlayerAction: () => ({
    canDraft: turn.canDraft, canDraftPlayer: () => turn.canDraft, isMyTurn: turn.canDraft, draftPlayer: turn.draftPlayer,
    draftStatus: null, pickInFlight: turn.pickInFlight, origin: 'hero',
  }),
}));
vi.mock('@/features/draft-room/DraftTurnBanner', () => ({ useTurnStatus: () => null }));
vi.mock('./AssistantLayout', () => ({ HeroTopRow: () => null }));
vi.mock('@/lib/use-in-viewport', () => ({ useInViewport: () => [() => undefined, true] }));

function player(index: number): Player {
  const base = VISUAL_PLAYERS[0];
  if (!base) throw new Error('Missing player fixture');
  return { ...base, id: `wr-${String(index)}`, name: `Receiver ${String(index)}`, position: 'WR', ecrRank: asRank(index) };
}

function recommendation(source: Player): Recommendation {
  return {
    playerId: source.id, playerName: source.name, position: source.position, reason: 'Next-pick timing', score: 90,
    diagnostics: {
      expertRank: asRank(source.ecrRank), marketRank: source.ecrRank, marketDelta: 0, projectedPoints: 240,
      valueOverReplacement: asVor(40), tier: 1, tierRemaining: 3, nextPickSurvivalProbability: asProbability(0.4),
      nextPickNumber: 24, nextPickLabel: '2.12',
    },
  };
}

const players = [player(1), player(2), player(3)];
const playerById = new Map(players.map((item) => [item.id, item]));

function heroProps(leader: Player): ComponentProps<typeof DecisionHero> {
  const lead = recommendation(leader);
  const view: DraftDecisionView = {
    recommendations: [lead, ...players.filter((item) => item.id !== leader.id).map(recommendation)],
    preferred: lead,
    rankByPlayerId: new Map(),
    explanationByPlayerId: new Map(),
    selection: {} as DraftDecisionView['selection'],
  };
  const empty = { ...view, recommendations: [], preferred: null };
  return {
    view,
    output: { rankedFit: lead, bestPick: lead, bestPlayer: lead, decisionDivergenceFactor: null },
    lens: 'ranked-fit',
    onLensChange: () => undefined,
    byPosition: Object.fromEntries(POSITIONS.map((position) => [position, position === 'WR' ? view : empty])) as Record<Position, DraftDecisionView>,
    availabilityById: new Map(),
    playerById,
    seasonRangeById: new Map(),
    expertRanksById: new Map(),
    needs: [],
    roster: { players: [], requirements: DEFAULT_ROSTER_REQUIREMENTS },
    draft: { mode: 'mock', provider: null, nextPickLabel: '2.12' },
    pickTiles: [],
    onCompare: () => undefined,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  turn.canDraft = true;
  turn.pickInFlight = false;
  turn.draftPlayer.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

function render(leader: Player): void {
  act(() => { root.render(<DecisionHero {...heroProps(leader)} />); });
}

function draftButton(): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('.call-actions button.rec-action');
  if (!button) throw new Error('No Draft button in the hero');
  return button;
}

/** A pick from Receiver 1's Draft: it saves (Draft disabled), CPU teams pick (no Draft), then Receiver 2 is the call. */
function pickThenNextTurn(): void {
  draftButton().click();
  turn.pickInFlight = true;
  render(players[0] as Player);
  turn.pickInFlight = false;
  turn.canDraft = false;
  render(players[1] as Player);
  turn.canDraft = true;
  render(players[1] as Player);
}

it('keeps the call mounted across a pick, so its Draft button is the same element', () => {
  render(players[0] as Player);
  const swap = container.querySelector('.call-swap');
  render(players[1] as Player);
  expect(container.querySelector('.call-swap')).toBe(swap);
  expect(draftButton().textContent).toContain('Draft');
});

it('moves focus to the new call’s Draft button after a pick made from the focused Draft button', () => {
  render(players[0] as Player);
  draftButton().focus();
  pickThenNextTurn();
  expect(turn.draftPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'wr-1' }));
  expect(container.querySelector('.call-name')?.textContent).toContain('Receiver 2');
  expect(document.activeElement).toBe(draftButton());
});

it('leaves focus alone when the pick did not start from the focused Draft button', () => {
  const elsewhere = document.createElement('button');
  document.body.append(elsewhere);
  try {
    render(players[0] as Player);
    pickThenNextTurn();
    expect(document.activeElement).not.toBe(draftButton());
  } finally {
    elsewhere.remove();
  }
});

it('never takes focus back from where the user moved it while waiting for the turn', () => {
  const elsewhere = document.createElement('button');
  document.body.append(elsewhere);
  try {
    render(players[0] as Player);
    draftButton().focus();
    draftButton().click();
    turn.canDraft = false;
    render(players[1] as Player);
    elsewhere.focus();
    turn.canDraft = true;
    render(players[1] as Player);
    expect(document.activeElement).toBe(elsewhere);
  } finally {
    elsewhere.remove();
  }
});

describe('season range row', () => {
  const leader = players[0] as Player;
  type Props = ComponentProps<typeof DecisionHero>;
  function renderRow(seasonRangeById: Props['seasonRangeById'], experts?: { best: number; worst: number; average: number }): HTMLElement | null {
    const expertRanksById = new Map(experts ? [[leader.id, experts]] : []);
    act(() => { root.render(<DecisionHero {...heroProps(leader)} seasonRangeById={seasonRangeById} expertRanksById={expertRanksById} />); });
    return container.querySelector('.call-range');
  }

  it('writes the range and the experts\' average and span as text, with no agreement tag', () => {
    const row = renderRow(new Map([[leader.id, { floor: 259, projection: 284, ceiling: 313 }]]), { best: 11, worst: 57, average: 16.4 });
    expect(row?.textContent).toBe('Season range259313Proj 284Experts avg #16 · #11–#57');
    expect(row?.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Range 259 to 313, projection 284');
    expect(row?.textContent).not.toMatch(/Agree|Split/);
    // The track itself is drawing only: the label names the range.
    expect(row?.querySelector('.range-track')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('keeps the experts alone without a range, and drops a span whose ends are equal', () => {
    expect(renderRow(new Map(), { best: 31, worst: 31, average: 31 })?.textContent).toBe('Experts avg #31');
  });

  it('hides the row with neither half', () => {
    expect(renderRow(new Map())).toBeNull();
  });
});
