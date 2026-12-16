import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RangeBar } from './RangeBar';

const range = { floor: 259, projection: 284, ceiling: 313 };
const scale = { min: 200, max: 400 };

it('draws the fill floor to ceiling and the tick at the projection on one line, the values as text', () => {
  const html = renderToStaticMarkup(<RangeBar range={range} scale={scale} />);
  expect(html).toContain('left:29.5%;right:43.5%');
  expect(html).toContain('left:42.0%');
  expect(html).toContain('<strong>259</strong><span class="range-track" aria-hidden="true">');
  expect(html).toContain('Proj <strong>284</strong>');
});

it('keeps the mini bar to the track, named for screen readers', () => {
  const html = renderToStaticMarkup(<RangeBar range={range} scale={scale} mini />);
  expect(html).toContain('role="img" aria-label="Range 259 to 313, projection 284"');
  expect(html).toContain('data-mini=""');
  expect(html).not.toContain('Proj');
});
