/**
 * Browser gate: the post-draft review shows a selected pick's detail once, and wide tables scroll inside their own wrapper.
 */
import { type Browser, type Page } from 'playwright';
import { DESKTOP, ORIGIN } from './config.js';
import { assert, assertNoConsoleErrors, assertNoPageOverflow, gatePage, waitForPaint, watchErrors } from './harness.js';

/** Each visible scroll wrapper: whether its content is wider than it and scrolls, and any numeric cell or header that wraps onto a second line. */
async function wideTables(page: Page): Promise<readonly { readonly name: string; readonly scrolls: boolean; readonly wrapped: readonly string[] }[]> {
  return page.locator('.review .roster-table-scroll').evaluateAll((wrappers) => wrappers.map((wrapper) => {
    const table = wrapper.querySelector('table');
    const cells = table?.classList.contains('roster-table') ? [...table.querySelectorAll('td, thead th')] : [];
    const lines = (cell: Element): number => {
      const tops = new Set<number>();
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.textContent?.trim() || node.parentElement?.closest('.sr-only')) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) {
          if (box.width > 1 && box.height > 1) tops.add(Math.round(box.top));
        }
      }
      return tops.size;
    };
    return {
      name: table?.getAttribute('aria-label') ?? 'unnamed table',
      scrolls: wrapper.scrollWidth > wrapper.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(wrapper).overflowX),
      wrapped: cells.filter((cell) => lines(cell) > 1).map((cell) => (cell.textContent ?? '').trim()),
    };
  }));
}

export async function checkDraftReview(browser: Browser, width: number): Promise<void> {
  const label = `draft review @ ${String(width)}px`;
  const wide = width >= DESKTOP;
  const page = await gatePage(browser, { viewport: { width, height: 900 } });
  try {
    const errors = watchErrors(page);
    await page.goto(`${ORIGIN}/__visual/review`);
    await page.locator('html[data-visual-ready]').waitFor({ timeout: 20_000 });

    await page.getByRole('button', { name: /bye/i }).click();
    await page.getByRole('table', { name: 'Starters on bye by week' }).waitFor();
    await assertNoPageOverflow(page, `${label}, bye grid`);

    await page.getByRole('tab', { name: 'Picks', exact: true }).click();
    const side = page.getByRole('complementary', { name: 'Pick detail' });
    await side.waitFor();
    const row = page.getByRole('region', { name: 'All your picks' }).locator('.review-row').nth(3);
    await row.click();
    await waitForPaint(page);
    const inline = page.locator('.review-detail-inline');
    assert(await inline.count() === 1, `${label}: the selected row has no detail of its own`);
    const shown = { side: await side.isVisible(), inline: await inline.isVisible() };
    assert(shown.side === wide && shown.inline === !wide, `${label}: expected only the ${wide ? 'side' : 'inline'} pick detail, got ${JSON.stringify(shown)}`);
    await assertNoPageOverflow(page, `${label}, Picks`);

    await page.getByRole('tab', { name: 'League', exact: true }).click();
    // Enlarged reader text exercises table scrolling even with short position labels.
    await page.locator('html').evaluate((root) => { root.style.fontSize = '200%'; });
    await page.getByRole('table', { name: 'Projected starter points by team and position' }).waitFor();
    await waitForPaint(page);
    await assertNoPageOverflow(page, `${label}, League`);
    const tables = await wideTables(page);
    assert(tables.length > 0, `${label}: the League tab has no tables`);
    for (const table of tables) assert(table.wrapped.length === 0, `${label}: "${table.name}" wraps ${table.wrapped.slice(0, 3).join(', ')}`);
    if (!wide) assert(tables.some((table) => table.scrolls), `${label}: no League table is wider than its wrapper and scrolls inside it`);
    assertNoConsoleErrors(errors, label);
  } finally {
    await page.close();
  }
}
