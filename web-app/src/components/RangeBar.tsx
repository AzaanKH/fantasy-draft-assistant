import type * as React from 'react';
import type { SeasonRange } from '@fantasy-draft/shared/draft';
import { rangePercent, seasonRangeLabel, type RangeScale } from '@/lib/season-range';
import './range-bar.css';

/**
 * A season range on a shared scale: the fill runs floor to ceiling, the tick marks the projection. The full bar
 * writes Floor, Proj and Ceiling above the track, so the values read as text at any width. The mini bar (130x14,
 * for rows and cards) is the track alone, named for screen readers ("Range 259 to 313, projection 284").
 */
export function RangeBar({ range, scale, mini = false }: {
  readonly range: SeasonRange;
  /** One scale per view (rangeScale), so every bar on it compares. */
  readonly scale: RangeScale;
  readonly mini?: boolean;
}): React.ReactElement {
  const left = rangePercent(scale, range.floor);
  const track = (
    <span className="range-track" aria-hidden={!mini || undefined} role={mini ? 'img' : undefined} aria-label={mini ? seasonRangeLabel(range) : undefined}>
      <i style={{ left: `${left.toFixed(1)}%`, right: `${(100 - rangePercent(scale, range.ceiling)).toFixed(1)}%` }} />
      <b style={{ left: `${rangePercent(scale, range.projection).toFixed(1)}%` }} />
    </span>
  );
  if (mini) return <span className="range-bar" data-mini="">{track}</span>;
  return (
    <span className="range-bar">
      <span className="range-values">
        {([['Floor', range.floor], ['Proj', range.projection], ['Ceiling', range.ceiling]] as const).map(([label, value]) => (
          <span key={label}>{label} <strong>{Math.round(value)}</strong></span>
        ))}
      </span>
      {track}
    </span>
  );
}
