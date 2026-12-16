import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BeforeYourPickRail, PickStrip, UpcomingPicks, type BeforeYourPickData } from './AssistantRail';
import { formatNextTurn, type PickTile } from './assistant-context';

const tile = (pick: number, teamName = `Team ${String(pick)}`, onClock = false): PickTile =>
  ({ pick, label: `1.${String(pick).padStart(2, '0')}`, teamIndex: pick - 1, teamName, openSlots: [{ group: 'TE', count: 1 }, { group: 'WR', count: 2 }], onClock });
const rail = (overrides: Partial<BeforeYourPickData> = {}): BeforeYourPickData => ({
  preview: false,
  tiles: [tile(6, 'Team 6', true), tile(7), tile(8)],
  mine: { label: '1.09', picksAway: 3, openSlots: [{ group: 'QB', count: 1 }] },
  justPicked: [
    { pickNumber: 4, label: '1.04', teamName: 'Team 4', playerName: 'Puka Nacua', position: 'WR' },
    { pickNumber: 5, label: '1.05', teamName: 'You', playerName: 'Christian McCaffrey', position: 'RB' },
  ],
  takeaway: '3 of 3 need a TE',
  ...overrides,
});
const renderRail = (data: BeforeYourPickData | undefined): string =>
  renderToStaticMarkup(createElement(BeforeYourPickRail, { rail: data, queueCount: 2, onRevealQueue: () => undefined }));

describe('the Before your pick rail', () => {
  it('shows who just picked, a tile per pick through yours, and the takeaway with the % caveat', () => {
    const html = renderRail(rail());
    expect(html).toContain('data-just-picked');
    expect(html).toContain('<b>Nacua</b>');
    expect(html.match(/class="rec-pick"/g) ?? []).toHaveLength(4);
    expect(html).toMatch(/class="rec-pick" data-clock=""[^>]*><b>1\.06<\/b>/);
    expect(html).toMatch(/data-mine=""[^>]*><b>1\.09<\/b><span><span class="sr-only">Your pick, <\/span>In 3/);
    expect(html).toContain('data-takeaway="" title="Context only; not used in the % estimates."><b>3 of 3</b> need a TE');
    expect(html).not.toContain('rec-attention');
    expect(html).toContain('Queue (2) &amp; roster');
  });

  it('names the next five picks, then counts the rest before yours', () => {
    const tiles = Array.from({ length: 9 }, (_, index) => tile(index + 1));
    const html = renderRail(rail({ tiles }));
    expect(html.match(/class="rec-pick"/g) ?? []).toHaveLength(6);
    expect(html).toContain('+4<span class="sr-only"> more</span>');
  });

  it('hides an empty Just picked and says back to back when nobody picks between your turns', () => {
    const html = renderRail(rail({ tiles: [], justPicked: [], takeaway: null }));
    expect(html).not.toContain('data-just-picked');
    expect(html).toContain('Back to back');
  });

  it('collapses to one short line in preview', () => {
    const html = renderRail(rail({ preview: true, takeaway: null }));
    expect(html).not.toContain('rec-picks');
    expect(html).not.toContain('data-just-picked');
    expect(html).toContain('Your first pick: 1.09');
    expect(renderRail(rail({ preview: true }))).toContain('<b>3 of 3</b> need a TE');
  });

  it('shows no timing text and no tiles after your final pick', () => {
    const html = renderRail(rail({ mine: null, tiles: [], takeaway: null }));
    expect(html).not.toContain('rec-picks');
    expect(html).not.toMatch(/In \d|first pick|Back to back/);
    expect(html).toContain('data-just-picked');
  });

  it('keeps its Queue button while loading', () => {
    expect(renderRail(undefined)).toContain('disabled=""');
  });
});

describe('the phone strip', () => {
  it('collapses the middle picks but keeps you, and jumps to the rail', () => {
    const tiles = Array.from({ length: 9 }, (_, index) => tile(index + 1));
    const html = renderToStaticMarkup(createElement(PickStrip, { rail: rail({ tiles }) }));
    expect(html).toContain('href="#before-your-pick"');
    expect(html.match(/class="rec-pick"/g) ?? []).toHaveLength(4);
    expect(html).toContain('+6');
    expect(html).toContain('data-mine');
    expect(html).toContain('<b>3 of 3</b> need a TE');
  });

  it('is not shown after your final pick', () => {
    expect(renderToStaticMarkup(createElement(PickStrip, { rail: rail({ mine: null }) }))).toBe('');
  });
});

describe('the dock lists every pick before yours', () => {
  it('lists each pick in order with its open slots, then yours, under a projected order', () => {
    const tiles = Array.from({ length: 9 }, (_, index) => tile(index + 1));
    const html = renderToStaticMarkup(createElement(UpcomingPicks, { rail: rail({ tiles }), viewedPosition: 'TE' }));
    expect(html.match(/<li>/g) ?? []).toHaveLength(10);
    expect(html).toContain('Projected order');
    expect(html).toContain('WR ×2');
    expect(html).toContain('9 of 9</strong> still need a starting TE.');
  });
});

describe('the next turn is stated once, in the bar at the top of the page', () => {
  it('counts to the turn itself and names its pick', () => {
    expect(formatNextTurn(23, '2.12')).toBe('Next turn in 23 picks (2.12)');
    expect(formatNextTurn(1, '2.01')).toBe('Next turn in 1 pick (2.01)');
  });

  it('is not repeated by the rail or the dock', () => {
    expect(renderRail(rail())).not.toContain('Next turn');
    expect(renderToStaticMarkup(createElement(UpcomingPicks, { rail: rail(), viewedPosition: null }))).not.toContain('Next turn');
  });
});
