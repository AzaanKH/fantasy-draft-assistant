// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AnalysisPinProbe } from './AnalysisPinProbe';

type Callback = (entries: { contentRect: { width: number } }[]) => void;
const observers: { callback: Callback; targets: Element[] }[] = [];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    readonly record: { callback: Callback; targets: Element[] };
    constructor(callback: Callback) { this.record = { callback, targets: [] }; observers.push(this.record); }
    observe(target: Element) { this.record.targets.push(target); }
    disconnect() { this.record.targets = []; }
  });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => { root.unmount(); }); container.remove(); observers.length = 0; vi.unstubAllGlobals(); });

/** The probe's width as the stylesheet sets it: 1px while --rec-pin-room is negative, 0 otherwise. */
function probeWidth(width: number): void {
  act(() => { for (const observer of observers) observer.callback(observer.targets.map(() => ({ contentRect: { width } }))); });
}

it('flows the pinned box while its probe has width, and pins it again once the probe is 0 wide', () => {
  act(() => { root.render(createElement('div', { 'data-testid': 'side' }, createElement(AnalysisPinProbe))); });
  const side = container.querySelector<HTMLElement>('[data-testid="side"]');
  if (!side) throw new Error('not rendered');
  expect(observers[0]?.targets).toEqual([side.querySelector('.rec-pin-probe')]);
  expect(side.hasAttribute('data-in-flow')).toBe(false);

  // Too short to pin (from any cause: a resize, the sticky header, the root font size): the probe widens.
  probeWidth(1);
  expect(side.hasAttribute('data-in-flow')).toBe(true);
  probeWidth(0);
  expect(side.hasAttribute('data-in-flow')).toBe(false);

  // Unmounted, the box stops being watched.
  act(() => { root.render(createElement('div', { 'data-testid': 'side' })); });
  expect(observers[0]?.targets).toEqual([]);
});

it('stays pinned without ResizeObserver', () => {
  vi.stubGlobal('ResizeObserver', undefined);
  act(() => { root.render(createElement('div', { 'data-testid': 'side' }, createElement(AnalysisPinProbe))); });
  expect(container.querySelector('[data-testid="side"]')?.hasAttribute('data-in-flow')).toBe(false);
});
