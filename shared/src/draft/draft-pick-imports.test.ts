import { describe, expect, it } from 'vitest';
import { decodeStoredUnresolvedPick } from '../catalog/storage-decoders.js';
import { clampName, MAX_PLAYER_NAME_LENGTH } from '../limits.js';
import type { Player } from '../player.js';
import { asProbability, asRank, asVor } from '../units/brands.js';
import { normalizeSleeperPick, type DraftPickEvent, type SleeperDraftPick } from '../sync.js';
import { resolveDraftPickImports } from './draft-pick-imports.js';

// Sleeper's picks payload for a free agent drafted in a mock: `team` is "".
const sleeperFreeAgentPick: SleeperDraftPick = {
  round: 1, roster_id: 1, player_id: '11632', picked_by: 'user-1', pick_no: 1,
  metadata: { first_name: 'Free', last_name: 'Agent', position: 'WR', team: '', status: 'Active' },
  is_keeper: null, draft_slot: 1, draft_id: 'draft-123',
};

function providerPick(overrides: Partial<DraftPickEvent> = {}): DraftPickEvent {
  return { ...normalizeSleeperPick(sleeperFreeAgentPick), ...overrides };
}

function rejectionsOf(pick: DraftPickEvent) {
  return resolveDraftPickImports([pick], [], 1, [], 0, 'snake').rejectedPicks;
}

describe('unresolved provider pick storage shape', () => {
  it('stores a Sleeper free agent with a blank team as a decodable unresolved pick', () => {
    const [rejection] = rejectionsOf(providerPick());
    expect(rejection).toEqual({ pickNumber: 1, playerId: '11632', playerName: 'Free Agent', nflTeam: null });
    expect(decodeStoredUnresolvedPick(rejection)).toEqual(rejection);
  });

  it('normalizes blank and padded provider text from any provider before it is stored', () => {
    for (const nflTeam of ['', '   ']) {
      const [rejection] = rejectionsOf(providerPick({ source: 'espn-extension', nflTeam }));
      expect(rejection?.nflTeam).toBeNull();
      expect(() => decodeStoredUnresolvedPick(rejection)).not.toThrow();
    }
    expect(rejectionsOf(providerPick({ nflTeam: ' det ' }))[0]?.nflTeam).toBe('DET');
    const [unnamed] = rejectionsOf(providerPick({ playerName: '  ' }));
    expect(unnamed?.playerName).toBe('11632');
    const [anonymous] = rejectionsOf(providerPick({ playerId: '', playerName: '' }));
    expect(anonymous).toMatchObject({ playerId: 'unknown', playerName: 'unknown' });
    expect(() => decodeStoredUnresolvedPick(anonymous)).not.toThrow();
  });

  it('rejects the raw blank-team shape at the storage decoder', () => {
    expect(() => decodeStoredUnresolvedPick({ pickNumber: 1, playerId: '11632', playerName: 'Free Agent', nflTeam: '' }))
      .toThrow(/nflTeam/);
  });
});

function catalogPlayer(id: string, name: string, team: Player['team'] = 'DET'): Player {
  return {
    id, name: clampName(name, MAX_PLAYER_NAME_LENGTH), position: 'WR', team, byeWeek: 6,
    ecrRank: asRank(1), positionalRank: asRank(1), sleeperAdp: 1, valueScore: 0, marketRank: 1, marketAdp: 1,
    marketAdpTrend: 0, isContractYear: false, offensiveEnvironmentScore: 5, projectedPoints: 200,
    valueOverReplacement: asVor(10), tier: 1, tierDropoffScore: 0.8, nextPickSurvivalProbability: asProbability(0.5),
    ceilingScore: 7, floorScore: 6, upsideScore: 6, uncertaintyScore: 3, injuryRiskScore: 2,
    predictionSource: 'heuristic', newsStatus: 'healthy', stackPartnerTeam: 'DET', highlightLevel: 'neutral',
  };
}

describe('pick identity matching', () => {
  // Both names clamp to the same 80-unit text at every decode boundary.
  const alice = `${'x'.repeat(79)} Alice`;
  const bob = `${'x'.repeat(79)} Bob`;
  const longNamePlayers = [catalogPlayer('a', alice), catalogPlayer('b', bob)];
  const longPick = (overrides: Partial<DraftPickEvent>) => providerPick({
    nflTeam: 'DET', position: 'WR', ...overrides,
  });

  it('imports a Sleeper pick by canonical ID even when a clamped name collides with another player', () => {
    expect(clampName(alice, MAX_PLAYER_NAME_LENGTH)).toBe(clampName(bob, MAX_PLAYER_NAME_LENGTH));
    const pick = longPick({ playerId: 'a', playerName: clampName(alice, MAX_PLAYER_NAME_LENGTH) });
    const { picks, rejectedPicks } = resolveDraftPickImports([pick], longNamePlayers, 1, [], 0, 'snake');
    expect(rejectedPicks).toEqual([]);
    expect(picks.map((imported) => imported.playerId)).toEqual(['a']);
  });

  it('prefers the canonical ID over a different player with the same name and team', () => {
    const players = [catalogPlayer('a', 'Same Name'), catalogPlayer('b', 'Other Name')];
    const pick = longPick({ playerId: 'b', playerName: 'Same Name' });
    expect(resolveDraftPickImports([pick], players, 1, [], 0, 'snake').picks[0]?.playerId).toBe('b');
  });

  it('leaves an ambiguous clamped pair unresolved when the provider has no shared ID', () => {
    const pick = longPick({ source: 'espn-extension', playerId: '9001', playerName: clampName(bob, MAX_PLAYER_NAME_LENGTH) });
    const { picks, rejectedPicks } = resolveDraftPickImports([pick], longNamePlayers, 1, [], 0, 'snake');
    expect(picks).toEqual([]);
    expect(rejectedPicks).toEqual([{
      pickNumber: 1, playerId: '9001', playerName: clampName(bob, MAX_PLAYER_NAME_LENGTH), nflTeam: 'DET',
    }]);
    expect(() => decodeStoredUnresolvedPick(rejectedPicks[0])).not.toThrow();
  });

  it('never resolves a clamped name by name, even with a single catalog candidate', () => {
    const pick = longPick({ source: 'espn-extension', playerId: '9001', playerName: clampName(bob, MAX_PLAYER_NAME_LENGTH) });
    const result = resolveDraftPickImports([pick], [catalogPlayer('a', alice)], 1, [], 0, 'snake');
    expect(result.picks).toEqual([]);
    expect(result.rejectedPicks).toHaveLength(1);
  });

  it('leaves two unclamped players sharing a name and team unresolved instead of picking the last', () => {
    const players = [catalogPlayer('a', 'Same Name'), catalogPlayer('b', 'Same Name')];
    const pick = longPick({ source: 'yahoo-public', playerId: 'y1', playerName: 'Same Name' });
    expect(resolveDraftPickImports([pick], players, 1, [], 0, 'snake').rejectedPicks).toHaveLength(1);
  });

  it('still matches ordinary names from providers without shared IDs', () => {
    const players = [catalogPlayer('a', "Ja'Marr Chase", 'CIN'), catalogPlayer('b', 'Other Name')];
    const pick = longPick({ source: 'espn-extension', playerId: '9001', playerName: 'JaMarr Chase', nflTeam: 'CIN' });
    expect(resolveDraftPickImports([pick], players, 1, [], 0, 'snake').picks[0]?.playerId).toBe('a');
  });
});
