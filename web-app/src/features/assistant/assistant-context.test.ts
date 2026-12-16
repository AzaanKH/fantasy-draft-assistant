import { type Position } from '@fantasy-draft/shared/league';
import { DEFAULT_ROSTER_REQUIREMENTS } from '@fantasy-draft/shared/league';
import { describe, expect, it } from 'vitest';

import {
  getAlertSignals,
  getAssistantDraftMode,
  getSyncStatus,
  getJustPicked,
  getPickTiles,
  getPickWindow,
  needTakeaway,
  openStarterSlots,
  picksUntilTurn,
  type PickTile,
} from './assistant-context';

const emptyRoster = (): Record<Position, string[]> => ({ QB: [], RB: [], WR: [], TE: [], K: [], DEF: [] });

describe('getPickWindow', () => {
  it('looks to the following pick when the manager is on the clock', () => {
    // 10-team snake, slot 5: picks 5, 16, 25.
    expect(getPickWindow(16, 10, 15, 5, 'snake')).toEqual({
      currentPick: 16,
      onClock: true,
      nextPick: 25,
      picksBetween: [17, 18, 19, 20, 21, 22, 23, 24],
    });
  });

  it('looks to the upcoming pick when another team is on the clock, like Return Probability', () => {
    expect(getPickWindow(12, 10, 15, 5, 'snake')).toEqual({
      currentPick: 12,
      onClock: false,
      nextPick: 16,
      picksBetween: [12, 13, 14, 15],
    });
  });

  it('has no next pick after the manager’s final selection', () => {
    expect(getPickWindow(145, 10, 15, 5, 'snake')).toEqual({ currentPick: 145, onClock: true, nextPick: null, picksBetween: [146, 147, 148, 149, 150] });
  });
});

describe('getPickWindow skips keeper-reserved slots', () => {
  it('moves the next pick past a keeper slot and leaves keeper slots out of the picks between', () => {
    // 10-team snake, slot 5: pick 16 is slot 5's round-2 keeper, so the next real pick is 25.
    expect(getPickWindow(12, 10, 15, 5, 'snake', new Set([14, 16]))).toEqual({
      currentPick: 12,
      onClock: false,
      nextPick: 25,
      picksBetween: [12, 13, 15, 17, 18, 19, 20, 21, 22, 23, 24],
    });
  });
});

describe('openStarterSlots', () => {
  it('counts open slots the way the lineup seats players, FLEX included', () => {
    expect(openStarterSlots(emptyRoster(), DEFAULT_ROSTER_REQUIREMENTS)).toEqual([
      { group: 'QB', count: 1 }, { group: 'TE', count: 1 }, { group: 'RB', count: 2 }, { group: 'WR', count: 2 }, { group: 'FLEX', count: 2 },
    ]);
    // A third RB fills a FLEX slot, not an RB one; K and DEF are never listed.
    const roster = { ...emptyRoster(), QB: ['q'], RB: ['a', 'b', 'c'], TE: ['t'] };
    expect(openStarterSlots(roster, DEFAULT_ROSTER_REQUIREMENTS)).toEqual([{ group: 'WR', count: 2 }, { group: 'FLEX', count: 1 }]);
  });
});

describe('getPickTiles', () => {
  it('lists every pick before your turn in pick order, a turn-around team twice, with its open slots', () => {
    const teamRosters = Array.from({ length: 10 }, emptyRoster);
    teamRosters[3] = { ...emptyRoster(), RB: ['a', 'b'], QB: ['c'] };
    const tiles = getPickTiles({
      window: getPickWindow(17, 10, 15, 5, 'snake'),
      totalTeams: 10,
      totalRounds: 15,
      draftType: 'snake',
      teamRosters,
      rosterRequirements: DEFAULT_ROSTER_REQUIREMENTS,
      draftHistory: [{ teamIndex: 3, teamName: 'Silver Surfers' }],
    });
    expect(tiles.map((tile) => tile.label)).toEqual(['2.07', '2.08', '2.09', '2.10', '3.01', '3.02', '3.03', '3.04']);
    expect(tiles[0]).toMatchObject({ teamName: 'Silver Surfers', onClock: true });
    expect(tiles[7]?.teamName).toBe('Silver Surfers');
    expect(tiles[0]?.openSlots).toEqual([{ group: 'TE', count: 1 }, { group: 'WR', count: 2 }, { group: 'FLEX', count: 2 }]);
  });

  it('has no tiles when you have no later pick', () => {
    const tiles = getPickTiles({
      window: getPickWindow(145, 10, 15, 5, 'snake'),
      totalTeams: 10, totalRounds: 15, draftType: 'snake', teamRosters: [], rosterRequirements: DEFAULT_ROSTER_REQUIREMENTS, draftHistory: [],
    });
    expect(tiles).toEqual([]);
  });
});

describe('needTakeaway', () => {
  const tile = (teamIndex: number, groups: readonly Position[], pick = teamIndex): PickTile =>
    ({ pick, label: `1.0${String(pick)}`, teamIndex, teamName: `Team ${String(teamIndex + 1)}`, openSlots: groups.map((group) => ({ group, count: 1 })), onClock: false });

  it('names the position most teams before you share, counted by team', () => {
    expect(needTakeaway([tile(1, ['QB', 'TE']), tile(2, ['RB', 'TE']), tile(3, ['TE']), tile(4, ['WR'])])).toBe('3 of 4 need a TE');
    expect(needTakeaway([tile(1, ['RB']), tile(2, ['RB', 'WR']), tile(3, [])])).toBe('2 of 3 need an RB');
  });

  it('counts a turn-around team once', () => {
    expect(needTakeaway([tile(9, ['TE'], 9), tile(9, ['TE'], 10), tile(8, ['QB'])])).toBeNull();
  });

  it('names tied positions together', () => {
    expect(needTakeaway([tile(1, ['RB', 'TE']), tile(2, ['RB', 'TE']), tile(3, ['QB'])])).toBe('2 of 3 need RB or TE');
  });

  it('stays quiet when fewer than two teams share a need', () => {
    expect(needTakeaway([tile(1, ['QB']), tile(2, ['RB'])])).toBeNull();
    expect(needTakeaway([tile(1, ['QB', 'RB', 'WR', 'TE'])])).toBeNull();
  });

  it('says the start of a draft plainly, and nothing when every position ties short of every team', () => {
    const all = ['QB', 'RB', 'WR', 'TE'] as const;
    expect(needTakeaway([tile(1, all), tile(2, all), tile(3, all)])).toBe('All 3 need every position');
    expect(needTakeaway([tile(1, all), tile(2, all), tile(3, [])])).toBeNull();
  });
});

describe('getJustPicked', () => {
  it('returns the two latest picks before the current one, oldest first, ignoring future keeper slots', () => {
    const history = [{ pickNumber: 3 }, { pickNumber: 70 }, { pickNumber: 1 }, { pickNumber: 4 }, { pickNumber: 2 }];
    expect(getJustPicked(history, 5).map((pick) => pick.pickNumber)).toEqual([3, 4]);
    expect(getJustPicked([{ pickNumber: 70 }], 1)).toEqual([]);
  });
});

describe('getAlertSignals', () => {
  const rosteredPlayers = [{ id: 'chase', name: "Ja'Marr Chase", position: 'WR' as const, byeWeek: 10 }];

  it('leads with an injury designation and stays silent for healthy players', () => {
    const base = { rosteredPlayers: [], recentPicks: [], currentPick: 1 };
    expect(getAlertSignals({ ...base, player: { id: 'q', position: 'RB', byeWeek: 7, newsStatus: 'questionable' } })).toEqual(['Injury: Questionable']);
    expect(getAlertSignals({ ...base, player: { id: 'o', position: 'RB', byeWeek: 7, newsStatus: 'out' } })).toEqual(['Injury: Out']);
    expect(getAlertSignals({ ...base, player: { id: 'h', position: 'RB', byeWeek: 7, newsStatus: 'healthy' } })).toEqual([]);
  });

  it('labels bye overlap at the same position, falling ADP and a position run', () => {
    expect(getAlertSignals({
      player: { id: 'tee', position: 'WR', byeWeek: 10, consensusAdp: 12.4 },
      rosteredPlayers,
      recentPicks: [{ position: 'QB' }, { position: 'WR' }, { position: 'WR' }, { position: 'RB' }, { position: 'WR' }],
      currentPick: 16,
    })).toEqual([
      "Bye 10 · same as Ja'Marr Chase",
      '4 picks past ADP',
      'WR run · 3 of last 5 picks',
    ]);
  });

  it('omits signals whose data is missing or below the display threshold', () => {
    expect(getAlertSignals({
      player: { id: 'rb', position: 'RB', byeWeek: 10, consensusAdp: undefined },
      rosteredPlayers,
      recentPicks: [{ position: 'RB' }, { position: 'RB' }],
      currentPick: 16,
    })).toEqual([]);
    expect(getAlertSignals({ player: undefined, rosteredPlayers, recentPicks: [], currentPick: 16 })).toEqual([]);
  });
});

describe('draft mode and sync status', () => {
  it('advises in Companion, records in Manual Continuity and drafts only in a mock', () => {
    expect(getAssistantDraftMode('live', 'confirmed')).toBe('companion');
    expect(getAssistantDraftMode('live', 'manual-continuity')).toBe('manual-continuity');
    expect(getAssistantDraftMode('mock', 'disconnected')).toBe('mock');
    expect(getAssistantDraftMode('setup', 'disconnected')).toBe('preview');
  });

  it('names the provider, the last confirmed pick and its age', () => {
    const base = { draftType: 'snake' as const, provider: 'sleeper' as const, lastConfirmedPickNumber: 15, lastSyncAgeMs: 2_000, totalTeams: 10 };
    expect(getSyncStatus({ ...base, mode: 'companion', synchronizationState: 'confirmed' }))
      .toEqual({ tone: 'ok', label: 'Synced with Sleeper · last pick 2.05 · 2s ago' });
    expect(getSyncStatus({ ...base, mode: 'companion', synchronizationState: 'delayed' }).tone).toBe('warn');
    expect(getSyncStatus({ ...base, mode: 'manual-continuity', synchronizationState: 'manual-continuity' }))
      .toEqual({ tone: 'lost', label: 'Sleeper sync unavailable · picks are provisional' });
    expect(getSyncStatus({ ...base, mode: 'mock', synchronizationState: 'disconnected' }).label).toBe('Local mock · no provider sync');
  });
});

describe('picksUntilTurn', () => {
  it('counts the same picks for the context bar and the Next turn strip, on the clock or not', () => {
    // 12 teams, slot 12 on the clock at 1.12: the next turn is 2.01, one pick away (R9 said "0 picks in between"
    // in one place and "Next turn in 1 pick" in the other).
    const onClock = getPickWindow(12, 12, 15, 12, 'snake');
    expect(onClock.onClock).toBe(true);
    expect(picksUntilTurn(onClock)).toBe(1);
    // Slot 1 at 1.03: the next turn is 2.12 (pick 24), 21 picks away.
    expect(picksUntilTurn(getPickWindow(3, 12, 15, 1, 'snake'))).toBe(21);
    expect(picksUntilTurn(getPickWindow(145, 10, 15, 5, 'snake'))).toBeNull();
  });
});
