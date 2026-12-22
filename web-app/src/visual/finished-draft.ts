/** A completed 10-team, 14-round draft for the post-draft review, with long names so tables and rows meet their widest text. */
import { createSlotSequence } from '@fantasy-draft/shared/draft';
import type { Player, Position } from '@fantasy-draft/shared/league';
import { asVor } from '@fantasy-draft/shared/units';
import type { DraftStoreApi, RecordedDraftPick } from '@/stores/draftStore';

const NAMES = ['Jacory Croskey-Merritt', 'Alex Constantinidis', 'Marvin Harrison Jr.', 'Amon-Ra St. Brown', 'Jonathan Taylor'];
// One position per round, so every team fills every starting slot.
const ROUND_POSITIONS: readonly Position[] = ['RB', 'WR', 'RB', 'WR', 'TE', 'QB', 'WR', 'RB', 'WR', 'RB', 'TE', 'QB', 'K', 'DEF'];
const TEAMS = 10;

export function seedFinishedDraft(store: DraftStoreApi, templates: readonly Player[], now: number): Player[] {
  const order = createSlotSequence({ type: 'snake', teams: TEAMS, rounds: ROUND_POSITIONS.length });
  const players = order.slots.map(({ pick }): Player => {
    const template = templates[pick % templates.length];
    const name = NAMES[pick % NAMES.length];
    const position = ROUND_POSITIONS[Math.ceil(pick / TEAMS) - 1];
    if (!template || !name || !position) throw new Error('Finished-draft fixture requires player templates, names and positions');
    // ADPs land on both sides of the pick, some past the ±10 threshold, so the timeline and both lists have rows.
    const adp = Math.max(1, pick + (pick * 7) % 41 - 20);
    return { ...template, id: `finished-draft-${String(pick)}`, name, position, byeWeek: 5 + (pick * 3) % 10,
      marketAdp: adp, consensusAdp: adp, projectedPoints: 320 - pick * 1.7, valueOverReplacement: asVor(120 - (pick * 11) % 140) };
  });
  const draftHistory: RecordedDraftPick[] = order.slots.flatMap(({ pick, teamIndex }) => {
    const player = players[pick - 1];
    return player ? [{ pickNumber: pick, playerId: player.id, playerName: player.name, position: player.position, teamIndex,
      teamName: teamIndex === 4 ? 'My Team' : `Constantinopolitan Team ${String(teamIndex + 1)}`, timestamp: now, source: 'sync' as const }] : [];
  });
  store.setState({
    config: { ...store.getState().config, totalTeams: TEAMS, totalRounds: ROUND_POSITIONS.length, myPickPosition: 5, draftType: 'snake' },
    draftHistory,
    draftProgress: { anchor: { kind: 'carry', pickNumber: draftHistory.length + 1 }, historyLength: draftHistory.length },
    shortlistedPlayerIds: [],
    keepersInitialized: true,
  });
  return [...players, ...templates];
}
