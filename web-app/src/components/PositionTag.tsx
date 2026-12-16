import type * as React from 'react';
import type { Position } from '@fantasy-draft/shared/league';

/** Filled position tag in its design-system position color; the label is always visible. "RB ×2" with a count. */
export function PositionTag({ position, count = 1 }: { readonly position: Position | 'FLEX'; readonly count?: number }): React.ReactElement {
  return <span className="position-tag" data-position={position}>{position}{count > 1 ? ` ×${String(count)}` : ''}</span>;
}
