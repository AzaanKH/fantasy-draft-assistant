import { OFFENSIVE_POSITIONS, type Player, type Position } from '@fantasy-draft/shared/league';
import { createSlotSequence, getKeeperPickNumber, type DraftPick, type KeeperSupplyEntry } from '@fantasy-draft/shared/draft';
import { type DraftProvider, type DraftType } from '@fantasy-draft/shared/sync';
import { type RosterRequirements } from '@fantasy-draft/shared/league';
import { formatDraftSyncAge, type DraftSynchronizationState } from '@/lib/draft-sync-state';
import { getProviderName } from '@/lib/provider-name';
import { getInjuryTag } from '@/lib/player-status';

/** Starter positions shown as team needs; K and DEF are late-round context, not planning signals. */
/** The starter positions the upcoming-teams context reports open. */
export const NEED_POSITIONS = OFFENSIVE_POSITIONS;

type TeamRoster = Readonly<Record<Position, readonly string[]>>;

export interface UpcomingTeamPicks {
  readonly teamIndex: number;
  readonly teamName: string;
  readonly pickLabels: readonly string[];
  readonly openStarters: readonly Position[];
}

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
 * following pick; otherwise it is their upcoming pick.
 */
export function getPickWindow(
  currentPick: number,
  totalTeams: number,
  totalRounds: number,
  myPickPosition: number,
  draftType: DraftType
): PickWindow {
  const totalPicks = totalTeams * totalRounds;
  const myTeamIndex = myPickPosition - 1;
  const order = createSlotSequence({ type: draftType, teams: totalTeams, rounds: totalRounds });
  const onClock = currentPick <= totalPicks &&
    order.at(currentPick).teamIndex === myTeamIndex;
  const nextPick = order.nextForTeam(myTeamIndex, onClock ? currentPick + 1 : currentPick)?.pick ?? null;
  const end = nextPick ?? totalPicks + 1;
  const picksBetween: number[] = [];
  for (let pick = onClock ? currentPick + 1 : currentPick; pick < end; pick += 1) picksBetween.push(pick);
  return { currentPick, onClock, nextPick, picksBetween };
}

/**
 * Picks from now until the manager's next turn, that turn included ("Next turn in 13 picks"), as every Assistant
 * surface states it; null when there is no later pick.
 */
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

function getOpenStarters(roster: TeamRoster | undefined, requirements: RosterRequirements): Position[] {
  return NEED_POSITIONS.filter((position) => (roster?.[position].length ?? 0) < requirements[position].starters);
}

/** The picks a team will actually make: a future keeper slot is already filled. Swap for the shared keeper-aware horizon. */
export function withoutKeeperPicks(
  picks: readonly number[],
  keepers: readonly Pick<KeeperSupplyEntry, 'teamIndex' | 'round'>[],
  totalTeams: number,
  draftType: DraftType
): readonly number[] {
  if (keepers.length === 0) return picks;
  const reserved = new Set(keepers.map((keeper) => getKeeperPickNumber(keeper, totalTeams, draftType)));
  return picks.filter((pick) => !reserved.has(pick));
}

/** Groups the picks before the manager's next turn by team, with each team's open starter positions. */
export function getUpcomingTeamPicks({
  picks,
  totalTeams,
  draftType,
  teamRosters,
  rosterRequirements,
  draftHistory,
}: {
  readonly picks: readonly number[];
  readonly totalTeams: number;
  readonly draftType: DraftType;
  readonly teamRosters: readonly TeamRoster[];
  readonly rosterRequirements: RosterRequirements;
  readonly draftHistory: readonly Pick<DraftPick, 'teamIndex' | 'teamName'>[];
}): readonly UpcomingTeamPicks[] {
  const teamNames = new Map<number, string>();
  draftHistory.forEach((pick) => {
    if (pick.teamName && pick.teamName !== 'My Team') teamNames.set(pick.teamIndex, pick.teamName);
  });
  const byTeam = new Map<number, UpcomingTeamPicks>();
  const order = createSlotSequence({ type: draftType, teams: totalTeams, rounds: Math.max(1, Math.ceil(Math.max(0, ...picks) / totalTeams)) });
  picks.forEach((pick) => {
    const teamIndex = order.at(pick).teamIndex;
    const existing = byTeam.get(teamIndex);
    const label = order.label(pick);
    byTeam.set(teamIndex, existing
      ? { ...existing, pickLabels: [...existing.pickLabels, label] }
      : {
          teamIndex,
          teamName: teamNames.get(teamIndex) ?? `Team ${String(teamIndex + 1)}`,
          pickLabels: [label],
          openStarters: getOpenStarters(teamRosters[teamIndex], rosterRequirements),
        });
  });
  return [...byTeam.values()];
}

export function countTeamsNeeding(teams: readonly UpcomingTeamPicks[], position: Position): number {
  return teams.filter((team) => team.openStarters.includes(position)).length;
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
