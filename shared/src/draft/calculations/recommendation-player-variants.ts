import type { ECRPlayer } from '../../catalog/decoders.js';
import type { FantasyProsAdpPlayer, FantasyProsNewsItem, FantasyProsProjection } from '../../fantasypros.js';
import type { NFLTeam, Player, PlayerPrediction } from '../../player.js';
import type { TeamEnvironment } from '../../team-environment.js';
import {
  mergePlayerData,
  type PlayerIdentityData,
  type PlayerMergeLeagueContext,
  type SleeperADPPlayer,
} from './player-value.js';

export interface CorePlayerDataSources {
  readonly onWarning?: (message: string) => void;
  readonly rankings: readonly ECRPlayer[];
  readonly projections: readonly FantasyProsProjection[];
  readonly news: readonly FantasyProsNewsItem[];
  readonly sleeperPlayers: readonly SleeperADPPlayer[];
  readonly teamEnvironments: Readonly<Partial<Record<NFLTeam, TeamEnvironment>>>;
  readonly fantasyProsAdp: readonly FantasyProsAdpPlayer[];
  readonly identities: readonly PlayerIdentityData[];
  readonly leagueContext: PlayerMergeLeagueContext;
}

export function mergeCoreSources(
  sources: CorePlayerDataSources,
  modelPredictions: readonly PlayerPrediction[]
): Player[] {
  return mergePlayerData(
    sources.rankings,
    sources.projections,
    sources.news,
    sources.sleeperPlayers,
    sources.teamEnvironments,
    {
      modelPredictions,
      onWarning: sources.onWarning,
      fantasyProsAdp: sources.fantasyProsAdp,
      identities: sources.identities,
      leagueContext: sources.leagueContext,
    }
  );
}
