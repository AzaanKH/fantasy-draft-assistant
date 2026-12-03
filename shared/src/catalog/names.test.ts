import { describe, expect, it } from 'vitest';
import { MAX_PLAYER_NAME_LENGTH, MAX_TEAM_NAME_LENGTH } from '../limits.js';
import { decodePlayerIdentityFile, decodeSleeperDataFile } from './decoders.js';
import { decodeShadowRecommendationEvent } from './shadow-decoders.js';
import { decodeStoredDraftKeeper, decodeStoredDraftPick, decodeStoredUnresolvedPick } from './storage-decoders.js';

const ellipsis = '…';
const clampedPlayer = `${'p'.repeat(MAX_PLAYER_NAME_LENGTH - 1)}${ellipsis}`;
const storedPick = {
  pickNumber: 1, playerId: 'p1', playerName: 'Player One', position: 'WR', teamIndex: 0, teamName: 'Team 1', timestamp: 1, source: 'sync',
};

describe('persisted name bounds', () => {
  it('loads names saved before the bound, clamped, instead of dropping the pick', () => {
    // Older saves allowed up to 512 characters; longer text was never written but must not fail either.
    const pick = decodeStoredDraftPick({ ...storedPick, playerName: 'p'.repeat(600), teamName: 't'.repeat(512) });
    expect(pick.playerName).toBe(clampedPlayer);
    expect(pick.teamName).toBe(`${'t'.repeat(MAX_TEAM_NAME_LENGTH - 1)}${ellipsis}`);
    expect(decodeStoredDraftKeeper({ playerId: 'p1', playerName: 'p'.repeat(200), position: 'RB', teamIndex: 0, round: 1, isMyKeeper: true }).playerName).toBe(clampedPlayer);
    expect(decodeStoredUnresolvedPick({ pickNumber: 1, playerId: 'p1', playerName: 'p'.repeat(81), nflTeam: null }).playerName).toBe(clampedPlayer);
  });

  it('keeps names at the limit and still rejects empty names', () => {
    const atLimit = decodeStoredDraftPick({ ...storedPick, playerName: 'p'.repeat(MAX_PLAYER_NAME_LENGTH), teamName: 't'.repeat(MAX_TEAM_NAME_LENGTH) });
    expect(atLimit.playerName).toHaveLength(MAX_PLAYER_NAME_LENGTH);
    expect(atLimit.teamName).toHaveLength(MAX_TEAM_NAME_LENGTH);
    expect(() => decodeStoredDraftPick({ ...storedPick, playerName: '' })).toThrow();
    expect(() => decodeStoredDraftPick({ ...storedPick, teamName: '' })).toThrow();
    expect(decodeStoredDraftPick({ ...storedPick, teamName: '   ' }).teamName).toBe('   ');
  });

  it('clamps emoji names without splitting a character', () => {
    const name = '\u{1F3C8}'.repeat(MAX_PLAYER_NAME_LENGTH);
    const pick = decodeStoredDraftPick({ ...storedPick, playerName: name });
    expect(pick.playerName).toBe(`${'\u{1F3C8}'.repeat((MAX_PLAYER_NAME_LENGTH - 2) / 2)}${ellipsis}`);
    expect(pick.playerName.length).toBeLessThanOrEqual(MAX_PLAYER_NAME_LENGTH);
  });
});

describe('imported data name bounds', () => {
  it('keeps an oversized Sleeper ADP row, clamped, without a dropped-row warning', () => {
    const warnings: string[] = [];
    const file = decodeSleeperDataFile({
      fetchedAt: '2026-08-01T00:00:00.000Z', source: 'sleeper', playerCount: 1,
      players: [{ name: 'p'.repeat(500), position: 'WR', team: 'DET', playerId: '1', sleeperAdp: 10 }],
    }, { onWarning: (message) => warnings.push(message) });
    expect(file.players.map(player => player.name)).toEqual([clampedPlayer]);
    expect(warnings).toEqual([]);
  });

  it('still rejects whitespace-only canonical identity names', () => {
    const identity = (name: string) => ({
      generatedAt: '2026-08-01T00:00:00.000Z', season: 2026,
      coverage: { fantasyProsRankingMatchRate: 1, matchedDefenses: 32 },
      players: [{ canonicalId: 'c1', name, aliases: [name], position: 'QB', team: 'KC' }],
    });
    expect(decodePlayerIdentityFile(identity('p'.repeat(200))).players[0]?.aliases).toEqual([clampedPlayer]);
    expect(() => decodePlayerIdentityFile(identity('   '))).toThrow();
  });
});

describe('API request name bounds', () => {
  it('clamps shadow recommendation names that the server previously rejected', () => {
    const recommendation = { playerId: 'p1', playerName: 'p'.repeat(129), position: 'WR', score: 1 };
    const event = decodeShadowRecommendationEvent({
      eventId: 'e1', season: 2026, draftId: 'd1', pickNumber: 1, observedAt: '2026-08-01T00:00:00.000Z',
      experiment: { sourceLabel: 'Experimental prediction artifact', modelVersion: 'v1', generatedAt: '2026-08-01T00:00:00.000Z', freshness: 'ready' },
      coreDecision: { ecrAnchor: 'FantasyPros ECR', policy: 'p', bestPick: recommendation, bestPlayer: recommendation, recommendations: [recommendation] },
      shadowRecommendations: [recommendation], disagreement: false,
      context: { draftProvider: 'sleeper', leagueSettingsFingerprint: 'f', totalTeams: 10, totalRounds: 15, myPickPosition: 1,
        draftedPlayerIds: [], rosterPlayerIds: [], positionNeeds: [] },
    });
    expect(event.coreDecision.bestPick.playerName).toBe(clampedPlayer);
  });
});
