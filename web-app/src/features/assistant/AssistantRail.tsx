import { PositionTag } from '@/components/PositionTag';
import type { Player, Position } from '@fantasy-draft/shared/league';
import type { PositionNeed, Recommendation } from '@fantasy-draft/shared/draft';
import type { DraftProvider } from '@fantasy-draft/shared/sync';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import * as React from 'react';
import { useIsPhone } from '@/hooks/useIsPhone';
import { type AssistantDraftMode, type OpenSlot, type PickTile, countTeamsNeeding, teamsBefore } from './assistant-context';
import { survivalPercent } from '@fantasy-draft/shared/draft';

/** Ordered, local, draft-specific queue. Each player shows the chance of reaching the next pick. */
export function AssistantQueue({
  queuedPlayerIds,
  playerById,
  recommendationById,
  bestPick,
  nextPickLabel,
  mode,
  provider,
  onMove,
  onRemove,
  onSelect,
}: {
  readonly queuedPlayerIds: readonly string[];
  readonly playerById: ReadonlyMap<string, Player>;
  readonly recommendationById: ReadonlyMap<string, Recommendation>;
  readonly bestPick: Recommendation | null;
  readonly nextPickLabel: string | null;
  readonly mode: AssistantDraftMode;
  readonly provider: DraftProvider | null;
  readonly onMove: (playerId: string, offset: number) => void;
  readonly onRemove: (playerId: string) => void;
  readonly onSelect: (playerId: string) => void;
}): React.ReactElement {
  const firstDiffers = bestPick !== null && queuedPlayerIds.length > 0 && queuedPlayerIds[0] !== bestPick.playerId;

  return (
    <section className="rec-rail-section" aria-labelledby="rec-queue-heading">
      <div className="rec-section-heading">
        <h2 id="rec-queue-heading">Your queue</h2>
        <span className="rec-muted">{String(queuedPlayerIds.length)} {queuedPlayerIds.length === 1 ? 'player' : 'players'}</span>
      </div>
      {firstDiffers ? (
        <p className="rec-rail-note">Your first queued player differs from the best-value pick, <strong className="rec-accent">{bestPick.playerName}</strong>.</p>
      ) : null}
      {queuedPlayerIds.length === 0 ? (
        <p className="rec-rail-note">Empty. Queue players you would take at your next pick.</p>
      ) : (
        <ol className="rec-queue">
          {queuedPlayerIds.map((playerId, index) => {
            const player = playerById.get(playerId);
            const recommendation = recommendationById.get(playerId);
            const survival = recommendation ? survivalPercent(recommendation) : null;
            const name = player?.name ?? recommendation?.playerName ?? 'Unknown player';
            return (
              <li key={playerId}>
                <span className="rec-queue-index">{String(index + 1)}</span>
                <button type="button" className="rec-queue-identity" onClick={() => { onSelect(playerId); }}>
                  <strong>{name}</strong>
                  <span className="rec-meta">
                    {player ? <PositionTag position={player.position} /> : null}
                    <span className={survival !== null && survival < 35 ? 'rec-attention' : undefined}>
                      {survival === null
                        ? 'Timing unavailable'
                        : `${String(survival)}% at ${nextPickLabel ?? 'next pick'}`}
                    </span>
                  </span>
                </button>
                <span className="rec-queue-actions">
                  <button type="button" className="rec-icon-button" aria-label={`Move ${name} up in queue`} disabled={index === 0} onClick={() => { onMove(playerId, -1); }}><ChevronUp aria-hidden="true" /></button>
                  <button type="button" className="rec-icon-button" aria-label={`Move ${name} down in queue`} disabled={index === queuedPlayerIds.length - 1} onClick={() => { onMove(playerId, 1); }}><ChevronDown aria-hidden="true" /></button>
                  <button type="button" className="rec-icon-button" aria-label={`Remove ${name} from queue`} onClick={() => { onRemove(playerId); }}><X aria-hidden="true" /></button>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {/* Only a live draft needs the caveat: a provider's autopick reads its own queue, not this one. */}
      {mode === 'companion' || mode === 'manual-continuity' ? (
        <p className="rec-muted rec-rail-help">
          {`Local to this assistant.${provider === 'sleeper' ? ' Sleeper autopick uses your Sleeper queue.' : ''} Queuing does not change recommendations.`}
        </p>
      ) : null}
    </section>
  );
}

/** Open starter slots as position tags; "Starters set" when none is open. */
function NeedTags({ slots }: { readonly slots: readonly OpenSlot[] }): React.ReactElement {
  return (
    <span className="rec-need-tags">
      {slots.length === 0 ? <span className="rec-muted">Starters set</span>
        : slots.map((slot) => <PositionTag key={slot.group} position={slot.group} count={slot.count} />)}
    </span>
  );
}

/** "RB ×2, FLEX", for titles and screen readers. */
function spokenSlots(slots: readonly OpenSlot[]): string {
  return slots.length === 0 ? 'starters set' : `needs ${slots.map((slot) => `${slot.group}${slot.count > 1 ? ` \u00d7${String(slot.count)}` : ''}`).join(', ')}`;
}

/** Picks a phone lists before "more"; the sentence above them already sums up the rest. */
const PHONE_UPCOMING = 5;

/**
 * Every pick before the manager's next turn, in pick order, with each team's open starter slots, then their own. The
 * order is projected from the draft format: traded picks are not known until they are made.
 */
export function UpcomingPicks({
  rail,
  viewedPosition,
}: {
  readonly rail: BeforeYourPickData;
  readonly viewedPosition: Position | null;
}): React.ReactElement | null {
  const { tiles, mine } = rail;
  const isPhone = useIsPhone();
  const [showAll, setShowAll] = React.useState(false);
  if (tiles.length === 0 || mine === null) return null;
  const listed = isPhone && !showAll && tiles.length > PHONE_UPCOMING + 1 ? tiles.slice(0, PHONE_UPCOMING) : tiles;
  const teams = teamsBefore(tiles).size;
  const needing = viewedPosition ? countTeamsNeeding(tiles, viewedPosition) : 0;

  return (
    <section className="rec-rail-section" aria-labelledby="rec-upcoming-heading">
      <div className="rec-section-heading">
        <h2 id="rec-upcoming-heading">Before your next pick</h2>
        <span className="rec-muted">Projected order</span>
      </div>
      {viewedPosition ? (
        <p className="rec-upcoming-demand">
          {needing > 0
            ? <><strong>{String(needing)} of {String(teams)}</strong> still need a starting {viewedPosition}.</>
            : <>None of them needs a starting {viewedPosition}.</>}
        </p>
      ) : null}
      <ol className="rec-upcoming">
        {listed.map((tile) => (
          <li key={tile.pick}>
            <span className="rec-pick" data-clock={tile.onClock ? '' : undefined}>{tile.label}</span>
            <span className="rec-upcoming-team" title={tile.teamName}>{tile.teamName}</span>
            <NeedTags slots={tile.openSlots} />
          </li>
        ))}
        {listed.length < tiles.length ? (
          <li className="rec-upcoming-rest">
            <button type="button" className="rec-text-button" onClick={() => { setShowAll(true); }}>{String(tiles.length - listed.length)} more picks</button>
          </li>
        ) : null}
        <li>
          <span className="rec-pick" data-mine="">{mine.label}</span>
          <span className="rec-upcoming-team">You</span>
          <NeedTags slots={mine.openSlots} />
        </li>
      </ol>
      <p className="rec-muted rec-rail-help">{UPCOMING_NEEDS_NOTE}</p>
    </section>
  );
}

/** Starter slots by position, from the same team needs used by the recommendation policy. */
export function AssistantRoster({
  needs,
  rosterNames,
  rosterSize,
  totalRounds,
}: {
  readonly needs: readonly PositionNeed[];
  readonly rosterNames: Readonly<Partial<Record<Position, readonly string[]>>>;
  readonly rosterSize: number;
  readonly totalRounds: number;
}): React.ReactElement {
  return (
    <section className="rec-rail-section" aria-labelledby="rec-roster-heading">
      <div className="rec-section-heading">
        <h2 id="rec-roster-heading">Your roster</h2>
        <span className="rec-muted">{String(rosterSize)} / {String(totalRounds)}</span>
      </div>
      <ul className="rec-roster">
        {needs.map((need) => {
          const names = rosterNames[need.position] ?? [];
          const open = Math.max(0, need.startersNeeded - need.startersFilled);
          return (
            <li key={need.position}>
              <PositionTag position={need.position} />
              <span className="min-w-0">
                {names.length > 0 ? names.join(', ') : open > 1 ? `${String(open)} starters open` : open === 1 ? 'Starter open' : 'No starter slot'}
                {names.length > 0 && open > 0 ? <span className="rec-muted">, {String(open)} open</span> : null}
              </span>
              <span className="rec-muted">{String(need.startersFilled)} / {String(need.startersNeeded)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Custom team names are shortened to this many characters on a tile; the full name is in its title. */
const TILE_NAME_CHARS = 7;

/** "T7" for a default "Team 7" name; a provider's own name is kept, shortened. */
function shortTeamName(teamName: string): string {
  const slot = /^Team (\d+)$/.exec(teamName)?.[1];
  if (slot) return `T${slot}`;
  return teamName.length > TILE_NAME_CHARS ? `${teamName.slice(0, TILE_NAME_CHARS - 1).trimEnd()}\u2026` : teamName;
}

/** The surname a tight line can hold: "Nacua" for "Puka Nacua". */
function surname(playerName: string): string {
  return playerName.trim().split(/\s+/).slice(1).join(' ') || playerName;
}

/** The opponents' needs are roster context: they never feed the % estimates. */
export const UPCOMING_NEEDS_NOTE = 'Context only; not used in the % estimates.';

/** What the rail and the phone strip show; built once by the page from the shared pick window. */
export interface BeforeYourPickData {
  /** Before any pick is made (or outside a draft): one short line. */
  readonly preview: boolean;
  /** Other teams' picks before the manager's next turn, in pick order. */
  readonly tiles: readonly PickTile[];
  /** The manager's next pick; null when they have no later pick. */
  readonly mine: { readonly label: string; readonly picksAway: number; readonly openSlots: readonly OpenSlot[] } | null;
  readonly justPicked: readonly { readonly pickNumber: number; readonly label: string; readonly teamName: string; readonly playerName: string; readonly position: Position }[];
  readonly takeaway: string | null;
}

/** Picks the rail names before "+N"; the phone strip keeps fewer so "You" always fits. */
const RAIL_TILES = 5;
const STRIP_TILES = 3;

function PickTiles({ rail, shown }: { readonly rail: BeforeYourPickData; readonly shown: number }): React.ReactElement | null {
  const { tiles, mine } = rail;
  if (rail.preview || mine === null) return null;
  const rest = tiles.length - shown;
  return (
    <ol className="rec-picks" aria-label="Projected order" title="Projected order">
      {tiles.slice(0, shown).map((tile) => (
        <li key={tile.pick} className="rec-pick" data-clock={tile.onClock ? '' : undefined} title={`${tile.teamName} ${spokenSlots(tile.openSlots)}`}>
          <b>{tile.label}</b>
          <span aria-hidden="true">{shortTeamName(tile.teamName)}</span>
          <span className="sr-only">{tile.onClock ? `${tile.teamName}, on the clock,` : tile.teamName} {spokenSlots(tile.openSlots)}</span>
        </li>
      ))}
      {rest > 0 ? <li className="rec-muted">+{String(rest)}<span className="sr-only"> more</span></li> : null}
      <li className="rec-pick" data-mine="" title={`Your pick ${spokenSlots(mine.openSlots)}`}>
        <b>{mine.label}</b>
        <span><span className="sr-only">Your pick, </span>In {String(mine.picksAway)}</span>
      </li>
    </ol>
  );
}

/** The takeaway, or a short line in its place: back to back with no team between, or the first pick in preview. */
function RailLine({ rail }: { readonly rail: BeforeYourPickData }): React.ReactElement | null {
  if (rail.takeaway) {
    // "3 of 4" in bold, in normal ink: the rail stays calm, and yellow means only "on the clock".
    const [, share = '', need = rail.takeaway] = /^(.+?) (need .*)$/.exec(rail.takeaway) ?? [];
    return <span className="rec-bp-take" data-takeaway="" title={UPCOMING_NEEDS_NOTE}><b>{share}</b> {need}</span>;
  }
  if (rail.mine === null) return null;
  if (rail.preview) return <span>Your first pick: {rail.mine.label}</span>;
  return rail.tiles.length === 0 ? <span>Back to back</span> : null;
}

/**
 * "Before your pick", at the top of the analysis column: who just picked (what happened while the manager was in the
 * provider's tab), the next picks until theirs, and the shared need among those teams. Every pick, with each team's
 * open slots, is in the dock's Queue & roster. Its height is fixed so the analysis can be sized around it.
 */
export function BeforeYourPickRail({ rail, queueCount, onRevealQueue }: {
  /** Undefined while loading. */
  readonly rail: BeforeYourPickData | undefined;
  readonly queueCount: number | undefined;
  /** Switches the dock below the list to the queue and brings it on screen. Omitted while loading. */
  readonly onRevealQueue?: () => void;
}): React.ReactElement {
  const just = rail && !rail.preview ? rail.justPicked : [];
  return (
    <section id="before-your-pick" className="rec-bp" tabIndex={-1} aria-labelledby="rec-bp-heading" data-rail-summary="">
      <h2 id="rec-bp-heading" className="sr-only">Before your pick</h2>
      {just.length > 0 ? (
        <p className="rec-bp-line" data-just-picked="">
          <span className="rec-muted">Just picked</span>
          {just.map((pick) => (
            <span key={pick.pickNumber} title={`${pick.label} ${pick.teamName}: ${pick.playerName}`}>
              {pick.label} {shortTeamName(pick.teamName)} <b>{surname(pick.playerName)}</b> <PositionTag position={pick.position} />
            </span>
          ))}
        </p>
      ) : null}
      {rail ? <PickTiles rail={rail} shown={RAIL_TILES} /> : null}
      <p className="rec-bp-line">
        {rail ? <RailLine rail={rail} /> : null}
        <button type="button" className="rec-text-button" disabled={!rail || !onRevealQueue} onClick={onRevealQueue}>
          Queue{queueCount ? ` (${String(queueCount)})` : ''} &amp; roster <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </p>
    </section>
  );
}

/**
 * Phones, where the rail sits below the list: one line under the top bar with the picks through yours and the
 * takeaway. It jumps to the rail.
 */
export function PickStrip({ rail }: { readonly rail: BeforeYourPickData }): React.ReactElement | null {
  if (rail.mine === null || rail.preview) return null;
  return (
    <a href="#before-your-pick" className="rec-strip" data-pick-strip="" onClick={(event) => {
      event.preventDefault();
      const target = document.getElementById('before-your-pick');
      target?.scrollIntoView({ block: 'start' });
      target?.focus({ preventScroll: true });
    }}>
      <PickTiles rail={rail} shown={STRIP_TILES} />
      <RailLine rail={rail} />
    </a>
  );
}
