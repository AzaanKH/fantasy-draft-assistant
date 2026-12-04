import type { Player } from '@fantasy-draft/shared/league';
import type { KeeperFile } from '@fantasy-draft/shared/catalog';
import { normalizePlayerName, type MockKeeperAssignment } from '@fantasy-draft/shared/draft';
import { indexByUniqueName, isClampedName } from '@fantasy-draft/shared/units';

/**
 * Resolves each keeper to a player: by its player ID first, else by name and position when exactly
 * one player carries that key. A clamped keeper name never resolves by name, since another player's
 * long name may clamp to the same text. A keeper that does not resolve throws.
 */
export function resolveKeepers(players: readonly Player[], keeperFile: KeeperFile): MockKeeperAssignment[] {
  const playersById = new Map(players.map((player) => [player.id, player]));
  const playersByName = indexByUniqueName(players, (player) => player.name,
    (player) => `${normalizePlayerName(player.name)}:${player.position}`);
  return keeperFile.keepers.map((keeper) => {
    const match = (keeper.playerId ? playersById.get(keeper.playerId) : undefined) ??
      (isClampedName(keeper.playerName)
        ? undefined
        : playersByName.get(`${normalizePlayerName(keeper.playerName)}:${keeper.position}`));
    if (!match || match.position !== keeper.position) throw new Error(`Missing keeper player: ${keeper.playerName}`);
    return {
      playerId: match.id,
      playerName: match.name,
      position: match.position,
      teamIndex: keeper.team - 1,
      round: keeper.round,
    };
  });
}
