import type { SeasonRange } from '@fantasy-draft/shared/draft';
import { KICKER_DEFENSE_POSITIONS, type Player, type Position } from '@fantasy-draft/shared/league';

/** The model's K and DEF bounds are a special-teams baseline, not a distribution: they get no range. */
const BASELINE_POSITIONS: ReadonlySet<Position> = new Set(KICKER_DEFENSE_POSITIONS);
/** Experimental predictions' readiness limit (draft-readiness.ts), applied where live readiness enforces age. */
const MAX_AGE_MS = 7 * 24 * 3_600_000;

/**
 * Whether a prediction artifact may draw ranges: it targets the workspace's season, and it is no older than the
 * sources it was built from (rankings, identities, team environment) nor, where live readiness enforces age, a week.
 */
export function seasonRangeArtifactReady(
  artifact: { readonly season?: number; readonly generatedAt: string | null },
  context: { readonly season: number; readonly dependencies: readonly (string | null | undefined)[]; readonly now: number; readonly enforceMaxAge: boolean }
): boolean {
  const generated = Date.parse(artifact.generatedAt ?? '');
  if (artifact.season !== context.season || Number.isNaN(generated)) return false;
  if (context.dependencies.some((timestamp) => generated < Date.parse(timestamp ?? ''))) return false;
  return !context.enforceMaxAge || context.now - generated <= MAX_AGE_MS;
}

/**
 * A range worth drawing: a skill position, a floor above the model's clamp at 0, a ceiling above the floor, and the
 * projection between them. Anything else is a placeholder.
 */
export function isUsableSeasonRange(position: Position, { floor, projection, ceiling }: SeasonRange): boolean {
  return !BASELINE_POSITIONS.has(position) && floor > 0 && floor < ceiling && projection >= floor && projection <= ceiling;
}

/** Only the players whose range is usable. */
export function usableSeasonRanges(players: readonly Player[], ranges: ReadonlyMap<string, SeasonRange>): ReadonlyMap<string, SeasonRange> {
  return new Map(players.flatMap((player) => {
    const range = ranges.get(player.id);
    return range && isUsableSeasonRange(player.position, range) ? [[player.id, range] as const] : [];
  }));
}

export interface RangeScale {
  readonly min: number;
  readonly max: number;
}

/**
 * One scale for a set of ranges, so bars drawn on it compare: the lowest floor to the highest ceiling, widened to whole
 * `step`s. Null when there is nothing to scale.
 */
export function rangeScale(ranges: Iterable<SeasonRange>, step = 10): RangeScale | null {
  const list = [...ranges];
  if (list.length === 0) return null;
  const min = Math.floor(Math.min(...list.map((range) => range.floor)) / step) * step;
  const max = Math.ceil(Math.max(...list.map((range) => range.ceiling)) / step) * step;
  return { min, max: max > min ? max : min + step };
}

/**
 * The scale for one player's position: the player's range and the `peers` highest projections at the position, so a
 * starter's bar uses the track instead of one outlier ceiling squeezing every bar to a sliver.
 */
export function positionRangeScale(
  subject: { readonly id: string; readonly position: Position },
  ranges: ReadonlyMap<string, SeasonRange>,
  playerById: ReadonlyMap<string, Pick<Player, 'position'>>,
  peers = 24
): RangeScale | null {
  const own = ranges.get(subject.id);
  const top = [...ranges].flatMap(([id, range]) => playerById.get(id)?.position === subject.position ? [range] : [])
    .sort((a, b) => b.projection - a.projection).slice(0, peers);
  return rangeScale(own ? [own, ...top] : top);
}

/** Where a value sits on the scale, 0-100, clamped to the track. */
export function rangePercent(scale: RangeScale, value: number): number {
  return Math.min(100, Math.max(0, ((value - scale.min) / (scale.max - scale.min)) * 100));
}

/** The range in words, for screen readers and titles. */
export function seasonRangeLabel({ floor, projection, ceiling }: SeasonRange): string {
  return `Range ${String(Math.round(floor))} to ${String(Math.round(ceiling))}, projection ${String(Math.round(projection))}`;
}

/** The experts' best, worst and average overall rank behind the consensus rank. */
export interface ExpertRanks {
  readonly best: number;
  readonly worst: number;
  readonly average: number;
}

/**
 * Each player's expert ranks from the rankings snapshot, joined on the consensus rank: the merge makes one player per
 * ranking row and keeps its rank, so the rank names the row.
 */
export function expertRanksById(
  players: readonly Pick<Player, 'id' | 'ecrRank'>[],
  rankings: readonly { readonly rank: number; readonly bestRank: number; readonly worstRank: number; readonly avgRank: number }[]
): ReadonlyMap<string, ExpertRanks> {
  const byRank = new Map(rankings.map((row) => [row.rank, row]));
  return new Map(players.flatMap((player) => {
    const row = byRank.get(player.ecrRank);
    return row ? [[player.id, { best: row.bestRank, worst: row.worstRank, average: row.avgRank }] as const] : [];
  }));
}

/**
 * The experts' read: their average rank, and their best-to-worst span only when the two differ (the FantasyPros
 * import fills a missing best and worst with the rank, so equal ends mean no spread data, not agreement).
 */
export function expertRankText(ranks: ExpertRanks | undefined): { readonly average: string; readonly span: string | null } | null {
  if (!ranks || !(ranks.average > 0)) return null;
  return {
    average: `#${String(Math.round(ranks.average))}`,
    span: ranks.best !== ranks.worst ? `#${String(ranks.best)}–#${String(ranks.worst)}` : null,
  };
}
