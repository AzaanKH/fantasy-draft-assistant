import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'draft-review.css'), 'utf8');

it('shows one pick detail per layout: the side copy from 900px, the inline copy below it', () => {
  // Scoped under .review-picks so it outranks .review-detail's later display: grid.
  const wide = css.slice(css.indexOf('@media (min-width: 900px)'));
  expect(wide.slice(0, wide.indexOf('\n}'))).toContain('.review-picks .review-detail-inline { display: none; }');
  expect(css).toContain('@media (max-width: 899.98px) { .review-picks > [data-inline] { display: none; } }');
});

it('lets the panel column shrink, so wide tables scroll in their own wrapper instead of the page', () => {
  expect(css).toContain('.review-panel { display: grid; grid-template-columns: minmax(0, 1fr);');
});

it('keeps wide review tables, sr-only text included, inside their scroll wrapper with one-line numbers', () => {
  expect(css).toContain('.review .roster-table-scroll { position: relative; }');
  expect(css).toContain('.review .roster-table-scroll > .roster-table :is(td, thead th) { white-space: nowrap; }');
});
