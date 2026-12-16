import type * as React from 'react';
import type { SeasonRange } from '@fantasy-draft/shared/draft';
import { rangePercent, seasonRangeLabel, type RangeScale } from '@/lib/season-range';
import './range-bar.css';

/**
 * A season range on a shared scale: the fill runs floor to ceiling, the tick marks the projection. The full bar is one
 * line, the floor and ceiling either side of the track and the projection after it, all as text. The mini bar (130x14,
 * for rows and cards) is the track alone. Both are named for screen readers ("Range 259 to 313, projection 284").
 */
export function RangeBar({ range, scale, mini = false }: {
  readonly range: SeasonRange;
  /** One scale per view (rangeScale), so every bar on it compares. */
  readonly scale: RangeScale;
  readonly mini?: boolean;
}): React.ReactElement {
  const label = seasonRangeLabel(range);
  const track = (
    <span className="range-track" aria-hidden="true">
      <i style={{ left: `${rangePercent(scale, range.floor).toFixed(1)}%`, right: `${(100 - rangePercent(scale, range.ceiling)).toFixed(1)}%` }} />
      <b style={{ left: `${rangePercent(scale, range.projection).toFixed(1)}%` }} />
    </span>
  );
  return (
    <span className="range-bar" data-mini={mini ? '' : undefined} role="img" aria-label={label} title={label}>
      {mini ? track : (
        <>
          <strong>{Math.round(range.floor)}</strong>{track}<strong>{Math.round(range.ceiling)}</strong>
          <span>Proj <strong>{Math.round(range.projection)}</strong></span>
        </>
      )}
    </span>
  );
}
