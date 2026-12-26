/**
 * Browser gate: the Assistant's suggestions, analysis geometry, cold load and failure recovery.
 */
import { type Browser, type Locator, type Page } from 'playwright';
import { ANALYSIS_MAX_HEIGHT, CARD_CHIP_SELECTOR, CARD_HEIGHT, COMPARE_DEFAULT_PHONE, COMPARE_LABEL_WIDTHS, LARGE_TEXT_DATASETS, LARGE_TEXT_ROOT, LARGE_TEXT_WIDTHS, MAX_CARD_CHIPS, MAX_COLD_LOAD_CLS, MIN_ANSWER_HEIGHT, MIN_CARD_NAME_WIDTH, MIN_SHORT_ANSWER_HEIGHT, MIN_POOL_ROWS_ABOVE_FOLD, MOCK_TIMEOUT_MS, ORIGIN, PINNED_ANALYSIS_WIDTH, RAIL_SUMMARY_HEIGHT, READING_ROOM_ROOTS, READING_ROOM_VIEWPORT, ROW_MAX_HEIGHT, ROW_MIN_HEIGHT, SHORT_WINDOW_ROOTS, SHORT_WINDOWS, SIDE_GAP, SUGGESTION_CARDS, TIER_CLOSE_HEIGHT, type GateTheme } from './config.js';
import { GateFailure, activateStorage, advanceMockToRound, assert, assertNoConsoleErrors, clippedText, forEachTheme, gateContext, gatePage, openPausedMockAssistant, startMockUntilOnClock, waitForAnimations, waitForPaint, waitForScrollSettled, watchErrors } from './harness.js';

/** How often the page states the analysis subject's timing facts, and whether the analysis follows the selected card. */
export async function decisionFacts(page: Page): Promise<{
  readonly decisions: number;
  readonly availability: number;
  readonly waitingCost: number;
  readonly fallback: number;
  readonly selectedCardPercent: number;
  readonly cardPercents: number;
  readonly cards: number;
  readonly timingSummaries: number;
  readonly analysisHeight: number;
  readonly vor: number;
  readonly subject: string;
  readonly selected: string;
  readonly cardChips: readonly number[];
  /** Figures ("45 pts", "72%") the verdict's reason states; the cost and the % each have their own place. */
  readonly reasonFigures: readonly string[];
  /** The waiting cost's value ("45.0 pts" → 45), and how often that figure appears elsewhere in the decision block. */
  readonly costRepeats: number;
}> {
  return page.evaluate((chips) => {
    const panel = document.querySelector('#rec-analysis-panel')?.textContent ?? '';
    return {
      // Scoped to the elements that state each fact, never the verdict's screen-reader rule text (its 50%/70%).
      decisions: document.querySelectorAll('.rec-workspace .rec-decision').length,
      availability: document.querySelectorAll('.rec-workspace [data-availability]').length,
      waitingCost: document.querySelectorAll('.rec-workspace [data-waiting-cost]').length,
      fallback: document.querySelectorAll('.rec-workspace [data-fallback]').length,
      // A numeric "72%", never a dash: the card's own estimate, read from its text rather than counted as an element.
      selectedCardPercent: [...document.querySelectorAll('.suggestion-row[data-selected] [data-card-availability] strong')].filter((figure) => /^\d{1,3}%$/.test(figure.textContent?.trim() ?? '')).length,
      cardPercents: [...document.querySelectorAll('.suggestion-row [data-card-availability] strong')].filter((figure) => /^\d{1,3}%$/.test(figure.textContent?.trim() ?? '')).length,
      cards: document.querySelectorAll('.suggestion-row').length,
      // A card's line adds a new fact; the chip and the big figure already say whether the player lasts.
      timingSummaries: [...document.querySelectorAll('.suggestion-row .suggestion-reason > p:first-child')].filter((line) => /%|gone by|still there|available at/i.test(line.textContent ?? '')).length,
      analysisHeight: Math.round((document.querySelector('.rec-side > .rec-analysis')?.getBoundingClientRect().height ?? 0) * 10) / 10,
      vor: panel.match(/VOR [+-]?\d/g)?.length ?? 0,
      subject: document.querySelector('.rec-analysis-name')?.textContent?.trim() ?? '',
      selected: document.querySelector('.suggestion-row[data-selected] .suggestion-select')?.textContent?.trim() ?? '',
      // Every chip a card shows (verdict, Details, reason, risk, injury), badges and position tags too (R8-3).
      cardChips: [...document.querySelectorAll('.suggestion-row')].map((card) => card.querySelectorAll(chips).length),
      reasonFigures: (document.querySelector('.rec-side .rec-decision-reason')?.textContent ?? '').match(/\d+(\.\d+)?\s?(pts?|points|%)/g) ?? [],
      costRepeats: (() => {
        const block = document.querySelector('.rec-side .rec-decision');
        const cost = /^(\d+)(\.\d)? pts$/.exec(block?.querySelector('[data-waiting-cost]')?.textContent?.trim() ?? '');
        if (!block || !cost) return 0;
        // Visible text outside the cost's own cell and the fallback (whose points are a different figure).
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let text = '';
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!parent || parent.closest('.sr-only, [data-waiting-cost], [data-fallback], [role="tooltip"]')) continue;
          text += ` ${node.textContent ?? ''}`;
        }
        const value = Number(`${cost[1] ?? ''}${cost[2] ?? ''}`);
        return [...text.matchAll(/(\d+(?:\.\d+)?)\s?(?:pts?|points)/g)].filter((match) => Math.round(Number(match[1])) === Math.round(value)).length;
      })(),
    };
  }, CARD_CHIP_SELECTOR);
}

/** The heights assistant.css intends for this window: the suggestions analysis and the tier drawer. */
export async function intendedAnalysisHeights(page: Page): Promise<{ readonly analysis: number; readonly drawer: number }> {
  const { innerHeight, header } = await page.evaluate(() => ({
    innerHeight: window.innerHeight,
    header: document.querySelector('.draft-app-header')?.getBoundingClientRect().height ?? 0,
  }));
  const available = innerHeight - header - 32;
  const summary = RAIL_SUMMARY_HEIGHT + SIDE_GAP;
  return {
    analysis: Math.min(ANALYSIS_MAX_HEIGHT, available - summary),
    drawer: Math.min(ANALYSIS_MAX_HEIGHT + TIER_CLOSE_HEIGHT, available),
  };
}

export async function assertSingleDecision(page: Page, label: string): Promise<void> {
  const facts = await decisionFacts(page);
  assert(facts.decisions === 1, `${label}: ${String(facts.decisions)} take-now-or-wait blocks; there must be exactly one`);
  const repeats = ([['waiting cost', facts.waitingCost], ['fallback', facts.fallback]] as const)
    .filter(([, times]) => times !== 1);
  assert(repeats.length === 0, `${label}: each timing fact must appear once: ${repeats.map(([fact, times]) => `${fact} ${String(times)}x`).join(', ')}`);
  // The card's big figure is the page's only availability display: every row shows it so they compare, and
  // neither the analysis nor a card's reason line restates it.
  // On first load the analysis explains the call's #1, which has no row, so no row is selected yet.
  assert(facts.cardPercents === facts.cards && (facts.selected === '' || facts.selectedCardPercent === 1), `${label}: ${String(facts.cardPercents)} of ${String(facts.cards)} cards show a numeric availability % (selected: ${String(facts.selectedCardPercent)})`);
  assert(facts.availability === 0, `${label}: the analysis repeats the card's availability figure`);
  assert(facts.timingSummaries === 0, `${label}: ${String(facts.timingSummaries)} card reason lines restate availability`);
  assert(facts.vor <= 1, `${label}: the analysis repeats VOR (${String(facts.vor)}x)`);
  // Each timing value is stated once: the verdict's reason names no figure, and the waiting cost appears only in its cell.
  assert(facts.reasonFigures.length === 0, `${label}: the verdict reason repeats a figure shown elsewhere: ${facts.reasonFigures.join(', ')}`);
  assert(facts.costRepeats === 0, `${label}: the waiting cost is stated ${String(facts.costRepeats + 1)} times in the decision block`);
  const crowded = facts.cardChips.flatMap((count, index) => count > MAX_CARD_CHIPS ? [`card ${String(index + 1)} has ${String(count)}`] : []);
  assert(crowded.length === 0, `${label}: cards show more than ${String(MAX_CARD_CHIPS)} chips: ${crowded.join(', ')}`);
  assert(facts.selected === '' || facts.subject === facts.selected, `${label}: the analysis shows ${facts.subject} while ${facts.selected} is selected`);
}

/** Every row is exactly CARD_HEIGHT tall and wholly on screen below the sticky header. */
export async function assertCardsKeepHeight(page: Page, label: string): Promise<void> {
  const cards = await page.evaluate(() => {
    const top = document.querySelector('.draft-app-header')?.getBoundingClientRect().bottom ?? 0;
    return [...document.querySelectorAll('.suggestion-list > li')].map((card) => {
      const box = card.getBoundingClientRect();
      return { name: card.querySelector('h3')?.textContent?.trim() ?? '?', height: Math.round(box.height * 10) / 10, whole: box.top >= top - 1 && box.bottom <= window.innerHeight + 1 };
    });
  });
  const off = cards.filter((card) => Math.abs(card.height - CARD_HEIGHT) > 0.5 || !card.whole);
  assert(cards.length === SUGGESTION_CARDS && off.length === 0, `${label}: every row must stay ${String(CARD_HEIGHT)}px, all whole: ${cards.map((card) => `${card.name} ${String(card.height)}px${card.whole ? '' : ' (cut)'}`).join(', ')}`);
}

/**
 * At 1280x800 the Assistant shows all three suggestion rows whole, and its analysis states each fact once: after
 * selecting every card repeatedly and resizing across the rail breakpoint, one decision block remains (F1). At
 * 1920x1080 no card name is truncated (F4).
 */
export async function checkAssistantSuggestions(browser: Browser): Promise<void> {
  const label = 'Assistant @ 1280x800';
  const page = await gatePage(browser, { viewport: { width: 1280, height: 800 } });
  try {
    const errors = watchErrors(page);
    await openPausedMockAssistant(page);
    await page.locator('.suggestion-list .suggestion-row').nth(SUGGESTION_CARDS - 1).waitFor({ timeout: 20_000 });
    // The rows sit whole on screen once the decision hero above them is scrolled away.
    await scrollPastHero(page);
    const cards = await page.evaluate(() => {
      const top = document.querySelector('.draft-app-header')?.getBoundingClientRect().bottom ?? 0;
      return [...document.querySelectorAll('.suggestion-list .suggestion-row')].map((card) => {
        const box = card.getBoundingClientRect();
        return { name: card.querySelector('h3')?.textContent?.trim() ?? '?', whole: box.top >= top - 1 && box.bottom <= window.innerHeight + 1, bottom: Math.round(box.bottom) };
      });
    });
    assert(cards.length === SUGGESTION_CARDS, `${label}: ${String(cards.length)} suggestion cards rendered; expected ${String(SUGGESTION_CARDS)}`);
    const cut = cards.filter((card) => !card.whole);
    assert(cut.length === 0, `${label}: cards not fully visible: ${cut.map((card) => `${card.name} (bottom ${String(card.bottom)}px)`).join(', ')}`);

    const analysis = page.locator('section[aria-label="Viewed player analysis"]');
    assert(await analysis.count() === 1, `${label}: ${String(await analysis.count())} analysis areas; there must be exactly one`);
    await forEachTheme(page, async (theme) => {
      await assertCardsKeepHeight(page, `${label} ${theme}, first load`);
      await assertSingleDecision(page, `${label} ${theme}, first load`);
      const cut = await cutFactValues(page);
      assert(cut.length === 0, `${label} ${theme}: analysis fact values are cut off: ${cut.join('; ')}`);
    });
    // Rows carry no Full reasoning link: the analysis beside them holds it, and selecting a row never grows it (R9-3).
    assert(await page.locator('.suggestion-list .suggestion-reason-toggle').count() === 0, `${label}: a row carries its own Full reasoning link`);
    await page.locator('.suggestion-list .suggestion-row').first().locator('[data-suggestion-select]').click();
    assert(await page.locator('.rec-side .rec-analysis details[data-full-reasoning]').count() === 1, `${label}: the analysis lost its Full reasoning`);
    await assertCardsKeepHeight(page, `${label}, after selecting the first row`);
    await page.locator('.suggestion-list .suggestion-row').nth(1).locator('[data-suggestion-select]').click();
    await page.locator('.suggestion-list .suggestion-row').nth(2).hover();
    await assertCardsKeepHeight(page, `${label}, after selecting and hovering`);
    await assertSingleDecision(page, `${label}, first load`);
    assert(!(await page.getByText('Deep analysis').count()), `${label}: the separate Deep analysis card is back`);

    const selectButtons = page.locator('.suggestion-list .suggestion-select');
    for (const [round, width] of [[1, 1700], [2, 1280], [3, 1700]] as const) {
      // The analysis keeps its intended, window-bounded height whichever card is its subject (R7-3: it grew from 732
      // to 854px), and the pinned column never scrolls: the tab answer is the only scroller.
      const { analysis: intended } = await intendedAnalysisHeights(page);
      const heights: number[] = [];
      for (const index of [1, 2, 0]) {
        await selectButtons.nth(index).click();
        await assertSingleDecision(page, `${label}, round ${String(round)} after selecting card ${String(index + 1)}`);
        heights.push((await decisionFacts(page)).analysisHeight);
        const cut = await cutFactValues(page);
        assert(cut.length === 0, `${label}, round ${String(round)}, card ${String(index + 1)}: analysis fact values are cut off: ${cut.join('; ')}`);
      }
      const off = heights.filter((height) => Math.abs(height - intended) > 1);
      assert(off.length === 0, `${label}, round ${String(round)}: the analysis should be ${String(intended)}px for this window on every card; measured ${heights.join(' / ')}px`);
      const side = await page.evaluate(() => {
        const column = document.querySelector('.rec-side');
        const summary = document.querySelector('.rec-bp')?.getBoundingClientRect();
        return {
          scrolls: column ? column.scrollHeight > column.clientHeight + 1 : true,
          summary: summary && summary.height > 0 ? { top: summary.top, bottom: summary.bottom } : null,
          height: window.innerHeight,
        };
      });
      assert(!side.scrolls, `${label}, round ${String(round)}: the analysis column scrolls; only the tab answer may`);
      assert(side.summary !== null && side.summary.top >= 0 && side.summary.bottom <= side.height, `${label}, round ${String(round)}: the Before your pick rail is not on screen`);
      // Teams pick before the manager's 2.08 here, so the rail shows their picks, then yours with its distance.
      const tiles = await page.locator('[data-rail-summary] .rec-picks > .rec-pick').allTextContents();
      assert(tiles.length >= 3 && /^\d+\.\d+(Your pick, )?In \d+$/.test(tiles.at(-1) ?? ''), `${label}, round ${String(round)}: the rail does not show the picks through yours ("${tiles.join(' | ')}")`);
      const clipped = await clippedText(page, '.rec-bp-line, .rec-picks');
      assert(clipped.length === 0, `${label}, round ${String(round)}: rail lines are cut off: ${clipped.join(', ')}`);
      await page.setViewportSize({ width, height: width > 1280 ? 900 : 800 });
      await waitForPaint(page);
      await assertSingleDecision(page, `${label}, round ${String(round)} after resizing to ${String(width)}px`);
    }

    await page.setViewportSize({ width: 1920, height: 1080 });
    await waitForPaint(page);
    const truncated = await clippedText(page, '.suggestion-list .suggestion-select');
    assert(truncated.length === 0, `Assistant @ 1920x1080: card names are truncated: ${truncated.join(', ')}`);
    await assertSingleDecision(page, 'Assistant @ 1920x1080');
    assertNoConsoleErrors(errors, label);
  } finally {
    await page.close();
  }
}

/** Box heights of the suggestion cards and the analysis, loaded or loading. */
export async function assistantGeometry(page: Page): Promise<{ readonly cards: readonly number[]; readonly analysis: number }> {
  return page.evaluate(() => ({
    cards: [...document.querySelectorAll('.suggestion-list > li')].map((card) => Math.round(card.getBoundingClientRect().height * 10) / 10),
    analysis: Math.round(document.querySelector('.rec-analysis')?.getBoundingClientRect().height ?? 0),
  }));
}

/** Data JSON the app fetches at startup; the cold-load check holds these until it has measured the skeleton. */
export const isDataUrl = ({ pathname }: URL): boolean => pathname.includes('/data/') && pathname.endsWith('.json');

/**
 * A real cold open of the Assistant with every data request held: the page shows its loading skeleton, never the
 * data-failure notice, and the cards and analysis keep their heights when the data arrives (F3).
 */
export async function checkAssistantColdLoad(browser: Browser, viewport: { readonly width: number; readonly height: number }): Promise<void> {
  const label = `Assistant cold load @ ${String(viewport.width)}x${String(viewport.height)}`;
  const page = await gatePage(browser, { viewport });
  try {
    const errors = watchErrors(page);
    await page.goto(`${ORIGIN}/draft`);
    await activateStorage(page);
    // A buffered layout-shift observer from the very start of the Assistant navigation, kept through the data
    // release (R8-4: header controls and the font swap moved the header before the skeleton settled).
    await page.addInitScript(() => {
      const shifts: { value: number; sources: string[] }[] = [];
      Object.assign(window, { __layoutShifts: shifts });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node | null }[] })[]) {
          if (entry.hadRecentInput) continue;
          shifts.push({ value: entry.value, sources: (entry.sources ?? []).map((source) => source.node instanceof Element ? `${source.node.tagName.toLowerCase()}.${source.node.getAttribute('class')?.slice(0, 40) ?? ''}` : '?') });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    const held: (() => void)[] = [];
    let released = false;
    await page.route(isDataUrl, async (route) => {
      if (released || !['fetch', 'xhr'].includes(route.request().resourceType())) return route.continue();
      await new Promise<void>((resolve) => { held.push(resolve); });
      return route.continue();
    });
    await page.goto(`${ORIGIN}/assistant`);
    await page.locator('.rec-workspace[aria-busy="true"] .suggestion-list > li').nth(SUGGESTION_CARDS - 1).waitFor({ timeout: 20_000 });
    // Observe pending data for 500ms: absence of a premature failure notice has no positive readiness signal.
    await page.waitForTimeout(500);
    assert(held.length > 0, `${label}: no data request was held`);
    assert(await page.locator('.rec-workspace[aria-busy="true"]').count() === 1, `${label}: the skeleton left while data was pending`);
    assert(await page.getByText('did not load').count() === 0 && await page.locator('.draft-setup-item').count() === 0, `${label}: pending data shows a failure notice`);
    const skeletons = new Map<GateTheme, Awaited<ReturnType<typeof assistantGeometry>>>();
    await forEachTheme(page, async (theme) => {
      assert(await page.locator('.rec-workspace[aria-busy="true"]').count() === 1, `${label} ${theme}: the skeleton left while data was pending`);
      skeletons.set(theme, await assistantGeometry(page));
    });
    released = true;
    for (const resolve of held.splice(0)) resolve();
    await page.locator('.rec-workspace:not([aria-busy]) .suggestion-list > li').nth(SUGGESTION_CARDS - 1).waitFor({ timeout: 20_000 });
    // Heights are compared as loaded; the cards are checked whole once the decision hero is scrolled away.
    await scrollPastHero(page);
    await forEachTheme(page, async (theme) => {
      const themed = `${label} ${theme}`;
      const skeleton = skeletons.get(theme);
      assert(skeleton, `${themed}: no skeleton geometry was measured`);
      const loaded = await assistantGeometry(page);
      await assertCardsKeepHeight(page, themed);
      const intended = await intendedAnalysisHeights(page);
      assert(Math.abs(loaded.analysis - intended.analysis) <= 1, `${themed}: loaded analysis is ${String(loaded.analysis)}px; this window intends ${String(intended.analysis)}px`);
      assert(skeleton.cards.length === SUGGESTION_CARDS && loaded.cards.length === SUGGESTION_CARDS, `${themed}: ${String(skeleton.cards.length)} loading and ${String(loaded.cards.length)} loaded cards`);
      const mismatched = skeleton.cards.flatMap((height, index) => {
        const actual = loaded.cards[index] ?? 0;
        return Math.abs(height - actual) > 1 ? [`card ${String(index + 1)} ${String(height)}px loading vs ${String(actual)}px loaded`] : [];
      });
      assert(mismatched.length === 0, `${themed}: ${mismatched.join(', ')}`);
      assert(Math.abs(skeleton.analysis - loaded.analysis) <= 1, `${themed}: analysis is ${String(skeleton.analysis)}px loading vs ${String(loaded.analysis)}px loaded`);
      console.log(`  ${themed}: cards ${loaded.cards.join('/')}px, analysis ${String(loaded.analysis)}px; skeleton parity passed`);
    });
    await waitForAnimations(page);
    // Keep observing 500ms after animations end: a late non-animated reflow (e.g. a text-size preference applied after
    // load) has no readiness signal, and only this window lets the layout-shift observer record it.
    await page.waitForTimeout(500);
    const shifts = await page.evaluate(() => (window as unknown as { __layoutShifts?: { value: number; sources: string[] }[] }).__layoutShifts ?? null);
    assert(shifts !== null, `${label}: the layout-shift observer did not run`);
    const cls = shifts.reduce((sum, shift) => sum + shift.value, 0);
    assert(cls < MAX_COLD_LOAD_CLS, `${label}: cold-load CLS is ${cls.toFixed(5)} (limit ${String(MAX_COLD_LOAD_CLS)}): ${shifts.map((shift) => `${shift.value.toFixed(5)} ${shift.sources.join(' + ')}`).join('; ')}`);
    assertNoConsoleErrors(errors, label);
    console.log(`  ${label}: light/dark skeleton parity, CLS ${cls.toFixed(5)}`);
  } finally {
    await page.close();
  }
}

/** A 12-team mock at slot 12, paused on its own pick 1.12, opened in the Assistant. */
export async function openSlotTwelveAssistant(page: Page): Promise<void> {
  await page.goto(`${ORIGIN}/draft`);
  await activateStorage(page);
  await page.getByRole('button', { name: 'Start mock', exact: true }).click();
  await page.getByLabel('Your draft slot').fill('12');
  await page.getByRole('button', { name: 'Instant', exact: true }).click();
  await page.getByRole('button', { name: 'Start mock draft' }).click();
  await page.locator('.draft-turn-banner[data-state="on-clock"]').first().waitFor({ timeout: MOCK_TIMEOUT_MS });
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Assistant', exact: true }).first().click();
  await page.locator('.rec-workspace:not([aria-busy]) .suggestion-list .suggestion-row').nth(SUGGESTION_CARDS - 1).waitFor({ timeout: 20_000 });
}

/**
 * "Who do I take, and can I wait?" at a glance on a laptop (item A9): for the slot-12 leader, at least
 * MIN_ANSWER_HEIGHT of the tab answer is on screen before any scrolling, the analysis keeps its intended height and
 * the "Next turn" strip shows the same pick count as the context bar.
 */
/**
 * Analysis fact values ("69.3 pts", a risk label) that are cut off or squeezed: ellipsized inside their own box, past
 * their fact row, or over their label. Measured on the text itself, with no whole-pixel tolerance, because a 1.4px
 * shortfall already turned "69.3 pts" into "69.3 p…" (R10-1).
 */
export async function cutFactValues(page: Page): Promise<readonly string[]> {
  return page.locator('.rec-side .rec-decision-facts > div').evaluateAll((rows) => rows.flatMap((row) => {
    const value = row.querySelector('dd');
    const label = row.querySelector('dt');
    if (!value || !label || value.getBoundingClientRect().width === 0) return [];
    // Only text a sighted user sees: screen-reader-only spans sit outside the layout and would skew the box.
    const walker = document.createTreeWalker(value, NodeFilter.SHOW_TEXT);
    const rects: DOMRect[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('.sr-only') || !node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...range.getClientRects());
    }
    if (rects.length === 0) return [];
    const text = { left: Math.min(...rects.map((rect) => rect.left)), right: Math.max(...rects.map((rect) => rect.right)), top: Math.min(...rects.map((rect) => rect.top)) };
    const textWidth = text.right - text.left;
    const box = value.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    const style = getComputedStyle(value);
    const name = `${(label.textContent ?? '').trim()}: "${(value.textContent ?? '').trim()}"`;
    const problems: string[] = [];
    if (style.overflowX !== 'visible' && textWidth > box.width + 0.25) problems.push(`clipped (${textWidth.toFixed(1)}px of text in ${box.width.toFixed(1)}px)`);
    // A wrapping value (the fallback, a long risk) may take several lines; only its right edge must stay in the row.
    if (text.right > rowBox.right + 0.25) problems.push(`runs ${(text.right - rowBox.right).toFixed(1)}px past its row`);
    if (text.top < label.getBoundingClientRect().bottom - 1 && text.left < label.getBoundingClientRect().right - 0.25 && !row.classList.contains('rec-decision-fallback')) problems.push('overlaps its label');
    return problems.length > 0 ? [`${name} ${problems.join(', ')}`] : [];
  }));
}

/**
 * Scrolls the decision hero off the top, so the existing page (the bar, cards and analysis) sits where it sat before
 * the hero existed: its top where the hero's top was.
 */
export async function scrollPastHero(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hero = document.querySelector('.rec-workspace > section.call')?.getBoundingClientRect();
    const bar = document.querySelector('.rec-workspace > .rec-context')?.getBoundingClientRect();
    if (hero && bar) window.scrollTo(0, window.scrollY + bar.top - hero.top);
  });
  await waitForScrollSettled(page);
}

/** Best available rows wholly inside the window below the sticky header, before any scrolling. */
export async function poolRowsAboveFold(page: Page): Promise<number> {
  return page.evaluate(() => {
    const header = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
    return [...document.querySelectorAll('.rec-pool-list [data-player-row]')].filter((row) => {
      const box = row.getBoundingClientRect();
      return box.height > 0 && box.top >= header - 0.5 && box.bottom <= window.innerHeight + 0.5;
    }).length;
  });
}

export async function checkAssistantAnswerRoom(browser: Browser, viewport: { readonly width: number; readonly height: number }): Promise<void> {
  const label = `Assistant answer room @ ${String(viewport.width)}x${String(viewport.height)}`;
  const page = await gatePage(browser, { viewport });
  try {
    const errors = watchErrors(page);
    await openSlotTwelveAssistant(page);
    await scrollPastHero(page);
    const { analysis: intended } = await intendedAnalysisHeights(page);
    // Measured in the second theme as well, so a theme-only size change (a font weight, a border) cannot hide.
    const roomIn = (): Promise<{ visible: number; analysis: number; strip: string; stripShown: boolean; between: number; context: string }> => page.evaluate(() => {
      const answer = document.querySelector('.rec-side .rec-answer')?.getBoundingClientRect();
      const analysis = document.querySelector('.rec-side > .rec-analysis')?.getBoundingClientRect();
      const strip = document.querySelector('[data-rail-summary]');
      const stripBox = strip?.getBoundingClientRect();
      return {
        visible: answer ? Math.round(Math.min(answer.bottom, window.innerHeight) - answer.top) : 0,
        analysis: Math.round(analysis?.height ?? 0),
        strip: strip?.textContent ?? '',
        stripShown: stripBox !== undefined && stripBox.height > 0 && stripBox.top >= 0 && stripBox.bottom <= window.innerHeight,
        between: strip?.querySelectorAll('.rec-picks > .rec-pick:not([data-mine])').length ?? -1,
        context: document.querySelector('.call [data-next-turn]')?.textContent ?? '',
      };
    });
    let room = await roomIn();
    await forEachTheme(page, async (theme) => {
      const themed = await roomIn();
      assert(themed.visible >= MIN_ANSWER_HEIGHT, `${label} ${theme}: only ${String(themed.visible)}px of the answer is visible before scrolling; it needs ${String(MIN_ANSWER_HEIGHT)}px`);
      assert(Math.abs(themed.analysis - intended) <= 1, `${label} ${theme}: the analysis is ${String(themed.analysis)}px; this window intends ${String(intended)}px`);
      if (theme === 'light') room = themed;
    });
    assert(room.visible >= MIN_ANSWER_HEIGHT, `${label}: only ${String(room.visible)}px of the answer is visible before scrolling; it needs ${String(MIN_ANSWER_HEIGHT)}px`);
    assert(Math.abs(room.analysis - intended) <= 1, `${label}: the analysis is ${String(room.analysis)}px; this window intends ${String(intended)}px`);
    // The next turn is said once, in the decision hero at the top of the page; the strip never repeats it.
    assert(/in \d+ pick/.test(room.context), `${label}: the bar does not say when the next turn is ("${room.context}")`);
    assert(room.stripShown, `${label}: the Before your pick rail is not on screen`);
    assert(!room.strip.includes('Next turn'), `${label}: the strip repeats the next turn the bar already states ("${room.strip}")`);
    // At 1.12 the next turn is 2.01 with nobody picking in between: the rail says so and shows no other team's pick.
    assert(room.between === 0 && room.strip.includes('Back to back'), `${label}: the rail lists picks before a back-to-back turn ("${room.strip}")`);
    const rows = await poolRowsAboveFold(page);
    // Best available rows stay one line (name, then its tags), between the 40px row floor and 44px, so a long name or
    // tag never doubles a row (item 11), and the large windows show whole rows before any scrolling (round 12, A4).
    const offRows = await page.locator('.rec-pool-list [data-player-row] .rec-candidate').evaluateAll((items, [min, max]) => items
      .map((item) => {
        const name = item.querySelector('.rec-candidate-name');
        const lines = name ? Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight || '20')) : 1;
        return { name: name?.textContent ?? '', height: item.getBoundingClientRect().height, lines };
      })
      .filter((item) => item.height < (min ?? 40) - 0.5 || item.height > (max ?? 44) + 0.5 || item.lines > 1).map((item) => `${item.name} ${item.height.toFixed(1)}px, ${String(item.lines)} line(s)`), [ROW_MIN_HEIGHT, ROW_MAX_HEIGHT]);
    assert(offRows.length === 0, `${label}: best available rows must be one line, ${String(ROW_MIN_HEIGHT)}-${String(ROW_MAX_HEIGHT)}px: ${offRows.slice(0, 4).join(', ')}`);
    const minRows = MIN_POOL_ROWS_ABOVE_FOLD[viewport.height] ?? 0;
    assert(rows >= minRows, `${label}: ${String(rows)} whole best-available row(s) above the fold; this window needs ${String(minRows)}`);
    // Every card's take-or-wait facts keep their full value, whichever card is the subject.
    const cut: string[] = [];
    const cards = page.locator('.suggestion-list [data-suggestion-select]');
    for (let index = 0; index < await cards.count(); index += 1) {
      await cards.nth(index).click();
      await page.waitForFunction((position) => document.querySelectorAll('.suggestion-list .suggestion-row')[position]?.hasAttribute('data-selected') === true, index);
      cut.push(...(await cutFactValues(page)).map((problem) => `card ${String(index + 1)} ${problem}`));
    }
    assert(cut.length === 0, `${label}: analysis fact values are cut off: ${cut.join('; ')}`);
    assertNoConsoleErrors(errors, label);
    console.log(`  ${label}: ${String(room.visible)}px of the answer visible, analysis ${String(room.analysis)}px, ${room.context}, ${String(rows)} best-available row(s) above the fold`);
  } finally {
    await page.close();
  }
}

/**
 * A card scrolled partly under the sticky header, with its own Draft/Retry hidden there, hands a failed save to the
 * workspace notice, whose Retry is on screen and saves the same player (R9-2). The card still intersects the
 * viewport, so a reporter that counted any intersection kept the failure on a Retry nobody could see.
 */
export async function checkPartlyHiddenCardRetry(browser: Browser, viewport: { readonly width: number; readonly height: number }): Promise<void> {
  const label = `Partly hidden card Retry @ ${String(viewport.width)}x${String(viewport.height)}`;
  const context = await gateContext(browser, { viewport });
  try {
    const page = await context.newPage();
    const errors = watchErrors(page);
    await openSlotTwelveAssistant(page);
    const first = page.locator('.suggestion-list .suggestion-row').first();
    const name = (await first.locator('h3').innerText()).trim();
    const before = await page.locator('.draft-session-pick').first().textContent();
    // Leave 13px of the card below the header: its actions, centered in the card, sit wholly under the header.
    await page.evaluate(() => {
      const header = document.querySelector('.draft-app-header')?.getBoundingClientRect().bottom ?? 0;
      const card = document.querySelector('.suggestion-list .suggestion-row')?.getBoundingClientRect();
      if (card) window.scrollBy(0, card.bottom - (header + 13));
    });
    await waitForScrollSettled(page);
    const placement = await page.evaluate(() => {
      const header = document.querySelector('.draft-app-header')?.getBoundingClientRect().bottom ?? 0;
      const card = document.querySelector('.suggestion-list .suggestion-row')?.getBoundingClientRect();
      const action = document.querySelector('.suggestion-list .suggestion-row [data-suggestion-action] button')?.getBoundingClientRect();
      return { header, cardBottom: card?.bottom ?? 0, actionBottom: action?.bottom ?? 0 };
    });
    assert(placement.cardBottom > placement.header && placement.actionBottom <= placement.header + 1, `${label}: could not place the card partly under the header (${JSON.stringify(placement)})`);
    // The dev server's fault hook (web-app/src/workspace/dev-fault-injection.ts) fails exactly the next Draft save.
    await page.evaluate(() => { Object.assign(window, { __draftFailNextPickSave: true }); });
    // A pointer cannot reach a control under the header; the click stands in for a key press or an earlier click.
    await page.evaluate(() => { document.querySelector<HTMLButtonElement>('.suggestion-list .suggestion-row [data-suggestion-action] button')?.click(); });
    const notice = page.locator('aside[aria-label="Pick not saved"]');
    await notice.waitFor({ timeout: 10_000 }).catch(() => { throw new GateFailure(`${label}: the failed save for ${name} shows no workspace notice while the card's own Retry is hidden`); });
    const retry = notice.getByRole('button', { name: 'Retry' });
    const shown = await retry.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const header = document.querySelector('.draft-app-header')?.getBoundingClientRect().bottom ?? 0;
      return box.height > 0 && box.top >= header - 1 && box.bottom <= window.innerHeight + 1;
    });
    assert(shown, `${label}: the workspace notice's Retry is not fully on screen`);
    await retry.click();
    await page.waitForFunction((previous) => document.querySelector('.draft-session-pick')?.textContent !== previous, before, { timeout: 10_000 })
      .catch(() => { throw new GateFailure(`${label}: the workspace Retry did not save ${name}`); });
    assertNoConsoleErrors(errors, label);
    console.log(`  ${label}: card bottom ${String(Math.round(placement.cardBottom))}px under a ${String(Math.round(placement.header))}px header; workspace Retry saved ${name}`);
  } finally {
    await context.close();
  }
}

/**
 * R9-1, deterministically: the Sleeper directory answers a second after FantasyPros and the identity map. The page
 * holds its skeleton until every merge input has settled and never warns about unmatched players.
 */
export async function checkAssistantColdLoadSleeperLate(browser: Browser): Promise<void> {
  const label = 'Assistant cold load with Sleeper late @ 1280x800';
  const page = await gatePage(browser, { viewport: { width: 1280, height: 800 } });
  try {
    const errors = watchErrors(page);
    await page.goto(`${ORIGIN}/draft`);
    await activateStorage(page);
    await page.route((url) => url.pathname.endsWith('/data/sleeper-adp.json'), async (route) => {
      // The one-second response skew is the fault this check injects, not a readiness wait.
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await route.continue();
    });
    await page.goto(`${ORIGIN}/assistant`);
    await page.locator('.rec-workspace:not([aria-busy]) .suggestion-list > li').nth(SUGGESTION_CARDS - 1).waitFor({ timeout: 20_000 });
    await waitForAnimations(page);
    assertNoConsoleErrors(errors, label);
    await assertCardsKeepHeight(page, label);
  } finally {
    await page.close();
  }
}

/**
 * The page's horizontal overflow past the device width, and the outermost elements that stick out past it. On a phone
 * innerWidth grows to fit overflowing content, so the device width, not innerWidth, is the edge.
 */
async function pageOverflow(page: Page, width: number): Promise<{ readonly overflow: number; readonly culprits: readonly string[] }> {
  return page.evaluate((edge) => {
    const describe = (element: Element): string => {
      const id = element.id ? `#${element.id}` : '';
      const classes = typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '';
      return `${element.tagName.toLowerCase()}${id}${classes}`;
    };
    // Only the outermost element that crosses the edge: its descendants cross because it does.
    const culprits = [...document.querySelectorAll('body *')].flatMap((element) => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.right <= edge + 0.5) return [];
      const parent = element.parentElement?.getBoundingClientRect();
      if (parent && parent.right > edge + 0.5) return [];
      return [{ name: describe(element), right: box.right, width: box.width }];
    }).sort((a, b) => b.right - a.right).slice(0, 4).map((item) => `${item.name} (${item.width.toFixed(0)}px wide, ends at ${item.right.toFixed(0)}px)`);
    return { overflow: document.documentElement.scrollWidth - edge, culprits };
  }, width);
}

async function assistantOverflow(page: Page, width: number, label: string): Promise<readonly string[]> {
  const { overflow, culprits } = await pageOverflow(page, width);
  return overflow <= 0 ? [] : [`${label} pans ${String(overflow)}px sideways; past the edge: ${culprits.join(', ') || 'none found'}`];
}

/**
 * Every loaded suggestion card has a visible name, an availability figure and its actions, and keeps them apart: the
 * identity, the figure and the actions never overlap, nothing leaves the card, and each name shows at least
 * MIN_CARD_NAME_WIDTH (or all of it). With `wholeNames` (phones), no name may be cut at all.
 */
export async function assertSuggestionCardsFit(page: Page, label: string, options: { readonly wholeNames?: boolean } = {}): Promise<void> {
  const problems = await suggestionCardProblems(page, options);
  assert(problems.length === 0, `${label}: ${problems.slice(0, 4).join('; ')}`);
}

async function suggestionCardProblems(page: Page, { wholeNames = false }: { readonly wholeNames?: boolean } = {}): Promise<readonly string[]> {
  return page.locator('.suggestion-row[data-suggestion-card]').evaluateAll((cards, { minName, whole }) => {
    if (cards.length === 0) return ['no loaded suggestion cards'];
    return cards.flatMap((card, index) => {
      const name = card.querySelector('.suggestion-select');
      const nameText = name?.textContent?.trim() ?? '';
      const title = nameText || `card ${String(index + 1)}`;
      const boxes = (selector: string): DOMRect[] => [...card.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()).filter((box) => box.width > 0 && box.height > 0);
      const groups = {
        identity: boxes('.suggestion-title > *, .suggestion-signals > :not(.suggestion-reason), .suggestion-reason > *'),
        availability: boxes('.suggestion-confidence > *'),
        actions: boxes('.suggestion-actions > *'),
      };
      // Each part must be there, or the geometry below would pass on an empty group.
      const nameBox = name?.getBoundingClientRect();
      const missing = [
        ...(!name || !nameBox || nameBox.width === 0 || nameBox.height === 0 || !nameText ? ['name'] : []),
        ...(groups.availability.length === 0 ? ['availability figure'] : []),
        ...(groups.actions.length === 0 ? ['actions'] : []),
      ];
      if (missing.length > 0) return [`${title}: no visible ${missing.join(', ')}`];
      const meet = (a: DOMRect, b: DOMRect): boolean => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
      const found: string[] = [];
      const entries = Object.entries(groups);
      for (const [at, [aName, a]] of entries.entries()) {
        for (const [bName, b] of entries.slice(at + 1)) {
          if (a.some((boxA) => b.some((boxB) => meet(boxA, boxB)))) found.push(`${title}: ${aName} overlaps ${bName}`);
        }
      }
      const frame = card.getBoundingClientRect();
      if (Object.values(groups).flat().some((box) => box.left < frame.left - 0.5 || box.right > frame.right + 0.5)) found.push(`${title}: content leaves the card`);
      if (name && nameBox && nameBox.width < Math.min(minName, name.scrollWidth) - 0.5) found.push(`${title}: name squeezed to ${nameBox.width.toFixed(0)}px`);
      if (whole && name && nameBox) {
        // Every rendered line of the name sits inside the name's box and the card. Sideways, fractional precision
        // matters: an ellipsis appears with a fraction of a pixel missing (182.77px of text in a 182.64px box), which
        // scrollWidth rounds away. Vertically a line's rect is the font's content area, which can poke a pixel past a
        // tight line height, so a line only needs its middle inside (a line clipped away below still fails). A name
        // that wraps onto two whole lines passes.
        const range = document.createRange();
        range.selectNodeContents(name);
        const lines = [...range.getClientRects()].filter((line) => line.width > 0);
        const inside = (line: DOMRect, box: DOMRect): boolean => {
          const middle = line.top + line.height / 2;
          return line.left >= box.left - 0.01 && line.right <= box.right + 0.01 && middle >= box.top && middle <= box.bottom;
        };
        const cut = lines.filter((line) => !inside(line, nameBox) || !inside(line, frame));
        if (lines.length === 0 || cut.length > 0) {
          const text = cut.map((line) => `${line.width.toFixed(2)}x${line.height.toFixed(2)} at ${line.left.toFixed(2)},${line.top.toFixed(2)}`).join(', ');
          found.push(`${title}: name cut off (${text || 'no text'} vs a ${nameBox.width.toFixed(2)}x${nameBox.height.toFixed(2)} box at ${nameBox.left.toFixed(2)},${nameBox.top.toFixed(2)})`);
        }
      }
      return found;
    });
  }, { minName: MIN_CARD_NAME_WIDTH, whole: wholeNames });
}

/**
 * At phone width the Assistant fits the screen on the clock in a real mock: after a first-round pick, at the user's
 * second pick (the widest card actions: Draft, Queue and the key hint), Suggestions, both dock tabs and Position tiers
 * never pan sideways, and the suggestion cards keep their parts apart with every name whole.
 */
export async function checkPhoneAssistant(browser: Browser, width: number): Promise<void> {
  const label = `Assistant on the clock @ ${String(width)}px`;
  // A phone, not a narrow desktop window: mobile viewport rules widen the layout to fit overflowing content, so one
  // overflowing view leaves every other view panning too.
  const page = await gatePage(browser, { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  try {
    const errors = watchErrors(page);
    await page.goto(`${ORIGIN}/draft`);
    await activateStorage(page);
    await startMockUntilOnClock(page);
    await advanceMockToRound(page, 2);
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.getByRole('button', { name: 'Assistant', exact: true }).first().click();
    await page.locator('.rec-workspace:not([aria-busy])').waitFor({ timeout: 20_000 });
    await page.locator('.suggestion-list .suggestion-row').nth(SUGGESTION_CARDS - 1).waitFor({ timeout: 20_000 });
    // Every view is checked before failing, so one report names each view that pans.
    // Measure in the app's fonts: the fallback is narrower and hides a cut name.
    await page.evaluate(async () => { await document.fonts.ready; });
    const problems = [...await assistantOverflow(page, width, 'Suggestions'), ...(await suggestionCardProblems(page, { wholeNames: true })).slice(0, 4)];
    // Before your pick: a one-line strip under the top bar keeps your own tile in view, and tapping it jumps to the
    // full rail below the list (its expanded state), which must fit the screen too.
    const strip = page.locator('[data-pick-strip]');
    const stripFacts = await strip.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const mine = element.querySelector('.rec-pick[data-mine]')?.getBoundingClientRect();
      return { mine: mine !== undefined && mine.width > 0 && mine.left >= box.left - 0.5 && mine.right <= box.right + 0.5, height: box.height };
    });
    if (!stripFacts.mine) problems.push('the pick strip hides your pick');
    if (stripFacts.height > 48) problems.push(`the pick strip is ${String(Math.round(stripFacts.height))}px, more than one line`);
    await strip.tap();
    await waitForScrollSettled(page);
    const expanded = await page.evaluate(() => {
      const box = document.getElementById('before-your-pick')?.getBoundingClientRect();
      return { shown: box !== undefined && box.top >= 0 && box.bottom <= window.innerHeight, focused: document.activeElement?.id === 'before-your-pick' };
    });
    if (!expanded.shown || !expanded.focused) problems.push(`tapping the pick strip did not bring the rail on screen with focus (${JSON.stringify(expanded)})`);
    problems.push(...await assistantOverflow(page, width, 'Before your pick'));
    // The dock below the list opens on Roster needs; Queue & roster is its other tab.
    await page.locator('.rec-rail [data-roster-needs]').waitFor({ timeout: 20_000 });
    problems.push(...await assistantOverflow(page, width, 'Roster needs'));
    await page.getByRole('tab', { name: 'Queue & roster' }).click();
    await page.locator('.rec-rail #rec-queue-heading').waitFor({ timeout: 20_000 });
    problems.push(...await assistantOverflow(page, width, 'Queue & roster'));
    await page.getByRole('tab', { name: 'Position tiers' }).click();
    await page.locator('.rec-tiers').waitFor({ timeout: 20_000 });
    problems.push(...await assistantOverflow(page, width, 'Position tiers'));
    assert(problems.length === 0, `${label}: ${problems.join('; ')}`);
    assertNoConsoleErrors(errors, label);
    console.log(`  ${label}: Suggestions, the pick strip and its rail, Roster needs, Queue & roster and Position tiers fit the screen; cards keep their parts apart`);
  } finally {
    await page.close();
  }
}

/** Sets the root font size, as a reader's enlarged browser text does, and waits for the relaid page. */
async function enlargeText(page: Page, root: string = LARGE_TEXT_ROOT): Promise<void> {
  await page.evaluate(async (size) => {
    document.documentElement.style.fontSize = size;
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, root);
}

/**
 * How much of the selected tab answer a reader sees at once, and how tall its text is. The answer is read inside
 * whichever box scrolls it: the answer itself when it is the scroller (the default size), otherwise the analysis that
 * scrolls header, tabs and answer as one (enlarged text). Its box can be taller than its text, so the room never
 * counts more than the text.
 */
async function answerReadingRoom(page: Page, scope: string): Promise<{ readonly room: number; readonly text: number }> {
  return page.locator(`${scope} .rec-answer`).first().evaluate((answer) => {
    const analysis = answer.closest('.rec-analysis') ?? answer;
    const top = answer.getBoundingClientRect().top;
    const text = Math.max(0, ...[...answer.children].map((child) => child.getBoundingClientRect().bottom)) + answer.scrollTop - top;
    const scrollsItself = answer.scrollHeight > answer.clientHeight + 1;
    const viewport = scrollsItself ? answer.clientHeight : Math.min(answer.getBoundingClientRect().height, analysis.clientHeight);
    return { room: Math.min(viewport, text), text };
  });
}

/** Whether the answer leaves too little to read: MIN_ANSWER_HEIGHT on screen at once, or all of a shorter answer. */
async function crampedAnswer(page: Page, scope: string): Promise<string | null> {
  const { room, text } = await answerReadingRoom(page, scope);
  const needed = Math.min(MIN_ANSWER_HEIGHT, text);
  return room < needed - 0.5 ? `answer shows ${String(Math.round(room))}px at once; needs ${String(Math.round(needed))}px` : null;
}

/**
 * Clicks every analysis tab with an ordinary pointer click (which scrolls the tab into view first, as a reader would)
 * and returns the tabs that could not be reached or did not select. Pinned, the selected answer must also keep room
 * to read: at 200% the header above it once outgrew the window-bounded analysis, pushed the tabs below the window
 * and left the answer 8px tall.
 */
async function unreachableAnalysisTabs(page: Page, scope: string, pinnedAnswer: boolean): Promise<readonly string[]> {
  const failures: string[] = [];
  const tabs = page.locator(`${scope} [role="tab"]`);
  const count = await tabs.count();
  if (count === 0) return ['no analysis tabs rendered'];
  for (let index = 0; index < count; index += 1) {
    const tab = tabs.nth(index);
    const name = (await tab.textContent() ?? '').trim();
    try {
      await tab.click({ timeout: 3_000 });
    } catch {
      failures.push(`${name} (pointer click could not reach it)`);
      continue;
    }
    if (await tab.getAttribute('aria-selected') !== 'true') failures.push(`${name} (click did not select it)`);
    if (!pinnedAnswer) continue;
    const cramped = await crampedAnswer(page, scope);
    if (cramped) failures.push(`${name} (${cramped})`);
  }
  return failures;
}

/** Every analysis tab stays clickable with 200% text, pinned beside the cards or in the page's flow. */
export async function checkAnalysisTabsAtLargeText(browser: Browser): Promise<void> {
  const page = await gatePage(browser, { viewport: { width: LARGE_TEXT_WIDTHS[0], height: 900 }, reducedMotion: 'reduce' });
  try {
    const errors = watchErrors(page);
    for (const width of LARGE_TEXT_WIDTHS) for (const data of LARGE_TEXT_DATASETS) {
      const label = `Analysis tabs @ ${String(width)}x900, ${LARGE_TEXT_ROOT} text, ${data} data`;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${ORIGIN}/__visual/assistant?state=roster&data=${data}`);
      await page.waitForSelector('html[data-visual-ready]', { timeout: 20_000 });
      await enlargeText(page);
      const failures = await unreachableAnalysisTabs(page, 'section.rec-analysis', width >= PINNED_ANALYSIS_WIDTH);
      assert(failures.length === 0, `${label}: ${failures.join(', ')}`);
    }
    assertNoConsoleErrors(errors, 'Analysis tabs with enlarged text');
  } finally {
    await page.close();
  }
}

/** The tier drawer's analysis tabs stay clickable with 200% text. */
export async function checkTierDrawerTabsAtLargeText(browser: Browser): Promise<void> {
  const label = `Tier drawer tabs @ ${String(PINNED_ANALYSIS_WIDTH)}x900, ${LARGE_TEXT_ROOT} text`;
  const page = await gatePage(browser, { viewport: { width: PINNED_ANALYSIS_WIDTH, height: 900 }, reducedMotion: 'reduce' });
  try {
    const errors = watchErrors(page);
    await openPausedMockAssistant(page);
    await enlargeText(page);
    await page.getByRole('tab', { name: 'Position tiers' }).click();
    await page.locator('.rec-tier-columns').waitFor({ timeout: 20_000 });
    await page.locator('.rec-tier-row:not([data-drafted="true"]) .rec-tier-identity').first().click();
    await page.locator('.rec-tiers-analysis').waitFor();
    const failures = await unreachableAnalysisTabs(page, '.rec-tiers-analysis', true);
    assert(failures.length === 0, `${label}: ${failures.join(', ')}`);
    assertNoConsoleErrors(errors, label);
  } finally {
    await page.close();
  }
}

/** Scroll positions along the chain a wheel over the analysis walks: answer, analysis, page. */
async function scrollChain(page: Page, analysisSelector: string): Promise<{ answer: number; analysis: number; page: number; pageEnd: number }> {
  return page.locator(analysisSelector).evaluate((analysis) => {
    const answer = analysis.querySelector('.rec-answer');
    return {
      answer: answer?.scrollTop ?? 0, analysis: analysis.scrollTop,
      page: window.scrollY, pageEnd: document.documentElement.scrollHeight - window.innerHeight,
    };
  });
}

/** Wheels with the pointer at (x, y) until the scroll chain stops moving, and returns where it stopped. */
async function wheelUntilStill(page: Page, analysisSelector: string, point: { x: number; y: number }, deltaY: number): Promise<Awaited<ReturnType<typeof scrollChain>>> {
  await page.mouse.move(point.x, point.y);
  let last = await scrollChain(page, analysisSelector);
  for (let still = 0, step = 0; still < 3 && step < 80; step += 1) {
    await page.mouse.wheel(0, deltaY);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const next = await scrollChain(page, analysisSelector);
    still = JSON.stringify(next) === JSON.stringify(last) ? still + 1 : 0;
    last = next;
  }
  return last;
}

/**
 * A point inside the analysis and on screen: near the answer's top when `edge` is 'answer' (scrolling the analysis to
 * the answer first if the header hides it), or near the analysis's visible bottom.
 */
async function analysisPoint(page: Page, analysisSelector: string, edge: 'answer' | 'bottom'): Promise<{ x: number; y: number }> {
  return page.locator(analysisSelector).evaluate((analysis, at) => {
    const answer = analysis.querySelector('.rec-answer');
    const box = analysis.getBoundingClientRect();
    if (at === 'answer' && answer) {
      const offset = answer.getBoundingClientRect().top - box.top - analysis.clientHeight / 2;
      if (offset > 0) analysis.scrollTop += offset;
    }
    const visibleBottom = Math.min(box.bottom, window.innerHeight);
    const y = at === 'answer' && answer ? Math.max(answer.getBoundingClientRect().top, box.top, 0) + 24 : visibleBottom - 24;
    return { x: box.left + box.width / 2, y: Math.min(y, visibleBottom - 8) };
  }, edge);
}

/**
 * The pinned analysis in the short laptop window, at default and enlarged text, beside the cards or in the tier
 * drawer: every tab answer keeps room to read (enlarged sizes), and a wheel over the answer scrolls on through the
 * analysis to the page's end, then back to the analysis's top. At 125% the answer was once 80px; with the answer
 * containing its overscroll inside a scrolling analysis, the wheel stopped at the answer's ends.
 */
export async function checkAnalysisReadingRoomAndWheel(browser: Browser, view: 'suggestions' | 'drawer'): Promise<void> {
  const page = await gatePage(browser, { viewport: READING_ROOM_VIEWPORT, reducedMotion: 'reduce' });
  const analysisSelector = view === 'drawer' ? '.rec-tiers-analysis > .rec-analysis' : '.rec-side > .rec-analysis';
  try {
    const errors = watchErrors(page);
    for (const root of READING_ROOM_ROOTS) for (const data of LARGE_TEXT_DATASETS) {
      const label = `${view === 'drawer' ? 'Tier drawer' : 'Analysis'} @ ${String(READING_ROOM_VIEWPORT.width)}x${String(READING_ROOM_VIEWPORT.height)}, ${root} text, ${data} data`;
      await page.goto(`${ORIGIN}/__visual/assistant?state=roster&data=${data}`);
      await page.waitForSelector('html[data-visual-ready]', { timeout: 20_000 });
      await enlargeText(page, root);
      if (view === 'drawer') {
        await page.locator('#rec-view-tiers').click();
        await page.locator('.rec-tier-row:not([data-drafted="true"]) .rec-tier-identity').first().click();
        await page.locator('.rec-tiers-analysis').waitFor();
      }
      const tabs = page.locator(`${analysisSelector} [role="tab"]`);
      const count = await tabs.count();
      assert(count > 0, `${label}: no analysis tabs rendered`);
      for (let index = 0; index < count; index += 1) {
        await tabs.nth(index).click({ timeout: 3_000 });
        if (root === '100%') continue; // main's own answer is under the floor in this window at the default size
        const cramped = await crampedAnswer(page, analysisSelector);
        assert(cramped === null, `${label}, ${(await tabs.nth(index).textContent() ?? '').trim()}: ${cramped ?? ''}`);
      }
      const end = await wheelUntilStill(page, analysisSelector, await analysisPoint(page, analysisSelector, 'answer'), 240);
      assert(end.page >= end.pageEnd - 1, `${label}: a wheel over the answer stopped with the page at ${String(Math.round(end.page))} of ${String(Math.round(end.pageEnd))}px (answer ${String(Math.round(end.answer))}px, analysis ${String(Math.round(end.analysis))}px down)`);
      const start = await wheelUntilStill(page, analysisSelector, await analysisPoint(page, analysisSelector, 'bottom'), -240);
      assert(start.answer === 0 && start.analysis === 0, `${label}: a wheel back up stopped with the answer ${String(Math.round(start.answer))}px and the analysis ${String(Math.round(start.analysis))}px down`);
    }
    assertNoConsoleErrors(errors, `${view} reading room with enlarged text`);
  } finally {
    await page.close();
  }
}

/**
 * Tabs through the pinned analysis (beside the cards, then in the tier drawer) in the short laptop window at 200% text
 * and returns every focused control that is not wholly on screen: below the window's bottom or under the sticky
 * header. With a 440px floor the pinned box once reached past the window's bottom, focus scrolling stopped at the box's
 * edge, and "Cost of waiting" sat 35px below the window.
 */
async function offScreenFocusStops(page: Page, analysisSelector: string): Promise<readonly string[]> {
  const failures: string[] = [];
  await page.locator(`${analysisSelector} button`).first().focus();
  for (let step = 0; step < 60; step += 1) {
    const stop = await page.evaluate(async (selector) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || !document.querySelector(selector)?.contains(focused)) return null;
      const control = /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(focused.tagName) || focused.getAttribute('role') === 'tab';
      const box = focused.getBoundingClientRect();
      const top = Math.max(0, document.querySelector('.draft-app-header')?.getBoundingClientRect().bottom ?? 0);
      return { name: (focused.getAttribute('aria-label') ?? focused.textContent ?? '').trim().slice(0, 40), control, top: box.top, bottom: box.bottom, visibleTop: top, visibleBottom: window.innerHeight };
    }, analysisSelector);
    if (!stop) break;
    // A focusable answer region can be taller than the window; only the controls in it must fit whole.
    if (stop.control && (stop.top < stop.visibleTop - 0.5 || stop.bottom > stop.visibleBottom + 0.5)) {
      failures.push(`"${stop.name}" at y=${String(Math.round(stop.top))}..${String(Math.round(stop.bottom))} (on screen ${String(Math.round(stop.visibleTop))}..${String(Math.round(stop.visibleBottom))})`);
    }
    await page.keyboard.press('Tab');
  }
  return failures;
}

/** Every control reached by Tab in the pinned analysis and the tier drawer lands wholly on screen at 1100x700, 200% text. */
export async function checkAnalysisFocusOnScreen(browser: Browser): Promise<void> {
  const page = await gatePage(browser, { viewport: READING_ROOM_VIEWPORT, reducedMotion: 'reduce' });
  try {
    const errors = watchErrors(page);
    for (const view of ['suggestions', 'drawer'] as const) for (const data of LARGE_TEXT_DATASETS) {
      const label = `${view === 'drawer' ? 'Tier drawer' : 'Analysis'} focus @ ${String(READING_ROOM_VIEWPORT.width)}x${String(READING_ROOM_VIEWPORT.height)}, ${LARGE_TEXT_ROOT} text, ${data} data`;
      await page.goto(`${ORIGIN}/__visual/assistant?state=roster&data=${data}`);
      await page.waitForSelector('html[data-visual-ready]', { timeout: 20_000 });
      await enlargeText(page);
      if (view === 'drawer') {
        await page.locator('#rec-view-tiers').click();
        await page.locator('.rec-tier-row:not([data-drafted="true"]) .rec-tier-identity').first().click();
        await page.locator('.rec-tiers-analysis').waitFor();
      }
      const failures = await offScreenFocusStops(page, view === 'drawer' ? '.rec-tiers-analysis' : '.rec-side > .rec-analysis');
      assert(failures.length === 0, `${label}: focused controls not wholly on screen: ${failures.join('; ')}`);
    }
    assertNoConsoleErrors(errors, 'Analysis focus with enlarged text');
    console.log(`  Tab through the analysis and tier drawer @ ${String(READING_ROOM_VIEWPORT.width)}x${String(READING_ROOM_VIEWPORT.height)}, ${LARGE_TEXT_ROOT} text: every focused control lands wholly on screen`);
  } finally {
    await page.close();
  }
}

/**
 * How much of the selected tab answer is on screen once a reader scrolls to it: the answer is scrolled to the top of
 * whatever holds it (the pinned analysis, or the page when the analysis flows in it), then cut by every scrolling box
 * around it, the sticky header and the window. An answer that scrolls its own text shows only its own box. The room
 * never counts more than the text.
 */
async function answerOnScreen(page: Page, scope: string): Promise<{ readonly room: number; readonly text: number }> {
  return page.locator(`${scope} .rec-answer`).first().evaluate(async (answer) => {
    answer.scrollIntoView({ block: 'start', behavior: 'instant' });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const box = answer.getBoundingClientRect();
    const text = Math.max(0, ...[...answer.children].map((child) => child.getBoundingClientRect().bottom)) + answer.scrollTop - box.top;
    let top = Math.max(box.top, document.querySelector('.draft-app-header')?.getBoundingClientRect().bottom ?? 0, 0);
    let bottom = Math.min(box.bottom, window.innerHeight);
    if (answer.scrollHeight > answer.clientHeight + 1) bottom = Math.min(bottom, box.top + answer.clientTop + answer.clientHeight);
    for (let holder = answer.parentElement; holder; holder = holder.parentElement) {
      if (getComputedStyle(holder).overflowY === 'visible') continue;
      const rect = holder.getBoundingClientRect();
      top = Math.max(top, rect.top + holder.clientTop);
      bottom = Math.min(bottom, rect.top + holder.clientTop + holder.clientHeight);
    }
    return { room: Math.min(Math.max(0, bottom - top), text), text };
  });
}

/**
 * The analysis (beside the cards, or in the tier drawer) in windows too short to pin it with room to read, at the
 * default and 200% text, with both datasets: every tab takes a pointer click and its answer keeps MIN_SHORT_ANSWER_HEIGHT
 * (or all of a shorter answer) on screen, and every focused control lands on screen. Logs the box and answer heights.
 */
export async function checkAnalysisShortWindows(browser: Browser, view: 'suggestions' | 'drawer'): Promise<void> {
  const page = await gatePage(browser, { viewport: SHORT_WINDOWS[0], reducedMotion: 'reduce' });
  const analysisSelector = view === 'drawer' ? '.rec-tiers-analysis > .rec-analysis' : '.rec-side > .rec-analysis';
  const boxSelector = view === 'drawer' ? '.rec-tiers-analysis' : '.rec-side > .rec-analysis';
  const pinSelector = view === 'drawer' ? '.rec-tiers-analysis' : '.rec-side';
  const failures: string[] = [];
  try {
    const errors = watchErrors(page);
    for (const viewport of SHORT_WINDOWS) for (const root of SHORT_WINDOW_ROOTS) for (const data of LARGE_TEXT_DATASETS) {
      const label = `${view === 'drawer' ? 'Tier drawer' : 'Analysis'} @ ${String(viewport.width)}x${String(viewport.height)}, ${root} text, ${data} data`;
      await page.setViewportSize(viewport);
      await page.goto(`${ORIGIN}/__visual/assistant?state=roster&data=${data}`);
      await page.waitForSelector('html[data-visual-ready]', { timeout: 20_000 });
      await enlargeText(page, root);
      if (view === 'drawer') {
        await page.locator('#rec-view-tiers').click();
        await page.locator('.rec-tier-row:not([data-drafted="true"]) .rec-tier-identity').first().click();
        await page.locator('.rec-tiers-analysis').waitFor();
      }
      const box = await page.locator(boxSelector).evaluate((element, pin) => {
        const answer = element.querySelector('.rec-answer');
        const scroller = element.querySelector('.rec-analysis') ?? element;
        return {
          height: element.getBoundingClientRect().height,
          // Everything above the answer (identity, verdict and tabs, with the box's padding): what pinning must fit first.
          header: (answer?.getBoundingClientRect().top ?? 0) - element.getBoundingClientRect().top + scroller.scrollTop,
          pinned: getComputedStyle(element.closest(pin) ?? element).position === 'sticky',
        };
      }, pinSelector);
      const tabs = page.locator(`${analysisSelector} [role="tab"]`);
      const count = await tabs.count();
      if (count === 0) { failures.push(`${label}: no analysis tabs rendered`); continue; }
      const rooms: string[] = [];
      let least = Number.POSITIVE_INFINITY;
      for (let index = 0; index < count; index += 1) {
        const tab = tabs.nth(index);
        const name = (await tab.textContent() ?? '').trim();
        try {
          await tab.click({ timeout: 3_000 });
        } catch {
          failures.push(`${label}, ${name}: a pointer click could not reach the tab`);
          continue;
        }
        if (await tab.getAttribute('aria-selected') !== 'true') failures.push(`${label}, ${name}: a click did not select the tab`);
        const { room, text } = await answerOnScreen(page, analysisSelector);
        const needed = Math.min(MIN_SHORT_ANSWER_HEIGHT, text);
        least = Math.min(least, room);
        rooms.push(`${name} ${String(Math.round(room))}/${String(Math.round(text))}`);
        if (room < needed - 0.5) failures.push(`${label}, ${name}: the answer shows ${String(Math.round(room))}px on screen; needs ${String(Math.round(needed))}px`);
      }
      const offScreen = await offScreenFocusStops(page, view === 'drawer' ? '.rec-tiers-analysis' : '.rec-side > .rec-analysis');
      if (offScreen.length) failures.push(`${label}: focused controls not wholly on screen: ${offScreen.join('; ')}`);
      console.log(`  ${label}: ${box.pinned ? 'pinned' : 'in flow'}, box ${String(Math.round(box.height))}px with ${String(Math.round(box.header))}px above the answer, least answer on screen ${String(Math.round(least))}px (tab on screen/text: ${rooms.join(', ')})`);
    }
    assert(failures.length === 0, failures.join('\n'));
    assertNoConsoleErrors(errors, `${view} in short windows`);
  } finally {
    await page.close();
  }
}

/**
 * Selecting a player from the Best available list, scrolled below an analysis that flows in the page (1100x400, too short
 * to pin it), brings the new player's whole name on screen by itself, below the sticky header, once the scroll settles,
 * and keeps focus on the row; pinned (1100x700), the same selection leaves the page where it is. The selection handler
 * once only changed state, so the new result sat above the window until the reader scrolled back up to find it; then it
 * aligned the analysis box, and with huge data at 200% the summary above the name pushed a two-line name 11px past the
 * window's bottom edge (reduced and smooth motion alike). In the stacked layout only a suggestion card should
 * take the reader down to the analysis. Browsing the expanded player list should keep their place.
 */
export async function checkInFlowSelectionReveals(browser: Browser): Promise<void> {
  const page = await gatePage(browser, { viewport: SHORT_WINDOWS[1], reducedMotion: 'reduce' });
  const failures: string[] = [];
  try {
    const errors = watchErrors(page);
    const stackedViewport = { width: 900, height: 900 };
    const cases = [
      { viewport: stackedViewport, root: '100%' as const, data: 'huge', motion: 'reduce' as const },
      ...[SHORT_WINDOWS[1], READING_ROOM_VIEWPORT].flatMap((viewport) => SHORT_WINDOW_ROOTS.flatMap((root) => LARGE_TEXT_DATASETS.map((data) => ({ viewport, root, data, motion: 'reduce' as const })))),
      ...(['reduce', 'no-preference'] as const).map((motion) => ({ viewport: SHORT_WINDOWS[1], root: '200%', data: 'huge', motion })),
    ];
    for (const { viewport, root, data, motion } of cases) {
      const stacked = viewport === stackedViewport;
      const inFlow = viewport === SHORT_WINDOWS[1] || stacked;
      if (!inFlow && root !== '100%') continue;
      const label = `Select a player @ ${String(viewport.width)}x${String(viewport.height)}, ${root} text, ${data} data, ${motion === 'reduce' ? 'reduced' : 'smooth'} motion`;
      await page.emulateMedia({ reducedMotion: motion });
      await page.setViewportSize(viewport);
      await page.goto(`${ORIGIN}/__visual/assistant?state=roster&data=${data}`);
      await page.waitForSelector('html[data-visual-ready]', { timeout: 20_000 });
      await enlargeText(page, root);
      // The fixture lists every player; a collapsed list is expanded first.
      const more = page.locator('.rec-pool-more button[aria-expanded="false"]');
      if (await more.count()) await more.click();
      if (await page.locator('.rec-side[data-in-flow]').count() !== (inFlow ? 1 : 0)) { failures.push(`${label}: the analysis is ${inFlow ? 'pinned' : 'in flow'}`); continue; }
      const rows = page.locator('.rec-pool-list [data-pool-select][aria-pressed="false"]');
      const row = stacked ? rows.first() : rows.last();
      const name = (await row.locator('.rec-candidate-name').textContent() ?? '').trim();
      if (stacked) await row.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
      else await row.scrollIntoViewIfNeeded();
      const identityOnScreen = (): Promise<{ readonly onScreen: boolean; readonly top: number; readonly bottom: number; readonly name: string; readonly scrollY: number; readonly focusedRow: boolean }> => page.evaluate(async () => {
        // Measured once the page stops moving (ten still frames, at most 3s): mid-way through a smooth scroll the name
        // can pass through the window and look revealed when it comes to rest past the bottom edge.
        const frame = (): Promise<unknown> => new Promise((resolve) => requestAnimationFrame(resolve));
        await frame(); await frame();
        for (let still = 0, last = window.scrollY, started = performance.now(); still < 10 && performance.now() - started < 3000;) {
          await frame();
          still = window.scrollY === last ? still + 1 : 0;
          last = window.scrollY;
        }
        const name = document.querySelector('.rec-side .rec-analysis-name')?.getBoundingClientRect();
        const headerBottom = document.querySelector('.draft-app-header')?.getBoundingClientRect().bottom ?? 0;
        return {
          onScreen: name !== undefined && name.top >= headerBottom - 0.5 && name.bottom <= window.innerHeight + 0.5,
          top: name?.top ?? Number.NaN, bottom: name?.bottom ?? Number.NaN,
          name: (document.querySelector('.rec-side .rec-analysis-name')?.textContent ?? '').trim(),
          scrollY: window.scrollY,
          focusedRow: document.activeElement?.hasAttribute('data-pool-select') === true,
        };
      });
      const before = await identityOnScreen();
      if (inFlow && before.onScreen) { failures.push(`${label}: the list row never left the analysis on screen, so this proves nothing`); continue; }
      await row.click();
      const after = await identityOnScreen();
      if (after.name !== name) failures.push(`${label}: the analysis shows ${after.name}, not the selected ${name}`);
      if (!after.focusedRow) failures.push(`${label}: focus left the selected row`);
      if (inFlow && !stacked && !after.onScreen) failures.push(`${label}: the new player's name is not wholly on screen below the header: y=${String(Math.round(after.top))}..${String(Math.round(after.bottom))} in a ${String(viewport.height)}px window`);
      if ((!inFlow || stacked) && after.scrollY !== before.scrollY) failures.push(`${label}: the page moved from ${String(before.scrollY)} to ${String(after.scrollY)}px`);
      if (stacked) {
        const card = page.locator('.suggestion-list .suggestion-row').first().locator('.suggestion-select');
        const leader = (await card.textContent() ?? '').trim();
        await card.click();
        const revealed = await identityOnScreen();
        if (!revealed.onScreen || revealed.name !== leader) failures.push(`${label}: selecting a card did not reveal ${leader}`);
      }
      console.log(`  ${label}: ${inFlow ? 'in flow' : 'pinned'}, name y=${String(Math.round(after.top))}..${String(Math.round(after.bottom))}, page ${String(Math.round(before.scrollY))} -> ${String(Math.round(after.scrollY))}px`);
    }
    assert(failures.length === 0, failures.join('\n'));
    assertNoConsoleErrors(errors, 'Selection below an analysis in flow');
  } finally {
    await page.close();
  }
}

/** Opens Compare on the visual fixture, beside the cards or in the tier drawer, at `root` text, and returns its table. */
async function openCompare(page: Page, width: number, view: 'suggestions' | 'drawer', data: string, root: string | null): Promise<Locator> {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${ORIGIN}/__visual/assistant?state=roster&data=${data}`);
  await page.waitForSelector('html[data-visual-ready]', { timeout: 20_000 });
  if (root !== null) await enlargeText(page, root);
  if (view === 'drawer') {
    await page.locator('#rec-view-tiers').click();
    await page.locator('.rec-tier-row:not([data-drafted="true"]) .rec-tier-identity').first().click();
    await page.locator('.rec-tiers-analysis').waitFor();
  }
  await page.locator('#rec-tab-compare').click();
  return page.locator(`${view === 'drawer' ? '.rec-tiers-analysis' : '.rec-side'} .rec-compare`);
}

/**
 * At 200% text in a narrow analysis (the 320px phone, and the tier drawer at 768px), no Compare row label reaches past
 * its own cell into a value: the labels' column once kept 30% of a phone's table, and "Projected points" ran 38-89px
 * into the numbers beside it. Measures each label's text against its cell, beside the cards and in the drawer. At the
 * default size on the same phone, both tables keep main's geometry (COMPARE_DEFAULT_PHONE): the enlarged labels' tighter
 * line-height once reached it too.
 */
export async function checkCompareLabelsFit(browser: Browser): Promise<void> {
  const page = await gatePage(browser, { viewport: { width: COMPARE_LABEL_WIDTHS[0], height: 900 }, reducedMotion: 'reduce' });
  const failures: string[] = [];
  try {
    const errors = watchErrors(page);
    for (const view of ['suggestions', 'drawer'] as const) for (const data of LARGE_TEXT_DATASETS) {
      const label = `Compare @ ${String(COMPARE_DEFAULT_PHONE.width)}px, default text, ${view === 'drawer' ? 'tier drawer' : 'analysis'}, ${data} data`;
      const table = await openCompare(page, COMPARE_DEFAULT_PHONE.width, view, data, null);
      if (await table.count() === 0) { failures.push(`${label}: no comparison table`); continue; }
      const geometry = await table.evaluate(async (element) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return {
          height: element.getBoundingClientRect().height,
          lineHeights: [...new Set([...element.querySelectorAll('tbody th')].map((cell) => getComputedStyle(cell).lineHeight))],
        };
      });
      const expected: readonly number[] = COMPARE_DEFAULT_PHONE.tableHeights[view][data];
      if (geometry.lineHeights.some((lineHeight) => lineHeight !== COMPARE_DEFAULT_PHONE.labelLineHeight)) failures.push(`${label}: row labels' line-height ${geometry.lineHeights.join('/')}, main's is ${COMPARE_DEFAULT_PHONE.labelLineHeight}`);
      if (!expected.some((height) => Math.abs(geometry.height - height) <= 0.5)) failures.push(`${label}: the table is ${String(geometry.height)}px tall, main's is ${expected.join(' or ')}px`);
      console.log(`  ${label}: table ${String(geometry.height)}px (main ${expected.join(' or ')}px), labels' line-height ${geometry.lineHeights.join('/')}`);
    }
    for (const width of COMPARE_LABEL_WIDTHS) for (const view of ['suggestions', 'drawer'] as const) for (const data of LARGE_TEXT_DATASETS) {
      const label = `Compare labels @ ${String(width)}px, ${LARGE_TEXT_ROOT} text, ${view === 'drawer' ? 'tier drawer' : 'analysis'}, ${data} data`;
      const table = await openCompare(page, width, view, data, LARGE_TEXT_ROOT);
      if (await table.count() === 0) { failures.push(`${label}: no comparison table`); continue; }
      const overflows = await table.evaluate(async (element) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return [...element.querySelectorAll('tbody th')].flatMap((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          const box = cell.getBoundingClientRect();
          const text = [...range.getClientRects()].filter((rect) => rect.width > 0);
          const past = Math.max(0, ...text.map((rect) => Math.max(rect.right - box.right, box.left - rect.left, rect.bottom - box.bottom, box.top - rect.top)));
          return past > 0.5 ? [`"${(cell.textContent ?? '').trim()}" ${past.toFixed(1)}px past its cell`] : [];
        });
      });
      if (overflows.length) failures.push(`${label}: ${overflows.join('; ')}`);
    }
    assert(failures.length === 0, failures.join('\n'));
    assertNoConsoleErrors(errors, 'Compare labels with enlarged text');
    console.log(`  Compare labels stay inside their cells @ ${COMPARE_LABEL_WIDTHS.join('/')}px, ${LARGE_TEXT_ROOT} text, beside the cards and in the tier drawer`);
  } finally {
    await page.close();
  }
}
