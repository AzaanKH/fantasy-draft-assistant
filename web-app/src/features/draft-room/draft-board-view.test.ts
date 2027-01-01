import { describe, expect, it } from 'vitest';
import {
  getDraftBoardCurrentView,
} from './draft-board-view';

describe('getDraftBoardCurrentView', () => {
  it('tracks the active snake slot and the selection window through My Team', () => {
    expect(getDraftBoardCurrentView({ draftType: 'snake',
      currentPick: 7,
      myPickPosition: 1,
      totalTeams: 10,
      totalRounds: 15,
    })).toEqual({
      activeRound: 1,
      activeTeamIndex: 6,
      upcomingMyPickNumber: 20,
    });
  });

  it('ends the selection window on the active pick when My Team is on the clock', () => {
    expect(getDraftBoardCurrentView({ draftType: 'snake',
      currentPick: 20,
      myPickPosition: 1,
      totalTeams: 10,
      totalRounds: 15,
    }).upcomingMyPickNumber).toBe(20);
  });

  it('returns a stable My Team slice after the draft is complete', () => {
    expect(getDraftBoardCurrentView({ draftType: 'snake',
      currentPick: 151,
      myPickPosition: 5,
      totalTeams: 10,
      totalRounds: 15,
    })).toEqual({
      activeRound: null,
      activeTeamIndex: 4,
      upcomingMyPickNumber: null,
    });
  });
});
