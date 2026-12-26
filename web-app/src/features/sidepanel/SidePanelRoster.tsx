import { useDraftState } from '@/workspace/WorkspaceProvider';
import { useDraftView } from '@/workspace/useDraftView';
import { POSITIONS, type Player } from '@fantasy-draft/shared/league';
import { type PositionNeed } from '@fantasy-draft/shared/draft';
import * as React from 'react';
import { HERO_CARD, PANEL_CARD, PANEL_LABEL } from './SidePanelFrame';
import { getNeedDescription, getNeedLabel } from './sidepanel-insights';

export function RosterPressure({ needs }: { readonly needs: readonly PositionNeed[] }): React.ReactElement | null {
  const rankedNeeds = needs.filter((need) => getNeedLabel(need) !== 'Filled')
    .sort((left, right) => {
      const order = { critical: 0, high: 1, medium: 2, low: 3, defer: 4, filled: 5 } as const;
      return order[left.priority] - order[right.priority];
    })
    .slice(0, 3);
  if (!rankedNeeds.length) return null;

  return (
    <section className={PANEL_CARD}>
      <div className={PANEL_LABEL}>
        Roster needs
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {rankedNeeds.map((need) => (
          <div key={need.position} className="px-2 text-center" title={getNeedDescription(need)}>
            <div className="position-text text-xs font-bold" data-position={need.position}>
              {need.position} {getNeedLabel(need)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
export function RosterPanel({
  playerById,
  needs,
}: {
  readonly playerById: ReadonlyMap<string, Player>;
  readonly needs: readonly PositionNeed[];
}): React.ReactElement {
  const roster = useDraftView((view) => view.myRoster);
  const config = useDraftState((state) => state.config);

  return (
    <>
      <section className={HERO_CARD}>
        <p className="text-sm text-muted-foreground">Draft slot {String(config.myPickPosition)}</p>
        <div className="mt-3 space-y-1">
          {POSITIONS.map((position) => {
            const playerIds = roster[position];
            return (
              <div key={position} className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-2 px-1 py-2">
                <span className="position-text tabular-nums text-xs font-bold" data-position={position}>{position}</span>
                <span className="min-w-0 text-xs text-muted-foreground">
                  {playerIds.length === 0
                    ? 'Open'
                    : playerIds.map((playerId) => playerById.get(playerId)?.name ?? 'Unknown').join(', ')}
                </span>
                <span className="tabular-nums text-2xs text-muted-foreground">{String(playerIds.length)} / {String(config.rosterRequirements[position].max)}</span>
              </div>
            );
          })}
        </div>
      </section>
      <RosterPressure needs={needs} />
    </>
  );
}
