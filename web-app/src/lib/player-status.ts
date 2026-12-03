import type { NewsStatus, Player } from '@fantasy-draft/shared/league';

export interface InjuryTag {
  readonly abbreviation: string;
  readonly label: string;
  readonly tone: 'warn' | 'bad';
}

/**
 * Compact availability tag from the player's news status. Only designations the
 * data actually carries are shown; healthy and unknown players get no tag.
 */
export function getInjuryTag(status: NewsStatus): InjuryTag | null {
  switch (status) {
    case 'questionable': return { abbreviation: 'Q', label: 'Questionable', tone: 'warn' };
    case 'limited': return { abbreviation: 'LIM', label: 'Limited', tone: 'warn' };
    case 'out': return { abbreviation: 'O', label: 'Out', tone: 'bad' };
    case 'healthy':
    case 'unknown':
      return null;
  }
}

/** "WR2"-style position rank. */
export function formatPositionRank(player: Pick<Player, 'position' | 'positionalRank'>): string {
  return `${player.position}${String(player.positionalRank)}`;
}

/** Observed draft ADP, falling back to the market ADP the catalog derives from it. */
export function getPlayerAdp(player: Pick<Player, 'consensusAdp' | 'marketAdp'>): number | null {
  const adp = player.consensusAdp ?? player.marketAdp;
  return Number.isFinite(adp) && adp > 0 ? adp : null;
}

export function formatAdp(adp: number | null): string {
  return adp === null ? '—' : adp >= 100 ? Math.round(adp).toLocaleString('en-US') : adp.toFixed(1);
}

/** Whether the catalog knows the bye week: 0 is its "unknown". */
export function isKnownBye(byeWeek: number): boolean {
  return Number.isInteger(byeWeek) && byeWeek > 0;
}

/** A bye week, or "—" when the catalog has none, as a missing ADP reads. */
export function formatBye(byeWeek: number): string {
  return isKnownBye(byeWeek) ? String(byeWeek) : '—';
}
