import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LensToggle } from './AssistantLayout';

describe('Decision Lens toggle', () => {
  it('offers Ranked Fit first, then Best Pick and Best Player, and marks the selected lens', () => {
    const markup = renderToStaticMarkup(createElement(LensToggle, { lens: 'ranked-fit', onChange: () => undefined }));
    const buttons = [...markup.matchAll(/aria-pressed="(true|false)"[^>]*>([^<]+)</g)].map(([, pressed, label]) => [label, pressed]);
    expect(buttons).toEqual([['Ranked Fit', 'true'], ['Best Pick', 'false'], ['Best Player', 'false']]);
  });

  it('explains on each button what that lens ranks by', () => {
    const markup = renderToStaticMarkup(createElement(LensToggle, { lens: 'best-pick', onChange: () => undefined }));
    const tooltips = new Map([...markup.matchAll(/<button[^>]*title="([^"]+)"[^>]*>([^<]+)</g)].map(([, title = '', label = '']) => [label, title] as const));
    expect([...tooltips.keys()]).toEqual(['Ranked Fit', 'Best Pick', 'Best Player']);
    expect(tooltips.get('Ranked Fit')).toMatch(/^.+ order among players who keep a legal roster$/);
    expect(tooltips.get('Best Pick')).toBe('League value, roster fit and draft timing');
    expect(tooltips.get('Best Player')).toMatch(/^Player quality \(.+\), without roster or timing$/);
  });
});
