import { normalizeProviderTeam, type DraftPickEvent, type DraftType } from '../sync.js';
import { type Player, type Position } from '../player.js';
import { isClampedName } from '../limits.js';
import { getKeeperPickNumber, type KeeperSupplyEntry } from './keeper-supply.js';

export interface DraftPickImportRejection {
  readonly pickNumber: number;
  readonly playerId: string;
  readonly playerName: string;
  readonly nflTeam: string | null;
}

interface ImportedDraftPick {
  readonly pickNumber: number;
  readonly playerId: string;
  readonly playerName: string;
  readonly position: Position;
  readonly teamIndex: number;
  readonly teamName: string;
  readonly isMyPick: boolean;
}

export interface DraftPickImportResult {
  readonly picks: readonly ImportedDraftPick[];
  readonly rejectedPicks: readonly DraftPickImportRejection[];
}

const DRAFT_TEAM_ALIASES: Readonly<Record<string, string>> = {
  JAC: 'JAX',
  OAK: 'LV',
  SD: 'LAC',
  STL: 'LAR',
  WSH: 'WAS',
};

// Rejections are persisted as `unresolvedProviderPicks`, whose stored text
// fields must be non-empty and at most 512 characters; decoding then clamps
// names to MAX_PLAYER_NAME_LENGTH.
const MAX_STORED_TEXT_LENGTH = 512;

function toStoredText(value: string, fallback: string): string {
  const text = value.trim().slice(0, MAX_STORED_TEXT_LENGTH);
  return text.length > 0 ? text : fallback;
}

function toImportRejection(pick: DraftPickEvent): DraftPickImportRejection {
  const playerId = toStoredText(pick.playerId, 'unknown');
  const nflTeam = normalizeProviderTeam(pick.nflTeam);
  return {
    pickNumber: pick.pickNumber,
    playerId,
    playerName: toStoredText(pick.playerName, playerId),
    nflTeam: nflTeam !== null && nflTeam.length <= MAX_STORED_TEXT_LENGTH ? nflTeam : null,
  };
}

function getNormalizedPlayerName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/\b(jr|sr|ii|iii|iv)\.?$/i, '')
    .replace(/[^a-z0-9]/g, '');
}

function getNameTeamKey(name: string, team: string): string {
  const normalizedTeam = team.trim().toUpperCase();
  const canonicalTeam = DRAFT_TEAM_ALIASES[normalizedTeam] ?? normalizedTeam;
  const normalizedName = getNormalizedPlayerName(name);
  return `${normalizedName}|${canonicalTeam}`;
}

function usesCanonicalPlayerIds(pick: DraftPickEvent): boolean {
  // The app's canonical player IDs come from Sleeper. ESPN and Yahoo IDs can
  // be numeric too, but they belong to different namespaces and can collide
  // with an unrelated Sleeper player.
  return pick.source === 'sleeper-api' || pick.source === 'manual';
}

/**
 * Sleeper includes reserved keeper selections in its picks response before the
 * draft reaches them. The active selection is therefore the first unfilled
 * slot, not one after the largest pick number in the payload.
 */
export function getNextOpenPickNumber(
  picks: readonly Pick<DraftPickEvent, 'pickNumber'>[],
  totalPicks: number
): number {
  const filledPickNumbers = new Set(
    picks
      .map((pick) => pick.pickNumber)
      .filter((pickNumber) =>
        Number.isInteger(pickNumber) &&
        pickNumber >= 1 &&
        pickNumber <= totalPicks
      )
  );

  for (let pickNumber = 1; pickNumber <= totalPicks; pickNumber += 1) {
    if (!filledPickNumbers.has(pickNumber)) {
      return pickNumber;
    }
  }

  return totalPicks + 1;
}

function getKeeperSlotKey(playerId: string, pickNumber: number): string {
  return `${playerId}:${String(pickNumber)}`;
}

function isPreloadedKeeperPick(
  pick: DraftPickEvent,
  matchedPlayerId: string,
  preloadedKeeperKeys: ReadonlySet<string>
): boolean {
  return pick.isKeeper &&
    preloadedKeeperKeys.has(getKeeperSlotKey(matchedPlayerId, pick.pickNumber));
}

/**
 * Indexes players by a name-derived key, leaving out keys that two players share. A clamped name
 * never keys a player, because the text that told two long names apart was cut off.
 */
function indexByUniqueName(
  players: readonly Player[],
  keyOf: (player: Player) => string
): ReadonlyMap<string, Player> {
  const unique = new Map<string, Player>();
  const ambiguous = new Set<string>();
  for (const player of players) {
    if (isClampedName(player.name)) continue;
    const key = keyOf(player);
    if (ambiguous.has(key)) continue;
    if (unique.has(key)) {
      unique.delete(key);
      ambiguous.add(key);
    } else {
      unique.set(key, player);
    }
  }
  return unique;
}

/**
 * Matching rules: a canonical player ID wins whenever the provider shares the
 * app's ID namespace. Otherwise a pick resolves by name and NFL team, then by
 * name alone, and only when exactly one player carries that name. A clamped
 * name never resolves by name. Anything else becomes an unresolved pick.
 */
function matchPickPlayer(
  pick: DraftPickEvent,
  playersById: ReadonlyMap<string, Player>,
  playersByNameTeam: ReadonlyMap<string, Player>,
  playersByUniqueName: ReadonlyMap<string, Player>
): Player | undefined {
  const matchedByCanonicalId = usesCanonicalPlayerIds(pick)
    ? playersById.get(pick.playerId)
    : undefined;
  if (matchedByCanonicalId) return matchedByCanonicalId;
  if (isClampedName(pick.playerName)) return undefined;
  const matchedByNameTeam = pick.nflTeam
    ? playersByNameTeam.get(getNameTeamKey(pick.playerName, pick.nflTeam))
    : undefined;
  return matchedByNameTeam ??
    playersByUniqueName.get(getNormalizedPlayerName(pick.playerName));
}

/**
 * Resolves nullable provider positions from local player identity data. Picks
 * that still lack a position are deliberately omitted from the store.
 */
export function resolveDraftPickImports(
  picks: readonly DraftPickEvent[],
  players: readonly Player[],
  myPickPosition: number,
  preloadedKeepers: readonly KeeperSupplyEntry[],
  totalTeams: number,
  draftType: DraftType | null
): DraftPickImportResult {
  const playersById = new Map(players.map((player) => [player.id, player]));
  const playersByNameTeam = indexByUniqueName(
    players,
    (player) => getNameTeamKey(player.name, player.team)
  );
  const playersByUniqueName = indexByUniqueName(
    players,
    (player) => getNormalizedPlayerName(player.name)
  );
  const importedPicks: ImportedDraftPick[] = [];
  const rejectedPicks: DraftPickImportRejection[] = [];
  const preloadedKeeperKeys = new Set(
    totalTeams > 0 && draftType !== null
      ? preloadedKeepers.map((keeper) => getKeeperSlotKey(
        keeper.playerId,
        getKeeperPickNumber(keeper, totalTeams, draftType)
      ))
      : []
  );

  for (const pick of picks) {
    const matchedPlayer = matchPickPlayer(
      pick,
      playersById,
      playersByNameTeam,
      playersByUniqueName
    );

    if (!matchedPlayer) {
      rejectedPicks.push(toImportRejection(pick));
      continue;
    }

    if (isPreloadedKeeperPick(pick, matchedPlayer.id, preloadedKeeperKeys)) {
      continue;
    }

    const isMyPick = pick.draftSlot === myPickPosition;
    importedPicks.push({
      pickNumber: pick.pickNumber,
      playerId: matchedPlayer.id,
      playerName: matchedPlayer.name,
      position: matchedPlayer.position,
      teamIndex: pick.teamIndex,
      teamName: isMyPick ? 'My Team' : `Team ${String(pick.draftSlot)}`,
      isMyPick,
    });
  }

  return {
    picks: importedPicks,
    rejectedPicks,
  };
}
