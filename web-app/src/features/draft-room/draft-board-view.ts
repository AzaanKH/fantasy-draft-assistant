import { createSlotSequence } from '@fantasy-draft/shared/draft';
import { getPicksUntilMyTurn } from '@/features/draft-board/on-the-clock-utils';
import type { DraftType } from '@fantasy-draft/shared/sync';

interface DraftBoardCurrentView {
  readonly activeRound: number | null;
  readonly activeTeamIndex: number;
  readonly upcomingMyPickNumber: number | null;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function getDraftBoardCurrentView({
  currentPick,
  myPickPosition,
  totalTeams,
  totalRounds,
  draftType,
}: {
  readonly currentPick: number;
  readonly myPickPosition: number;
  readonly totalTeams: number;
  readonly totalRounds: number;
  readonly draftType: DraftType;
}): DraftBoardCurrentView {
  const totalPicks = totalTeams * totalRounds;
  const isComplete = currentPick > totalPicks;
  const activePickNumber = clamp(currentPick, 1, Math.max(1, totalPicks));
  const order = createSlotSequence({ type: draftType, teams: totalTeams, rounds: totalRounds });
  const activeTeamIndex = isComplete
    ? clamp(myPickPosition - 1, 0, Math.max(0, totalTeams - 1))
    : order.at(activePickNumber).teamIndex;
  const picksUntilMyTurn = isComplete
    ? null
    : getPicksUntilMyTurn(
        currentPick,
        myPickPosition,
        totalTeams,
        totalRounds,
        draftType
      );

  return {
    activeRound: isComplete ? null : order.at(activePickNumber).round,
    activeTeamIndex,
    upcomingMyPickNumber: picksUntilMyTurn === null
      ? null
      : currentPick + picksUntilMyTurn,
  };
}
