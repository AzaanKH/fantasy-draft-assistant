/** Where a phone's draft panel rests: over the whole board, below its live rounds, or out of its way. */
export type PanelStop = 'list' | 'split' | 'board';

const STOPS: readonly PanelStop[] = ['list', 'split', 'board'];
/** Faster than this (px per ms) is a flick: the panel goes one stop its way, however short the pull. */
const FLICK_VELOCITY = 0.5;
/** A finger held still this long (ms) before lifting has changed its mind: the flick no longer counts. */
const FLICK_EXPIRES = 80;
/** The board's gap between rounds, and how much of the next round shows, so the board reads as scrollable. */
const ROUND_GAP = 4;
const PEEK = 14;
const BOARD_SHARE = 0.34;

/** The split panel starts below whole rounds of the board, never through the middle of one. */
export function splitPanelTop(roomHeight: number, headerHeight: number, roundHeight: number): number {
  const rounds = Math.max(1, Math.floor((roomHeight * BOARD_SHARE - headerHeight) / (roundHeight + ROUND_GAP)));
  // Enlarged text can leave a room too short for even that.
  return Math.min(headerHeight + ROUND_GAP + rounds * (roundHeight + ROUND_GAP) + PEEK, roomHeight / 2);
}

export function nextPanelStop({ tops, startTop, top, velocity, heldMs }: {
  readonly tops: Readonly<Record<PanelStop, number>>;
  readonly startTop: number;
  readonly top: number;
  /** px per ms, positive downwards. */
  readonly velocity: number;
  readonly heldMs: number;
}): PanelStop {
  if (Math.abs(velocity) > FLICK_VELOCITY && heldMs < FLICK_EXPIRES) {
    return velocity > 0
      ? STOPS.find((stop) => tops[stop] > Math.max(top, startTop)) ?? 'board'
      : [...STOPS].reverse().find((stop) => tops[stop] < Math.min(top, startTop)) ?? 'list';
  }
  return STOPS.reduce((nearest, stop) => Math.abs(tops[stop] - top) < Math.abs(tops[nearest] - top) ? stop : nearest);
}
