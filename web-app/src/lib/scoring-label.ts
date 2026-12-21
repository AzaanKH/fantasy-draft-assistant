import { RUSH_ATTEMPT_POINTS } from '@fantasy-draft/shared/draft';

/** Short reception-scoring label for league summaries: Standard, Half-PPR, PPR, or the exact value. */
export function receptionScoringLabel(pointsPerReception: number): string {
  if (pointsPerReception === 0) return 'Standard';
  if (pointsPerReception === 0.5) return 'Half-PPR';
  if (pointsPerReception === 1) return 'PPR';
  return `${String(pointsPerReception)} PPR`;
}

/** The quick mock's points-per-carry choices, as select options. */
export const RUSH_ATTEMPT_OPTIONS = RUSH_ATTEMPT_POINTS.map((points) => ({
  value: String(points),
  label: points === 0 ? 'None' : `+${String(points)}`,
}));
