import { DECISION_LENS_LABELS, type DecisionLens, type DraftDecisionOutput, type DraftDecisionView, type PositionNeed, type SeasonRange } from '@fantasy-draft/shared/draft';
import type { Player, Position, RosterRequirements } from '@fantasy-draft/shared/league';
import type { DraftProvider } from '@fantasy-draft/shared/sync';
import { ArrowLeftRight, ChevronDown, GitCompareArrows } from 'lucide-react';
import * as React from 'react';
import { FADE_KEYFRAMES, MOTION_MS, useChangeAnimation, usePrefersReducedMotion } from '@/components/motion';
import { PlayerHeadshot } from '@/components/PlayerHeadshot';
import { RangeBar } from '@/components/RangeBar';
import { Button } from '@/components/ui/button';
import { useTurnStatus } from '@/features/draft-room/DraftTurnBanner';
import { useIsPhone } from '@/hooks/useIsPhone';
import { useViewFlag } from '@/lib/use-view-param';
import { SUGGESTION_COUNT } from '@/features/draft-room/SuggestionActionsContext';
import { getRecommendationVerdict } from '@/features/draft-room/suggestion-reasons';
import { getNextPickAvailability, type NextPickAvailability } from '@/lib/next-pick-availability';
import { expertRankText, positionRangeScale, type ExpertRanks, type RangeScale } from '@/lib/season-range';
import { countTeamsNeeding, teamsBefore, type AssistantDraftMode, type PickTile } from './assistant-context';
import { HeroTopRow } from './AssistantLayout';
import { getDisagreeingLens, getHeroReason, getHeroStats, getSkipRow, getSkipRowLabel, shortPlayerName } from './decision-hero';
import { previewCandidate, startsInLineup, visiblePlayerNames } from './roster-needs';
import { ViewedPlayerAction } from './ViewedPlayerAction';
import { getWhyNow, WHY_NOW_CAVEAT } from './why-now';
import './decision-hero.css';

type HeroOutput = Pick<DraftDecisionOutput, 'rankedFit' | 'bestPick' | 'bestPlayer' | 'decisionDivergenceFactor'>;

/** decision-hero.css's call-in: the new call rises 4px as it fades in. Reduced motion keeps only the fade. */
const CALL_IN_KEYFRAMES: Keyframe[] = [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }];

/**
 * The call at the top of the Assistant: whose turn it is and when yours comes, the lens, then the selected lens's
 * top pick with its one decisive reason, the Draft action, and the facts that make it urgent. Everything below
 * (cards, analysis, pool) is the existing page, unchanged.
 */
export function DecisionHero({
  view,
  output,
  lens,
  onLensChange,
  byPosition,
  availabilityById,
  playerById,
  seasonRangeById,
  expertRanksById,
  needs,
  roster,
  draft,
  cardCount = SUGGESTION_COUNT,
  pickTiles,
  previewName,
  comparing = false,
  onCompare,
  onAnalyse,
  queue,
}: {
  /** The selected lens's order. */
  readonly view: DraftDecisionView;
  /** Every lens's top pick, for the switch to a lens that disagrees. */
  readonly output: HeroOutput;
  readonly lens: DecisionLens;
  readonly onLensChange: (lens: DecisionLens) => void;
  /** The selected lens's order within each position. */
  readonly byPosition: Readonly<Record<Position, DraftDecisionView>>;
  readonly availabilityById: ReadonlyMap<string, NextPickAvailability>;
  readonly playerById: ReadonlyMap<string, Player>;
  /** The model's usable season ranges (usePlayerData), drawn on the call's position scale. */
  readonly seasonRangeById: ReadonlyMap<string, SeasonRange>;
  readonly expertRanksById: ReadonlyMap<string, ExpertRanks>;
  /** The team's needs by position: a roster-fit reason must name a slot the pick can fill. */
  readonly needs: readonly PositionNeed[];
  /** My drafted players and the league's lineup: the call's starter gain, and the names its short labels must not echo. */
  readonly roster: { readonly players: readonly Player[]; readonly requirements: RosterRequirements };
  readonly draft: { readonly mode: AssistantDraftMode; readonly provider: DraftProvider | null; readonly nextPickLabel: string | null };
  /** Rows under "Other options", the call included: their names are on screen too. */
  readonly cardCount?: number;
  /** The rail's picks before my next one (keeper slots skipped): the "Why now" sentence counts their distinct teams. */
  readonly pickTiles: readonly PickTile[];
  /** The player Roster needs previews: on screen too, so the call's short name must not echo his. */
  readonly previewName?: string;
  /** Compare top 4 is open: its call card holds the view's one filled Draft, so the call's own goes quiet. */
  readonly comparing?: boolean;
  /** Opens or closes Compare top 4 when every lens agrees; `origin` gets focus back when it closes. */
  readonly onCompare: (origin: HTMLElement) => void;
  /** Opens the call's own analysis; only a phone, where no analysis sits beside it, offers this. */
  readonly onAnalyse?: (playerId: string) => void;
  /** The queue, for a phone's hero while the manager waits for a turn. */
  readonly queue?: { readonly playerIds: ReadonlySet<string>; readonly onToggle: (playerId: string) => void };
}): React.ReactElement {
  const hero = view.preferred;
  const heroId = hero?.playerId;
  const heroPosition = hero?.position;
  const scale = React.useMemo(
    () => heroId && heroPosition ? positionRangeScale({ id: heroId, position: heroPosition }, seasonRangeById, playerById) : null,
    [heroId, heroPosition, playerById, seasonRangeById]
  );
  const sectionRef = React.useRef<HTMLElement>(null);
  const swapRef = React.useRef<HTMLDivElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  // A new pick or lens replays the call's fade on the same element. No remount, so the Draft button keeps focus.
  useChangeAnimation(swapRef, `${lens}:${hero?.playerId ?? ''}`, reducedMotion ? FADE_KEYFRAMES : CALL_IN_KEYFRAMES, MOTION_MS.content);
  /** The switch button now offers another lens (or gives way to Compare), so focus moves to the lens it selected. */
  const switchLens = (next: DecisionLens): void => {
    onLensChange(next);
    sectionRef.current?.querySelector<HTMLButtonElement>(`[role="group"] button[data-lens="${next}"]`)?.focus();
  };
  return (
    <section ref={sectionRef} className="call" aria-label="Decision">
      <HeroTopRow lens={lens} onLensChange={onLensChange} />
      {hero ? (
        // The CSS call-in plays once on mount; later changes replay it in place (useChangeAnimation above).
        <div ref={swapRef} className="call-swap">
          <HeroCall
            view={view}
            output={output}
            lens={lens}
            onLensChange={switchLens}
            byPosition={byPosition}
            availabilityById={availabilityById}
            player={playerById.get(hero.playerId)}
            range={seasonRangeById.get(hero.playerId)}
            experts={expertRanksById.get(hero.playerId)}
            scale={scale}
            need={needs.find((item) => item.position === hero.position)}
            roster={roster}
            draft={draft}
            cardCount={cardCount}
            pickTiles={pickTiles}
            previewName={previewName}
            comparing={comparing}
            onCompare={onCompare}
            onAnalyse={onAnalyse}
            queue={queue}
          />
        </div>
      ) : <h1 className="sr-only">Assistant</h1>}
    </section>
  );
}

function HeroCall({ view, output, lens, onLensChange, byPosition, availabilityById, player, range, experts, scale, need, roster, draft, cardCount, pickTiles, previewName, comparing, onCompare, onAnalyse, queue }: {
  readonly view: DraftDecisionView;
  readonly output: HeroOutput;
  readonly lens: DecisionLens;
  readonly onLensChange: (lens: DecisionLens) => void;
  readonly byPosition: Readonly<Record<Position, DraftDecisionView>>;
  readonly availabilityById: ReadonlyMap<string, NextPickAvailability>;
  readonly player: Player | undefined;
  readonly range: SeasonRange | undefined;
  readonly experts: ExpertRanks | undefined;
  readonly scale: RangeScale | null;
  readonly need: PositionNeed | undefined;
  readonly roster: { readonly players: readonly Player[]; readonly requirements: RosterRequirements };
  readonly draft: { readonly mode: AssistantDraftMode; readonly provider: DraftProvider | null; readonly nextPickLabel: string | null };
  readonly cardCount: number;
  readonly pickTiles: readonly PickTile[];
  readonly previewName: string | undefined;
  readonly comparing: boolean;
  readonly onCompare: (origin: HTMLElement) => void;
  readonly onAnalyse: ((playerId: string) => void) | undefined;
  readonly queue: { readonly playerIds: ReadonlySet<string>; readonly onToggle: (playerId: string) => void } | undefined;
}): React.ReactElement | null {
  const isPhone = useIsPhone();
  const onClock = useTurnStatus()?.kind === 'on-clock';
  const [whyOpen, setWhyOpen] = useViewFlag('why');
  // Roster needs' own test, so the call never claims value the lineup preview shows on the bench.
  const starts = React.useMemo(
    () => player ? startsInLineup(previewCandidate(roster.players, player, roster.requirements)) : undefined,
    [player, roster.players, roster.requirements]
  );
  const hero = view.preferred;
  if (!hero) return null;
  const reason = getHeroReason(hero, lens, output.decisionDivergenceFactor, need, starts);
  const availability = availabilityById.get(hero.playerId) ?? getNextPickAvailability(hero.diagnostics);
  const stats = getHeroStats(hero, availability, starts);
  const positionOrder: Partial<Record<Position, DraftDecisionView['recommendations']>> = {};
  (Object.keys(byPosition) as Position[]).forEach((position) => { positionOrder[position] = byPosition[position].recommendations; });
  const skip = getSkipRow({ hero, ranked: view.recommendations, byPosition: positionOrder, availabilityById });
  const skipAt = availability.kind === 'estimate' ? availability.pickLabel ?? draft.nextPickLabel : draft.nextPickLabel;
  const other = getDisagreeingLens(output, lens);
  const tierSupply = hero.decisionFactors?.tierSupply;
  // Nothing urgent to argue when the verdict beside it says "Can wait"; the tier only when no stat or reason states it.
  const teamCount = teamsBefore(pickTiles).size;
  const whyNow = getRecommendationVerdict(hero)?.kind === 'can-wait' ? null : getWhyNow({
    position: hero.position,
    nextPickLabel: draft.nextPickLabel,
    teams: teamCount > 0 ? { total: teamCount, needing: countTeamsNeeding(pickTiles, hero.position) } : undefined,
    tier: tierSupply && !stats.some((stat) => stat.key === 'tier') && !reason.includes('Tier')
      ? { tier: tierSupply.currentTier, remaining: tierSupply.remainingInTier }
      : undefined,
  });
  // Names on screen beside the call: the cards, Roster needs' candidates and preview, the other lens's pick, the skip
  // row and my roster.
  const onScreen = [
    ...visiblePlayerNames(view.recommendations, cardCount, previewName),
    ...(other ? [other.recommendation.playerName] : []),
    ...(skip?.players.map((item) => item.playerName) ?? []),
    ...roster.players.map((item) => item.name),
  ];
  const short = shortPlayerName(hero.playerName, hero.position, onScreen);

  const statRow = stats.length > 0 ? (
    <div className="call-stats">
      {stats.map((stat) => (
        <div key={stat.key} className="call-stat" title={stat.title} data-urgent={stat.urgent || undefined}>
          <strong>{stat.value}</strong>
          <span>{stat.label}</span>
        </div>
      ))}
    </div>
  ) : null;
  const skipRow = skip && skipAt ? (
    <div className="call-skip">
      <span className="call-skip-label">{getSkipRowLabel(skipAt)}</span>
      <ul>
        {skip.players.map((item) => {
          const percent = Math.round(item.probability * 100);
          return (
            <li key={item.playerId} title={`${String(percent)}% chance ${item.playerName} is still there at ${skipAt}`}>
              <span className="call-skip-name">{item.playerName}</span>
              {/* A full 0-100 track with a tick at 50%, so 77% and 90% read differently. */}
              <span className="call-skip-bar" aria-hidden="true"><i style={{ width: `${String(percent)}%` }} /></span>
              <strong>{percent}%</strong>
            </li>
          );
        })}
      </ul>
    </div>
  ) : null;
  const whyNowLine = whyNow ? <p className="call-now" title={WHY_NOW_CAVEAT}><b>Why now:</b> {whyNow}</p> : null;
  const rangeRow = <SeasonRangeRow range={range} scale={scale} experts={expertRankText(experts)} />;

  return (
    <>
      {/* Key 1 acts on the call (data-suggestion-call); the list below holds 2-4. */}
      <div className="call-main" data-suggestion-call={hero.playerId}>
        <span className="call-headshot" data-position={hero.position}>
          <PlayerHeadshot playerId={hero.playerId} name={hero.playerName} position={hero.position} team={player?.team} className="call-headshot-image helmet" />
        </span>
        <div className="call-copy">
          <h1 className="call-name" title={`Draft ${hero.playerName}`}>{/* While a phone's button says Queue, a headline saying Draft would contradict it. */}
            {isPhone && draft.mode === 'mock' && !onClock ? null : <><span className="call-verb">Draft</span> </>}{hero.playerName}</h1>
          <p className="call-why" title={reason}><span className="position-text" data-position={hero.position}>{hero.position}</span>{player?.team ? <span className="ml-1"> {player.team}</span> : null}<span className="ml-2"> {reason}</span></p>
        </div>
        <div className="call-actions">
          <ViewedPlayerAction player={player} playerName={hero.playerName} mode={draft.mode} provider={draft.provider}
            nextPickLabel={draft.nextPickLabel} draftLabel={`Draft ${short}`} quiet={comparing} keepsFocus
            {...(isPhone && queue ? { queueLabel: `Queue ${short}`, isQueued: queue.playerIds.has(hero.playerId), onQueue: queue.onToggle } : {})} />
          {other && !isPhone ? (
            <Button variant="outline" className="call-secondary" title={`Switch to ${DECISION_LENS_LABELS[other.lens]}`}
              onClick={() => { onLensChange(other.lens); }}>
              <ArrowLeftRight className="size-4" aria-hidden="true" />
              {DECISION_LENS_LABELS[other.lens]}: {shortPlayerName(other.recommendation.playerName, other.recommendation.position, [hero.playerName, ...onScreen])}
            </Button>
          ) : (
            <Button variant="outline" className="call-secondary" aria-expanded={comparing} aria-controls={comparing ? 'cmp' : undefined}
              onClick={(event) => { onCompare(event.currentTarget); }}>
              <GitCompareArrows className="size-4" aria-hidden="true" /> Compare{isPhone ? '' : ` top ${String(Math.min(view.recommendations.length, 4))}`}
            </Button>
          )}
        </div>
      </div>
      {isPhone ? (
        // The answer, then three numbers. The supporting detail is one tap away and stays open from pick to pick.
        <>
          {statRow}
          <details className="call-more" open={whyOpen} onToggle={(event) => { setWhyOpen(event.currentTarget.open); }}>
            <summary>Why {short}? <ChevronDown className="size-4" aria-hidden="true" /></summary>
            {whyNowLine}
            {rangeRow}
            {skipRow}
            {onAnalyse ? <Button variant="outline" className="call-analyse" onClick={() => { onAnalyse(hero.playerId); }}>Full analysis</Button> : null}
          </details>
        </>
      ) : (
        <>
          {whyNowLine}
          {/* Under the call, after its "Why now" line: the season range and the experts' ranks. */}
          {rangeRow}
          {stats.length > 0 || skip ? <div className="call-foot">{statRow}{skipRow}</div> : null}
        </>
      )}
    </>
  );
}

/** One row under the call: the model's season range on the position's scale, and the experts' average and span. */
function SeasonRangeRow({ range, scale, experts }: {
  readonly range: SeasonRange | undefined;
  readonly scale: RangeScale | null;
  readonly experts: ReturnType<typeof expertRankText>;
}): React.ReactElement | null {
  const bar = range && scale ? <RangeBar range={range} scale={scale} /> : null;
  if (!bar && !experts) return null;
  return (
    <div className="call-range">
      {bar ? <><span>Season range</span>{bar}</> : null}
      {experts ? (
        <p><strong>Experts avg {experts.average}</strong>{experts.span ? <>, {experts.span}</> : null}</p>
      ) : null}
    </div>
  );
}
