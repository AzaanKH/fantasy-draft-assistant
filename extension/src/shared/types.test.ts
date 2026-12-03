import { describe, expect, it } from 'vitest';
import {
  decodeDetectedPick,
  decodeDraftRoomStatus,
  decodeExtensionMessage,
  decodeExtensionState,
  decodeExtensionStateResponse,
} from './boundary-decoders';
import { clampName, MAX_PLAYER_NAME_LENGTH } from '@fantasy-draft/shared/units';

const snapshot = {
  provider: 'sleeper',
  draftId: 'draft-123',
  draft: null,
  picks: [],
  status: 'synced',
  lastPolledAt: 1000,
  lastSuccessfulSyncAt: 1000,
  lastError: null,
} as const;

describe('extension runtime decoders', () => {
  it('validates detected picks and draft room fields', () => {
    expect(() => decodeDetectedPick({
      playerName: 'Breece Hall',
      teamName: 'Team Alpha',
      timestamp: 1000,
    })).not.toThrow();
    expect(() => decodeDetectedPick({
      playerName: 'Breece Hall',
      teamName: 'Team Alpha',
      timestamp: '1000',
    })).toThrow();
    expect(() => decodeDraftRoomStatus({
      isInDraftRoom: true,
      provider: 'espn',
      draftId: '42',
      myDraftSlot: 3,
    })).not.toThrow();
    expect(() => decodeDraftRoomStatus({
      isInDraftRoom: true,
      provider: 'invalid',
      myDraftSlot: 0,
    })).toThrow();
  });

  it('rejects invalid snapshots before accepting extension state', () => {
    const state = {
      picks: [],
      status: { isInDraftRoom: true, provider: 'sleeper', draftId: 'draft-123' },
      snapshot,
    };
    expect(decodeExtensionState(state)).toEqual(state);
    expect(decodeExtensionMessage({ type: 'SYNC_STATE', data: state })).toEqual({ type: 'SYNC_STATE', data: state });
    expect(() => decodeExtensionState({
      ...state,
      snapshot: { ...snapshot, provider: 'invalid' },
    })).toThrow();
    expect(() => decodeExtensionMessage({ type: 'PICK_DETECTED', data: null })).toThrow();
  });
});


describe('extension boundary acceptance', () => {
  it('preserves extra fields and rejects a whole malformed state', () => {
    const pick = { playerName: 'Player', teamName: 'Manager', timestamp: 1000, extra: { provider: 42 } };
    const state = { picks: [pick], status: { isInDraftRoom: false }, extra: 'kept' };
    expect(decodeExtensionState(state)).toEqual(state);
    expect(() => decodeExtensionState({ ...state, picks: [pick, { ...pick, timestamp: 'wrong' }] })).toThrow();
    for (const type of ['GET_DRAFT_STATUS', 'OPEN_SIDE_PANEL']) {
      expect(decodeExtensionMessage({ type, extra: 'kept' })).toEqual({ type, extra: 'kept' });
    }
  });
});

describe('nested sync snapshot decoding', () => {
  const huge = 'n'.repeat(300 * 1024);
  const pick = {
    draftId: 'draft-123', pickNumber: 1, round: 1, rosterId: 1, draftSlot: 1, teamIndex: 0,
    playerId: '4046', playerName: huge, position: 'QB', nflTeam: 'KC', isKeeper: false,
    source: 'sleeper-api', confidence: 'confirmed', observedAt: 1000,
  };
  const state = {
    picks: [],
    status: { isInDraftRoom: true, provider: 'sleeper', draftId: 'draft-123' },
    snapshot: { ...snapshot, picks: [pick] },
  };

  it('returns the clamped snapshot through extension state, messages and responses', () => {
    const clamped = clampName(huge, MAX_PLAYER_NAME_LENGTH);
    expect(decodeExtensionState(state).snapshot?.picks[0]?.playerName).toBe(clamped);
    const message = decodeExtensionMessage({ type: 'SYNC_STATE', data: state });
    expect(message.type === 'SYNC_STATE' && message.data.snapshot?.picks[0]?.playerName).toBe(clamped);
    expect(decodeExtensionStateResponse({ success: true, data: state }).data.snapshot?.picks[0]?.playerName).toBe(clamped);
  });
});
