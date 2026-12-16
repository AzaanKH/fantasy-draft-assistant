import { OFFENSIVE_POSITIONS, POSITIONS, type Player, type Position } from '@fantasy-draft/shared/league';
import { createSlotSequence, type DraftPick } from '@fantasy-draft/shared/draft';
import { type DraftProvider, type DraftType } from '@fantasy-draft/shared/sync';
import { type RosterRequirements } from '@fantasy-draft/shared/league';
import { formatDraftSyncAge, type DraftSynchronizationState } from '@/lib/draft-sync-state';
import { getProviderName } from '@/lib/provider-name';
import { getInjuryTag } from '@/lib/player-status';
import { buildLineup } from './roster-needs';

/** Starter positions shown as team needs; K and DEF are late-round context, not planning signals. */
/** The starter positions the upcoming-teams context reports open. */
export const NEED_POSITIONS = OFFENSIVE_POSITIONS;

type TeamRoster = Readonly<Record<Position, readonly string[]>>;

export interface PickWindow {
  readonly currentPick: number;
  /** Whether the manager owns the current pick. */
  readonly onClock: boolean;
  /** The manager's selection that bounds Return Probability: the following pick when on the clock, otherwise the upcoming one. */
  readonly nextPick: number | null;
  /** Other teams' picks before that selection. */
  readonly picksBetween: readonly number[];
}

/**
 * Matches the recommendation engine's Next-Pick Horizon: on the clock, the horizon is the manager's
 * following pick; otherwise it is their upcoming pick. Keeper-reserved slots (`reserved`, DraftView.keeperPickNumbers)
 * are skipped, as the % estimates skip them, so the hero, the rail and the estimates name the same pick.
 */
export function getPickWindow(
  currentPick: number,
  totalTeams: number,
  totalRounds: number,
  myPickPosition: number,
  draftType: DraftType,
  reserved?: ReadonlySet<number>
): PickWindow {
  const totalPicks = totalTeams * totalRounds;
  const myTeamIndex = myPickPosition - 1;
  const order = createSlotSequence({ type: draftType, teams: totalTeams, rounds: totalRounds });
  const onClock = currentPick <= totalPicks &&
    order.at(currentPick).teamIndex === myTeamIndex;
  const nextPick = order.nextForTeam(myTeamIndex, onClock ? currentPick + 1 : currentPick, reserved)?.pick ?? null;
  const end = nextPick ?? totalPicks + 1;
  const picksBetween: number[] = [];
  for (let pick = onClock ? currentPick + 1 : currentPick; pick < end; pick += 1) if (!reserved?.has(pick)) picksBetween.push(pick);
  return { currentPick, onClock, nextPick, picksBetween };
}

export function picksUntilTurn(window: Pick<PickWindow, 'currentPick' | 'nextPick'>): number | null {
  return window.nextPick === null ? null : window.nextPick - window.currentPick;
}

/** "1 pick" / "13 picks". */
export function formatPickCount(count: number): string {
  return `${String(count)} ${count === 1 ? 'pick' : 'picks'}`;
}

/**
 * "Next turn in 23 picks (2.12)": the one wording and count the context bar, the laptop summary and the wide rail
 * all show. Null when the manager has no later pick.
 */
export function formatNextTurn(count: number | null, nextPickLabel: string | null): string | null {
  return count === null || nextPickLabel === null ? null : `Next turn in ${formatPickCount(count)} (${nextPickLabel})`;
}

/** A team's open starting slots by group, as its lineup seats them: two RB slots open is one entry of 2. */
export interface OpenSlot {
  readonly group: Position | 'FLEX';
  readonly count: number;
}

/**
 * Open starting slots, counted with the same lineup the Roster needs tab draws (buildLineup), so a surplus RB fills
 * FLEX and two empty RB spots read "RB ×2". K and DEF are late-round context and left out.
 */
export function openStarterSlots(roster: TeamRoster | undefined, requirements: RosterRequirements): readonly OpenSlot[] {
  // Only positions decide which slots stay open, so projections are left at 0.
  const players = roster ? POSITIONS.flatMap((position) => roster[position].map((id) => ({ id, name: '', position, projectedPoints: 0, ceilingScore: 0, byeWeek: 0 }))) : [];
  const counts = new Map<OpenSlot['group'], number>();
  for (const slot of buildLineup(players, requirements).slots) {
    if (slot.player === null && slot.group !== 'K' && slot.group !== 'DEF') counts.set(slot.group, (counts.get(slot.group) ?? 0) + 1);
  }
  return [...counts].map(([group, count]) => ({ group, count }));
}

/** One pick before the manager's next turn, in pick order. */
export interface PickTile {
  readonly pick: number;
  readonly label: string;
  readonly teamIndex: number;
  readonly teamName: string;
  readonly openSlots: readonly OpenSlot[];
  /** Another team is on the clock with this pick. */
  readonly onClock: boolean;
}

/** Team names from recorded picks; a team with none is "Team N" by its slot. */
export function teamNamesFrom(draftHistory: readonly Pick<DraftPick, 'teamIndex' | 'teamName'>[]): ReadonlyMap<number, string> {
  const names = new Map<number, string>();
  draftHistory.forEach((pick) => {
    if (pick.teamName && pick.teamName !== 'My Team') names.set(pick.teamIndex, pick.teamName);
  });
  return names;
}

/** Every other team's pick between now and the manager's next turn (PickWindow.picksBetween), one tile per pick. */
export function getPickTiles({
  window,
  totalTeams,
  totalRounds,
  draftType,
  teamRosters,
  rosterRequirements,
  draftHistory,
}: {
  readonly window: PickWindow;
  readonly totalTeams: number;
  readonly totalRounds: number;
  readonly draftType: DraftType;
  readonly teamRosters: readonly TeamRoster[];
  readonly rosterRequirements: RosterRequirements;
  readonly draftHistory: readonly Pick<DraftPick, 'teamIndex' | 'teamName'>[];
}): readonly PickTile[] {
  if (window.nextPick === null) return [];
  const names = teamNamesFrom(draftHistory);
  const order = createSlotSequence({ type: draftType, teams: totalTeams, rounds: totalRounds });
  const needs = new Map<number, readonly OpenSlot[]>();
  return window.picksBetween.map((pick) => {
    const { teamIndex, label } = order.at(pick);
    let openSlots = needs.get(teamIndex);
    if (!openSlots) {
      openSlots = openStarterSlots(teamRosters[teamIndex], rosterRequirements);
      needs.set(teamIndex, openSlots);
    }
    return { pick, label, teamIndex, teamName: names.get(teamIndex) ?? `Team ${String(teamIndex + 1)}`, openSlots, onClock: pick === window.currentPick };
  });
}

/** Distinct teams among the tiles (a turn-around team picks twice), each with its open slots. */
export function teamsBefore(tiles: readonly PickTile[]): ReadonlyMap<number, readonly OpenSlot[]> {
  return new Map(tiles.map((tile) => [tile.teamIndex, tile.openSlots]));
}

export function countTeamsNeeding(tiles: readonly PickTile[], position: Position): number {
  return [...teamsBefore(tiles).values()].filter((slots) => slots.some((slot) => slot.group === position)).length;
}

/**
 * "3 of 4 need a TE": the starter position most of the teams before you still need, counted by team. Only when two
 * or more share it; tied positions are named together. Every position tied says nothing unless every team needs all
 * of them, as at the start of a draft.
 */
export function needTakeaway(tiles: readonly PickTile[]): string | null {
  const teams = teamsBefore(tiles).size;
  if (teams < 2) return null;
  const counts = NEED_POSITIONS.map((position) => ({ position, count: countTeamsNeeding(tiles, position) }));
  const most = Math.max(...counts.map(({ count }) => count));
  if (most < 2) return null;
  const top = counts.filter(({ count }) => count === most).map(({ position }) => position);
  if (top.length === NEED_POSITIONS.length) return most === teams ? `All ${String(teams)} need every position` : null;
  const last = top.at(-1) ?? '';
  const named = top.length === 1 ? `${last === 'RB' ? 'an' : 'a'} ${last}` : `${top.slice(0, -1).join(', ')} or ${last}`;
  return `${String(most)} of ${String(teams)} need ${named}`;
}

/** The latest picks before the current one, oldest first: what happened while the manager was in the other tab. */
export function getJustPicked<P extends Pick<DraftPick, 'pickNumber'>>(draftHistory: readonly P[], currentPick: number, count = 2): readonly P[] {
  return draftHistory.filter((pick) => pick.pickNumber < currentPick).sort((first, second) => first.pickNumber - second.pickNumber).slice(-count);
}

const DISPLAY_ONLY_ALERT_THRESHOLDS = {
  minPicksPastAdp: 3,
  minPositionRunPicks: 3,
  positionRunWindow: 5,
} as const;

/** A run on `position` among the latest picks (at least 3 of the last 5), or null. Shared by the alerts and the cards. */
export function getPositionRun(position: Position, recentPicks: readonly Pick<DraftPick, 'position'>[]): { readonly count: number; readonly window: number } | null {
  const window = recentPicks.slice(-DISPLAY_ONLY_ALERT_THRESHOLDS.positionRunWindow);
  const count = window.filter((pick) => pick.position === position).length;
  return count >= DISPLAY_ONLY_ALERT_THRESHOLDS.minPositionRunPicks ? { count, window: window.length } : null;
}

/**
 * Optional, text-labelled signals for a candidate. Each is omitted when its data is unavailable;
 * none of them changes the recommendation order.
 */
export function getAlertSignals({
  player,
  rosteredPlayers,
  recentPicks,
  currentPick,
}: {
  readonly player: Pick<Player, 'id' | 'position' | 'byeWeek' | 'consensusAdp'> & Partial<Pick<Player, 'newsStatus'>> | undefined;
  readonly rosteredPlayers: readonly Pick<Player, 'id' | 'name' | 'position' | 'byeWeek'>[];
  readonly recentPicks: readonly Pick<DraftPick, 'position'>[];
  readonly currentPick: number;
}): readonly string[] {
  if (!player) return [];
  const signals: string[] = [];
  // Injury first: it is the one signal about whether the player plays at all.
  const injury = player.newsStatus ? getInjuryTag(player.newsStatus) : null;
  if (injury) signals.push(`Injury: ${injury.label}`);
  const sameBye = rosteredPlayers.find((rostered) =>
    rostered.id !== player.id &&
    rostered.position === player.position &&
    player.byeWeek > 0 &&
    rostered.byeWeek === player.byeWeek
  );
  if (sameBye) signals.push(`Bye ${String(player.byeWeek)} · same as ${sameBye.name}`);

  const adp = player.consensusAdp;
  if (typeof adp === 'number' && adp > 0) {
    const picksPast = Math.round(currentPick - adp);
    if (picksPast >= DISPLAY_ONLY_ALERT_THRESHOLDS.minPicksPastAdp) signals.push(`${String(picksPast)} picks past ADP`);
  }

  const run = getPositionRun(player.position, recentPicks);
  if (run) signals.push(`${player.position} run · ${String(run.count)} of last ${String(run.window)} picks`);
  return signals;
}

/**
 * How the manager is drafting, which decides the main action.
 * Companion advises beside the provider draft room and never submits provider picks.
 */
export type AssistantDraftMode = 'companion' | 'manual-continuity' | 'mock' | 'preview';

export function getAssistantDraftMode(
  sessionMode: 'setup' | 'mock' | 'live',
  synchronizationState: DraftSynchronizationState
): AssistantDraftMode {
  if (sessionMode === 'mock') return 'mock';
  if (sessionMode === 'setup') return 'preview';
  return synchronizationState === 'manual-continuity' ? 'manual-continuity' : 'companion';
}

export type SyncTone = 'ok' | 'pending' | 'local' | 'warn' | 'lost';

/** Sync freshness for the context bar. Every recommendation is stale when this falls behind. */
export function getSyncStatus({
  mode,
  provider,
  synchronizationState,
  lastConfirmedPickNumber,
  lastSyncAgeMs,
  totalTeams,
  draftType,
}: {
  readonly mode: AssistantDraftMode;
  readonly provider: DraftProvider | null;
  readonly synchronizationState: DraftSynchronizationState;
  readonly lastConfirmedPickNumber: number;
  readonly lastSyncAgeMs: number | null;
  readonly totalTeams: number;
  readonly draftType: DraftType;
}): { readonly tone: SyncTone; readonly label: string } {
  if (mode === 'mock') return { tone: 'local', label: 'Local mock · no provider sync' };
  if (mode === 'preview') return { tone: 'local', label: 'Preview · no draft connected' };
  const name = getProviderName(provider);
  if (mode === 'manual-continuity') return { tone: 'lost', label: `${name} sync unavailable · picks are provisional` };
  const age = formatDraftSyncAge(lastSyncAgeMs);
  const lastPick = lastConfirmedPickNumber > 0
    ? ` · last pick ${createSlotSequence({ type: draftType, teams: totalTeams, rounds: Math.ceil(lastConfirmedPickNumber / totalTeams) }).label(lastConfirmedPickNumber)}`
    : '';
  if (synchronizationState === 'reconciling') return { tone: 'pending', label: `Syncing latest ${name} picks` };
  if (synchronizationState === 'delayed') return { tone: 'warn', label: `${name} delayed · last sync ${age}` };
  if (synchronizationState === 'disconnected') return { tone: 'lost', label: `${name} disconnected` };
  if (synchronizationState === 'complete') return { tone: 'ok', label: `${name} draft complete` };
  return { tone: 'ok', label: `Synced with ${name}${lastPick} · ${age}` };
}
