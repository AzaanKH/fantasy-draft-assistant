import { decodeProviderDraftSnapshot } from './catalog/sync-decoders.js';
import { isDraftMetadata, isDraftSyncUpdate, isSleeperDraftPick, isSleeperDraftMetadata } from './catalog/sync-decoders.js';
import { describe, expect, it } from 'vitest';
import { MAX_PLAYER_NAME_LENGTH } from './limits.js';
import {
  DraftSyncEngine,
  normalizeSleeperDraftMetadata,
  normalizeSleeperPick,
  normalizeSleeperPicks,
  resolveSleeperDraftLeagueId,
  type SleeperDraftMetadata,
  type SleeperDraftPick,
} from './sync.js';

function createDraft(): SleeperDraftMetadata {
  return {
    draft_id: 'draft-123',
    status: 'drafting',
    type: 'snake',
    settings: {
      teams: 10,
      rounds: 15,
      pick_timer: 30,
    },
    draft_order: null,
  };
}

function createPick(
  pickNo: number,
  playerId: string,
  rosterId: number | null = pickNo
): SleeperDraftPick {
  return {
    round: 1,
    roster_id: rosterId,
    player_id: playerId,
    picked_by: `user-${pickNo}`,
    pick_no: pickNo,
    metadata: {
      first_name: `Player`,
      last_name: `${pickNo}`,
      position: 'WR',
      team: 'DET',
      status: 'Active',
    },
    is_keeper: null,
    draft_slot: pickNo,
    draft_id: 'draft-123',
  };
}

describe('normalizeSleeperPicks', () => {
  const slots = { '1': 7, '2': 4, '3': 9 };

  it('credits a traded pick to the roster that made it, keeping its board column', () => {
    const draft = { ...createDraft(), slot_to_roster_id: slots };
    const [own, traded] = normalizeSleeperPicks(draft, [createPick(1, 'p1', 7), createPick(2, 'p2', 9)]);
    expect(own).toMatchObject({ draftSlot: 1, teamIndex: 0 });
    expect(traded).toMatchObject({ draftSlot: 2, teamIndex: 2, rosterId: 9 });
  });

  it.each([
    ['a mock pick without a roster', slots, null],
    ['a roster the draft does not map', slots, 99],
    ['a draft without a slot map', null, 9],
    ['a slot outside the league', { '11': 9 }, 9],
  ])('falls back to the board column for %s', (_name, slot_to_roster_id, rosterId) => {
    const [pick] = normalizeSleeperPicks({ ...createDraft(), slot_to_roster_id }, [createPick(2, 'p2', rosterId)]);
    expect(pick).toMatchObject({ draftSlot: 2, teamIndex: 1 });
  });
});

describe('DraftSyncEngine', () => {
  it.each([
    { pickNumber: 151 }, { round: 16 }, { draftSlot: 11 }, { teamIndex: 10 },
    { pickNumber: 0 }, { round: 0 }, { draftSlot: 0 }, { teamIndex: -1 },
    { pickNumber: 1.5 },
  ])('rejects invalid picks without changing accepted state: %j', (overrides) => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const draft = normalizeSleeperDraftMetadata(createDraft());
    const pick = normalizeSleeperPick(createPick(1, 'p1'));
    const accepted = engine.reconcile(draft, [pick]);
    expect(() => engine.reconcile(draft, [{ ...pick, ...overrides }]))
      .toThrow('Invalid draft metadata or picks');
    expect(engine.getSnapshot()).toBe(accepted.snapshot);
    expect(engine.reconcile(draft, [pick]).newPicks).toEqual([]);
  });

  it.each([
    { playerName: 123 }, { playerId: 'x'.repeat(129) },
    { confidence: 'invalid' }, { source: 'invalid' }, { position: 'invalid' },
    { observedAt: Infinity }, { isKeeper: 'yes' }, { nflTeam: 123 },
  ])('rejects malformed normalized picks before engine state changes: %j', overrides => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const draft = normalizeSleeperDraftMetadata(createDraft());
    const pick = normalizeSleeperPick(createPick(1, 'p1'));
    const accepted = engine.reconcile(draft, [pick]);
    expect(() => {
      const decoded = decodeProviderDraftSnapshot({ draft, picks: [{ ...pick, ...overrides }] });
      engine.reconcile(decoded.draft, decoded.picks);
    }).toThrow();
    expect(engine.getSnapshot()).toBe(accepted.snapshot);
  });

  it('clamps an oversized player name instead of rejecting the provider snapshot', () => {
    const draft = normalizeSleeperDraftMetadata(createDraft());
    const pick = { ...normalizeSleeperPick(createPick(1, 'p1')), playerName: 'x'.repeat(300) };
    const decoded = decodeProviderDraftSnapshot({ draft, picks: [pick, normalizeSleeperPick(createPick(2, 'p2'))] });
    expect(decoded.picks.map(row => row.playerName)).toEqual([`${'x'.repeat(MAX_PLAYER_NAME_LENGTH - 1)}\u2026`, 'Player 2']);
  });

  it('caps the pick list at the active draft capacity and accepts the final pick', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const draft = normalizeSleeperDraftMetadata(createDraft());
    const picks = Array.from({ length: 150 }, (_, index) => ({
      ...normalizeSleeperPick(createPick(1, `p${index}`)),
      pickNumber: index + 1,
      round: Math.floor(index / 10) + 1,
      draftSlot: index % 10 + 1,
      teamIndex: index % 10,
    }));
    expect(engine.reconcile(draft, picks).snapshot.picks).toHaveLength(150);
    expect(() => engine.reconcile(draft, [...picks, ...picks.slice(0, 1)]))
      .toThrow('Invalid draft metadata or picks');
  });

  it('rejects invalid metadata before inspecting draft bounds', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const draft = normalizeSleeperDraftMetadata(createDraft());
    Reflect.deleteProperty(draft, 'settings');
    expect(() => engine.reconcile(draft, []))
      .toThrow('Invalid draft metadata or picks');
  });

  it('records new picks from a snapshot', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const result = engine.reconcile(normalizeSleeperDraftMetadata(createDraft()), [
      createPick(1, 'p1'),
      createPick(2, 'p2'),
    ].map(normalizeSleeperPick));

    expect(result.newPicks).toHaveLength(2);
    expect(result.snapshot.picks).toHaveLength(2);
    expect(result.snapshot.picks[0]?.pickNumber).toBe(1);
    expect(result.snapshot.status).toBe('synced');
  });

  it('does not emit duplicate picks on later snapshots', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    engine.reconcile(
      normalizeSleeperDraftMetadata(createDraft()),
      [createPick(1, 'p1')].map(normalizeSleeperPick)
    );

    const result = engine.reconcile(normalizeSleeperDraftMetadata(createDraft()), [
      createPick(1, 'p1'),
      createPick(2, 'p2'),
    ].map(normalizeSleeperPick));

    expect(result.newPicks).toHaveLength(1);
    expect(result.newPicks[0]?.pickNumber).toBe(2);
    expect(result.snapshot.picks).toHaveLength(2);
  });

  it('keeps canonical content on an unchanged poll while updating freshness', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const first = engine.reconcile(
      normalizeSleeperDraftMetadata(createDraft()),
      [normalizeSleeperPick(createPick(1, 'p1'))],
      100
    );
    const repeated = engine.reconcile(
      normalizeSleeperDraftMetadata(createDraft()),
      [normalizeSleeperPick(createPick(1, 'p1'))],
      200
    );

    expect(repeated.changed).toBe(false);
    expect(repeated.newPicks).toEqual([]);
    expect(repeated.snapshot.picks).toBe(first.snapshot.picks);
    expect(repeated.snapshot.draft).toBe(first.snapshot.draft);
    expect(repeated.snapshot.lastSuccessfulSyncAt).toBe(200);

    const paused = engine.reconcile(
      normalizeSleeperDraftMetadata({ ...createDraft(), status: 'paused' }),
      [normalizeSleeperPick(createPick(1, 'p1'))],
      300
    );
    expect(paused.changed).toBe(true);
    expect(paused.snapshot.draft?.status).toBe('paused');
  });

  it('reconciles removed and corrected picks from the latest snapshot', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    engine.reconcile(
      normalizeSleeperDraftMetadata(createDraft()),
      [createPick(1, 'p1'), createPick(2, 'p2')].map(normalizeSleeperPick)
    );

    const result = engine.reconcile(
      normalizeSleeperDraftMetadata(createDraft()),
      [createPick(1, 'replacement')].map(normalizeSleeperPick)
    );

    expect(result.newPicks).toHaveLength(1);
    expect(result.newPicks[0]?.playerId).toBe('replacement');
    expect(result.snapshot.picks).toHaveLength(1);
    expect(result.snapshot.picks[0]?.playerId).toBe('replacement');
  });

  it('tracks sync failures in snapshot state', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    engine.beginSync(100);
    const snapshot = engine.failSync('boom', 200);

    expect(snapshot.status).toBe('error');
    expect(snapshot.lastError).toBe('boom');
    expect(snapshot.lastPolledAt).toBe(200);
  });

  it('accepts paused drafts and picks without an assigned roster', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const pausedDraft: SleeperDraftMetadata = {
      ...createDraft(),
      status: 'paused',
    };
    const unassignedPick = createPick(1, 'p1', null);

    expect(isSleeperDraftMetadata(pausedDraft)).toBe(true);
    expect(isSleeperDraftPick(unassignedPick)).toBe(true);

    const result = engine.reconcile(
      normalizeSleeperDraftMetadata(pausedDraft),
      [normalizeSleeperPick(unassignedPick)]
    );

    expect(result.snapshot.draft?.status).toBe('paused');
    expect(result.snapshot.picks[0]?.rosterId).toBeNull();
    expect(isDraftSyncUpdate({ type: 'snapshot', snapshot: result.snapshot })).toBe(true);
  });

  it('resolves the source league from Sleeper league-mock metadata', () => {
    const leagueMock: SleeperDraftMetadata = {
      ...createDraft(),
      league_id: null,
      metadata: {
        league_id: 'league-123',
        type: 'league_mock',
      },
    };

    expect(isSleeperDraftMetadata(leagueMock)).toBe(true);
    expect(resolveSleeperDraftLeagueId(leagueMock)).toBe('league-123');
    expect(normalizeSleeperDraftMetadata(leagueMock).leagueId).toBe('league-123');
    expect(isSleeperDraftMetadata({
      ...leagueMock,
      metadata: { league_id: 123 },
    })).toBe(false);
  });

  it('maps a Sleeper free agent blank team to null and keeps a usable name', () => {
    const freeAgent = createPick(1, '11632');
    const metadata = freeAgent.metadata ? { ...freeAgent.metadata, team: '' } : null;
    expect(normalizeSleeperPick({ ...freeAgent, metadata }).nflTeam).toBeNull();
    expect(normalizeSleeperPick({ ...freeAgent, metadata: metadata ? { ...metadata, team: ' det ' } : null }).nflTeam).toBe('DET');
    expect(normalizeSleeperPick({ ...freeAgent, metadata: metadata ? { ...metadata, first_name: '', last_name: ' ' } : null }).playerName)
      .toBe('11632');
  });

  it('preserves an unrecognized Sleeper position as null', () => {
    const unknownPositionPick = createPick(1, 'p1');
    const normalizedPick = normalizeSleeperPick({
      ...unknownPositionPick,
      metadata: unknownPositionPick.metadata
        ? {
          ...unknownPositionPick.metadata,
          position: 'ATH',
        }
        : null,
    });

    expect(normalizedPick.position).toBeNull();
    expect(
      normalizeSleeperPick({
        ...unknownPositionPick,
        metadata: null,
      }).position
    ).toBeNull();

    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const result = engine.reconcile(
      normalizeSleeperDraftMetadata(createDraft()),
      [normalizedPick]
    );

    expect(
      isDraftSyncUpdate({ type: 'snapshot', snapshot: result.snapshot })
    ).toBe(true);
    expect(
      isDraftSyncUpdate({
        type: 'snapshot',
        snapshot: {
          ...result.snapshot,
          picks: [{ ...normalizedPick, position: 'ATH' }],
        },
      })
    ).toBe(false);
  });

  it('rejects sync envelopes with inconsistent nested session identities atomically', () => {
    const engine = new DraftSyncEngine('sleeper', 'draft-123');
    const snapshot = engine.reconcile(normalizeSleeperDraftMetadata(createDraft()), [normalizeSleeperPick(createPick(1, 'p1'))]).snapshot;
    expect(isDraftSyncUpdate({ type: 'snapshot', snapshot: { ...snapshot, draft: { ...snapshot.draft, draftId: 'other' } } })).toBe(false);
    expect(isDraftSyncUpdate({ type: 'snapshot', snapshot: { ...snapshot, picks: [{ ...snapshot.picks[0], draftId: 'other' }] } })).toBe(false);
    expect(isDraftSyncUpdate({ type: 'pick', snapshot, pick: { ...snapshot.picks[0], draftId: 'other' } })).toBe(false);
  });

  it('rejects malformed draft orders and sync updates at runtime boundaries', () => {
    expect(isSleeperDraftMetadata({ ...createDraft(), draft_order: ['not-a-slot'] })).toBe(false);
    expect(isSleeperDraftMetadata({ ...createDraft(), draft_order: { user: '1' } })).toBe(false);
    expect(isDraftMetadata({
      ...normalizeSleeperDraftMetadata(createDraft()),
      draftOrder: { user: '1' },
    })).toBe(false);
    expect(isDraftSyncUpdate({ type: 'snapshot', snapshot: { draftId: 'draft-123' } })).toBe(false);
    expect(isDraftSyncUpdate({
      type: 'heartbeat', provider: 'sleeper', draftId: 'draft-123',
      lastPolledAt: 200, lastSuccessfulSyncAt: 200,
    })).toBe(true);
    expect(isDraftSyncUpdate({
      type: 'heartbeat', provider: 'sleeper', draftId: 'draft-123',
      lastPolledAt: '200', lastSuccessfulSyncAt: 200,
    })).toBe(false);
  });
});
