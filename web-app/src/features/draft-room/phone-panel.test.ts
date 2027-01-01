import { expect, it } from 'vitest';
import { nextPanelStop } from './phone-panel';

const tops = { list: 0, split: 178, board: 500 };

it.each([
  { gesture: 'a slow pull settles at the nearest stop', startTop: 178, top: 70, velocity: -0.1, heldMs: 10, stop: 'list' },
  { gesture: 'a short slow pull goes back', startTop: 178, top: 140, velocity: -0.1, heldMs: 10, stop: 'split' },
  { gesture: 'a flick down goes one stop', startTop: 0, top: 30, velocity: 1, heldMs: 10, stop: 'split' },
  { gesture: 'a flick up from the board goes one stop', startTop: 500, top: 470, velocity: -1, heldMs: 10, stop: 'split' },
  { gesture: 'a flick past the last stop stays there', startTop: 178, top: 500, velocity: 1, heldMs: 10, stop: 'board' },
  { gesture: 'a flick held still no longer counts', startTop: 178, top: 150, velocity: -1, heldMs: 200, stop: 'split' },
])('$gesture', ({ startTop, top, velocity, heldMs, stop }) => {
  expect(nextPanelStop({ tops, startTop, top, velocity, heldMs })).toBe(stop);
});
