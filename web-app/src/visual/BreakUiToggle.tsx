import * as React from 'react';
import { BREAK_UI_DATASETS, type BreakUiDataset } from './break-ui-fixtures';

/** The fixture URL with `?data=` set, every other parameter kept. */
export function breakUiHref(location: Pick<Location, 'pathname' | 'search' | 'hash'>, dataset: BreakUiDataset): string {
  const params = new URLSearchParams(location.search);
  params.set('data', dataset);
  return `${location.pathname}?${params.toString()}${location.hash}`;
}

/**
 * Dev-only chrome for break-UI checks: swaps the Assistant fixture's dataset through the URL, so a reload keeps it.
 * Deliberately plain (system font, gray track, white active segment, no motion) and outside the design under test.
 */
export function BreakUiToggle({ current }: { readonly current: BreakUiDataset }): React.ReactElement {
  return (
    <nav
      aria-label="Fixture data"
      data-break-ui-toggle=""
      style={{
        position: 'fixed', left: '50%', bottom: 12, zIndex: 2147483647, transform: 'translateX(-50%)', display: 'flex', gap: 2, padding: 3,
        borderRadius: 8, background: '#e5e5e5', boxShadow: '0 1px 3px rgba(0,0,0,.25)', font: '12px/1.2 system-ui, sans-serif', whiteSpace: 'nowrap',
      }}
    >
      {BREAK_UI_DATASETS.map((dataset) => (
        <a
          key={dataset.id}
          href={breakUiHref(window.location, dataset.id)}
          aria-current={dataset.id === current ? 'page' : undefined}
          data-break-ui-dataset={dataset.id}
          style={{
            padding: '5px 10px', borderRadius: 6, color: '#111', textDecoration: 'none',
            background: dataset.id === current ? '#fff' : 'transparent', fontWeight: dataset.id === current ? 600 : 400,
          }}
        >
          {dataset.label}
        </a>
      ))}
    </nav>
  );
}
