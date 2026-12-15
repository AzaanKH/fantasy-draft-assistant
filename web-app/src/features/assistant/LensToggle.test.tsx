import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LensToggle } from './AssistantLayout';

describe('Decision Lens toggle', () => {
  it('offers Fits my roster first, then Best value and Best overall, and marks the selected lens', () => {
    const markup = renderToStaticMarkup(createElement(LensToggle, { lens: 'ranked-fit', onChange: () => undefined }));
    const buttons = [...markup.matchAll(/aria-pressed="(true|false)"[^>]*>([^<]+)</g)].map(([, pressed, label]) => [label, pressed]);
    expect(buttons).toEqual([['Fits my roster', 'true'], ['Best value', 'false'], ['Best overall', 'false']]);
  });

  it('explains on each button, in one plain sentence, what that lens ranks by', () => {
    const markup = renderToStaticMarkup(createElement(LensToggle, { lens: 'best-pick', onChange: () => undefined }));
    const tooltips = new Map([...markup.matchAll(/<button[^>]*title="([^"]+)"[^>]*>([^<]+)</g)].map(([, title = '', label = '']) => [label, title] as const));
    expect([...tooltips.keys()]).toEqual(['Fits my roster', 'Best value', 'Best overall']);
    expect(tooltips.get('Fits my roster')).toBe('The highest-ranked player who still fits your starting lineup.');
    expect(tooltips.get('Best value')).toBe('The most points over the player you would get later.');
    expect(tooltips.get('Best overall')).toBe('The highest-ranked player left, whatever your roster needs.');
    // No jargon in the labels or their tooltips.
    expect([...tooltips].flat().join(' ')).not.toMatch(/anchor|legal roster|lens/i);
  });
});
