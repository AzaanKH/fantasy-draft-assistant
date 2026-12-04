// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAnalysisPin } from './useAnalysisPin';

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => { root.unmount(); }); container.remove(); document.documentElement.style.removeProperty('--draft-header-height'); });

function Pinned(): React.ReactElement {
  return createElement('div', { ref: useAnalysisPin<HTMLDivElement>(), 'data-testid': 'side' });
}

it('stays pinned where the room cannot be read, and flows while the room is negative', async () => {
  act(() => { root.render(createElement(Pinned)); });
  const side = container.querySelector<HTMLElement>('[data-testid="side"]');
  if (!side) throw new Error('not rendered');
  expect(side.hasAttribute('data-in-flow')).toBe(false);

  // A shorter window: re-read on resize.
  side.style.setProperty('--rec-pin-room', '-12px');
  act(() => { window.dispatchEvent(new Event('resize')); });
  expect(side.hasAttribute('data-in-flow')).toBe(true);

  // The sticky header (or the root font size) changes: re-read when the root's style does.
  side.style.setProperty('--rec-pin-room', '40px');
  document.documentElement.style.setProperty('--draft-header-height', '57px');
  await act(async () => { await Promise.resolve(); });
  expect(side.hasAttribute('data-in-flow')).toBe(false);
});
