// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { getHeadshotLabel, PlayerHeadshot } from './PlayerHeadshot';

it('labels a missing headshot with initials, and a defense with its team', () => {
  expect(getHeadshotLabel('CeeDee Lamb', 'WR')).toBe('CL');
  expect(getHeadshotLabel('HOU Defense', 'DEF', 'HOU')).toBe('HOU');
  expect(getHeadshotLabel('Houston Texans', 'DEF')).toBe('HOU');
});

it('keeps the initials under a photo that has not loaded, so a slow or blocked image never leaves a blank circle', () => {
  const html = renderToStaticMarkup(createElement(PlayerHeadshot, { playerId: '4046', name: 'Patrick Mahomes', position: 'QB' }));
  expect(html).toContain('data-headshot-label="">PM</span>');
  // The photo starts hidden and only covers the label once it has loaded.
  expect(html).toMatch(/<img[^>]*class="[^"]*opacity-0/);
});

it('removes the fallback behind a loaded photo and restores it for a new or failed photo', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    act(() => { root.render(<PlayerHeadshot playerId="4046" name="Patrick Mahomes" position="QB" />); });
    act(() => { container.querySelector('img')?.dispatchEvent(new Event('load')); });
    expect(container.querySelector('[data-loaded] img')).not.toBeNull();
    expect(container.querySelector('[data-headshot-label]')).toBeNull();

    act(() => { root.render(<PlayerHeadshot playerId="9221" name="Jahmyr Gibbs" position="RB" />); });
    expect(container.querySelector('[data-loaded]')).toBeNull();
    expect(container.querySelector('[data-headshot-label]')?.textContent).toBe('JG');

    // A quick switch back creates a new image. Its previous load cannot hide the fallback.
    act(() => { root.render(<PlayerHeadshot playerId="4046" name="Patrick Mahomes" position="QB" />); });
    expect(container.querySelector('[data-loaded]')).toBeNull();
    expect(container.querySelector('[data-headshot-label]')?.textContent).toBe('PM');
    act(() => { container.querySelector('img')?.dispatchEvent(new Event('error')); });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-headshot-label]')?.textContent).toBe('PM');
  } finally {
    act(() => { root.unmount(); });
    vi.unstubAllGlobals();
  }
});
