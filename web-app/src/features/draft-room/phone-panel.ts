/** Where a phone's draft panel rests: over the whole board, below its live rounds, or out of its way. */
export type PanelStop = 'list' | 'split' | 'board';

const STOPS: readonly PanelStop[] = ['list', 'split', 'board'];
/** Faster than this (px per ms) is a flick: the panel goes one stop its way, however short the pull. */
const FLICK_VELOCITY = 0.5;
/** A finger held still this long (ms) before lifting has changed its mind: the flick no longer counts. */
const FLICK_EXPIRES = 80;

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
