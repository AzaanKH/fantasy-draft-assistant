import { describe, expect, it } from 'vitest';
import { decodeStoredUnresolvedPick } from '../catalog/storage-decoders.js';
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
