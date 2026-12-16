import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RangeBar } from './RangeBar';

const range = { floor: 259, projection: 284, ceiling: 313 };
const scale = { min: 200, max: 400 };

it('draws the fill floor to ceiling and the tick at the projection, on the shared scale', () => {
  const html = renderToStaticMarkup(<RangeBar range={range} scale={scale} />);
  expect(html).toContain('left:29.5%;right:43.5%');
  expect(html).toContain('left:42.0%');
  expect(html).toContain('Floor <strong>259</strong>');
});

it('names the mini bar for screen readers instead of writing its values', () => {
  const html = renderToStaticMarkup(<RangeBar range={range} scale={scale} mini />);
  expect(html).toContain('role="img" aria-label="Range 259 to 313, projection 284"');
  expect(html).toContain('data-mini=""');
  expect(html).not.toContain('Floor');
});
