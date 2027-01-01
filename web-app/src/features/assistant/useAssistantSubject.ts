import { useViewParam } from '@/lib/use-view-param';
import * as React from 'react';
import type { Player, Position } from '@fantasy-draft/shared/league';
import { DECISION_LENS_LABELS, orderAnalysedRecommendations, type DecisionLens, type DraftDecisionOutput, type DraftDecisionView, type Recommendation } from '@fantasy-draft/shared/draft';
import { getReducedMotionPreference } from '@/components/motion';
import type { NextPickAvailability } from '@/lib/next-pick-availability';
import { modelDepth } from './assistant-pool';
import { isMissingSelection, resolveViewedPlayer, type AssistantLens, type ViewedPlayer } from './assistant-navigation';
import { toAnalysisTab, type AnalysisTab } from './AssistantLayout';

/**
 * Where another decision lens picks a different leader. Shown only while that leader is the subject. Under Best Pick
 * the other lens is Ranked Fit; under Ranked Fit or Best Player it is Best Pick, the Decision Divergence pair.
 */
export interface LensDivergence {
  readonly label: string;
  readonly playerId: string;
  readonly playerName: string;
  readonly position: Position;
  readonly reason: string | null;
}

/**
 * Everything the analysis panel says about its one subject, gathered in one place so a card, tier row, search result
 * or list row only ever changes which player this describes.
 */
export interface AnalysisSubject {
  readonly viewed: ViewedPlayer;
  /** The requested player is no longer in the catalog, so this shows the leader instead (and says so). */
  readonly missingSelection: boolean;
  /** The catalog player, also for a subject the model does not analyse (so it stays draftable and queueable). */
  readonly player: Player | undefined;
  /** Overall rank for this pick, when the player is in the overall order. */
  readonly rank: number | undefined;
  /** Length of the overall order, for "not in the top N". */
  readonly modelDepth: number;
  readonly isLeader: boolean;
  readonly isTopPick: boolean;
  readonly alerts: readonly string[];
  readonly divergence: LensDivergence | null;
  /** The survival model's figure for a subject without analysis; the analysis's own figure otherwise. */
  readonly availability: NextPickAvailability;
  readonly isQueued: boolean;
  /** Opened from a card's "Full reasoning": a new count for each request (0 for none), so every request re-opens it. */
  readonly expandReasoning: number;
  /** The pair shown in Compare, and every player either slot may be swapped to. */
  readonly comparison: { readonly pair: readonly Recommendation[]; readonly candidates: readonly Recommendation[] };
}

/** The subject plus the controls that change it. */
export interface AssistantSubjectState {
  readonly subject: AnalysisSubject;
  /** The reader's own selection; null while the analysis follows the leader. */
  readonly selectedPlayerId: string | null;
  readonly viewedPlayerId: string | undefined;
  readonly viewedPosition: Position | null;
  readonly tab: AnalysisTab;
  readonly setTab: (tab: AnalysisTab) => void;
  readonly select: (playerId: string, source?: 'card' | 'list') => void;
  /** `expand` opens the full reasoning; `reveal: false` keeps the page where it is (the analysis is already beside the card). */
  readonly explain: (playerId: string, options?: { readonly expand?: boolean; readonly reveal?: boolean }) => void;
  /** Back to the leader, e.g. after a lens change. */
  readonly reset: () => void;
  readonly setComparisonPlayerId: (playerId: string) => void;
  readonly highlightedPlayerIds: ReadonlySet<string>;
  readonly selectionLabel: 'Viewing' | 'Comparing';
  readonly analysisRef: React.RefObject<HTMLElement | null>;
}

/**
 * Brings the analysis back on screen after a selection while it flows in the page (a window too short to pin it): the
 * reader may have scrolled past it to a row lower in the list, and the new player would change out of sight. When the
 * player's name is not wholly on screen below the sticky header, the box scrolls to the top of the window (html's
 * scroll-padding keeps it clear of the header), instantly under reduced motion; when the summary above the name would
 * then push the name's foot past the window's bottom edge (a two-line name at 200% text in a 400px window), the name
 * takes the top instead. Focus stays on the control that selected. Pinned, the analysis is always on screen and nothing
 * moves.
 */
function revealAnalysisInFlow(analysis: HTMLElement): void {
  const box = analysis.closest<HTMLElement>('[data-in-flow]');
  if (!box) return;
  const root = getComputedStyle(document.documentElement);
  const headerBottom = Number.parseFloat(root.getPropertyValue('--draft-header-height')) || 0;
  const nameElement = analysis.querySelector<HTMLElement>('.rec-analysis-name') ?? analysis;
  const name = nameElement.getBoundingClientRect();
  if (name.top >= headerBottom - 1 && name.bottom <= window.innerHeight + 1) return;
  const restingTop = Number.parseFloat(root.scrollPaddingTop) || headerBottom;
  const target = restingTop + name.bottom - box.getBoundingClientRect().top <= window.innerHeight ? box : nameElement;
  target.scrollIntoView({ block: 'start', behavior: getReducedMotionPreference() ? 'instant' : 'smooth' });
}

const UNESTIMATED: NextPickAvailability = { kind: 'unestimated' };
const NO_NEXT_PICK: NextPickAvailability = { kind: 'no-next-pick' };

/**
 * The Assistant's analysis subject: which player is selected, which tab is open, the comparison partner, and the
 * players highlighted in the lists. Compare draws its second player from the same coverage as the first (every
 * player the model analyses), so anyone found by search or a position list can be compared.
 */
export function useAssistantSubject({
  initialSelectedPlayerId,
  initialLens,
  overall,
  output,
  lens,
  recommendationById,
  playerById,
  draftedPlayerIds,
  alertsById,
  queuedSet,
  availabilityById,
  finalPick,
}: {
  readonly initialSelectedPlayerId: string | null;
  readonly initialLens: AssistantLens;
  readonly overall: DraftDecisionView;
  readonly output: Pick<DraftDecisionOutput, 'rankedFit' | 'bestPick' | 'decisionDivergenceExplanation'>;
  readonly lens: DecisionLens;
  readonly recommendationById: ReadonlyMap<string, Recommendation>;
  readonly playerById: ReadonlyMap<string, Player>;
  readonly draftedPlayerIds: ReadonlySet<string>;
  readonly alertsById: ReadonlyMap<string, readonly string[]>;
  readonly queuedSet: ReadonlySet<string>;
  readonly availabilityById: ReadonlyMap<string, NextPickAvailability>;
  readonly finalPick: boolean;
}): AssistantSubjectState {
  // The starting selection applies until a reset; falling back to it afterwards would undo the reset.
  const [startingPlayerId, setStartingPlayerId] = React.useState(initialSelectedPlayerId);
  const [selectedPlayerId, setSelectedPlayerId] = useViewParam<string | null>('player', startingPlayerId);
  const [comparisonPlayerId, setComparisonPlayerId] = useViewParam<string | null>('against', null);
  const [tab, setTab] = useViewParam<AnalysisTab>('analysis', toAnalysisTab(initialLens), ['why', 'compare']);
  const [focusRequest, setFocusRequest] = React.useState({ count: 0, reveal: true });
  const [revealRequest, setRevealRequest] = React.useState(0);
  const [expandRequest, setExpandRequest] = React.useState<{ readonly playerId: string | null; readonly count: number }>({ playerId: null, count: 0 });
  const analysisRef = React.useRef<HTMLElement>(null);

  const choose = React.useCallback((playerId: string): void => {
    setSelectedPlayerId(playerId);
    setComparisonPlayerId(null);
    setExpandRequest((current) => ({ playerId: null, count: current.count }));
  }, [setComparisonPlayerId, setSelectedPlayerId]);
  /** On stacked screens, reveal a card's analysis but keep the reader's place while browsing lists and search. */
  const select = React.useCallback((playerId: string, source: 'card' | 'list' = 'list'): void => {
    choose(playerId);
    if (source === 'card' || window.matchMedia('(min-width: 1100px)').matches) {
      setRevealRequest((current) => current + 1);
    }
  }, [choose]);
  /** Select, open Why this player? and move focus into the analysis (a card's Full reasoning, a tier row). */
  const explain = React.useCallback((playerId: string, { expand = false, reveal = true }: { readonly expand?: boolean; readonly reveal?: boolean } = {}): void => {
    choose(playerId);
    setTab('why');
    if (expand) setExpandRequest((current) => ({ playerId, count: current.count + 1 }));
    setFocusRequest((current) => ({ count: current.count + 1, reveal }));
  }, [choose, setTab]);
  const reset = React.useCallback((): void => {
    setStartingPlayerId(null);
    setSelectedPlayerId(null);
    setComparisonPlayerId(null);
    setExpandRequest((current) => ({ playerId: null, count: current.count }));
  }, [setComparisonPlayerId, setSelectedPlayerId]);
  React.useEffect(() => {
    if (focusRequest.count === 0) return;
    analysisRef.current?.focus({ preventScroll: true });
    if (focusRequest.reveal) analysisRef.current?.scrollIntoView({ block: 'nearest' });
  }, [focusRequest]);
  React.useEffect(() => {
    if (revealRequest === 0 || !analysisRef.current) return;
    revealAnalysisInFlow(analysisRef.current);
  }, [revealRequest]);

  const leader = overall.preferred;
  const viewed = resolveViewedPlayer({ selectedPlayerId, recommendationById, playerById, draftedPlayerIds, leader });
  const recommendation = viewed.kind === 'recommendation' ? viewed.recommendation : undefined;
  const viewedPlayerId = recommendation?.playerId ?? (viewed.kind === 'unavailable' ? viewed.playerId : undefined);

  // Every analysed player, overall order first, then the rest by score: the coverage both Compare slots share.
  const orderedRecommendations = React.useMemo(
    () => orderAnalysedRecommendations(overall.recommendations, recommendationById.values()),
    [overall.recommendations, recommendationById]
  );
  const candidates = React.useMemo(
    () => recommendation ? orderedRecommendations.filter((item) => item.playerId !== recommendation.playerId) : [],
    [orderedRecommendations, recommendation]
  );
  const partner = candidates.find((item) => item.playerId === comparisonPlayerId)
    ?? (recommendation?.playerId === leader?.playerId ? candidates[0] : leader ?? undefined);
  const pair = React.useMemo(
    (): readonly Recommendation[] => recommendation && partner ? [recommendation, partner] : recommendation ? [recommendation] : [],
    [partner, recommendation]
  );

  // Compare highlights its pair only when there is one to show. A subject without analysis (an unranked search
  // result) has no comparison, so it stays the viewed row with its Viewing label instead of losing the highlight.
  const isComparing = tab === 'compare' && pair.length > 1;
  const highlightKey = isComparing ? pair.map((item) => item.playerId).join('\u0000') : viewedPlayerId ?? '';
  const highlightedPlayerIds = React.useMemo(
    (): ReadonlySet<string> => new Set(highlightKey ? highlightKey.split('\u0000') : []),
    [highlightKey]
  );

  const player = viewedPlayerId ? playerById.get(viewedPlayerId) : undefined;
  const otherLens: DecisionLens = lens === 'best-pick' ? 'ranked-fit' : 'best-pick';
  const otherLeader = otherLens === 'ranked-fit' ? output.rankedFit : output.bestPick;
  // The divergence explanation compares Best Pick with Ranked Fit, so it applies only when that is the pair shown.
  const explainsPair = leader?.playerId === (lens === 'best-pick' ? output.bestPick : output.rankedFit)?.playerId;
  const divergence: LensDivergence | null = leader && otherLeader && otherLeader.playerId !== leader.playerId
    ? {
        label: DECISION_LENS_LABELS[otherLens],
        playerId: otherLeader.playerId,
        playerName: otherLeader.playerName,
        position: otherLeader.position,
        reason: explainsPair ? output.decisionDivergenceExplanation : null,
      }
    : null;
  const subject: AnalysisSubject = {
    viewed,
    missingSelection: isMissingSelection({ selectedPlayerId, recommendationById, playerById }),
    player: viewed.kind === 'unavailable' && viewed.reason === 'drafted' ? undefined : player,
    rank: viewedPlayerId ? overall.rankByPlayerId.get(viewedPlayerId) : undefined,
    modelDepth: modelDepth(overall),
    isLeader: viewedPlayerId !== undefined && viewedPlayerId === leader?.playerId,
    isTopPick: recommendation !== undefined && recommendation.playerId === output.bestPick?.playerId,
    alerts: viewedPlayerId ? alertsById.get(viewedPlayerId) ?? [] : [],
    divergence,
    availability: finalPick ? NO_NEXT_PICK : viewedPlayerId ? availabilityById.get(viewedPlayerId) ?? UNESTIMATED : UNESTIMATED,
    isQueued: viewedPlayerId !== undefined && queuedSet.has(viewedPlayerId),
    expandReasoning: expandRequest.playerId !== null && expandRequest.playerId === viewedPlayerId ? expandRequest.count : 0,
    comparison: { pair, candidates },
  };

  return {
    subject,
    selectedPlayerId,
    viewedPlayerId,
    viewedPosition: recommendation?.position ?? (viewed.kind === 'unavailable' ? viewed.position : null),
    tab,
    setTab,
    select,
    explain,
    reset,
    setComparisonPlayerId,
    highlightedPlayerIds,
    selectionLabel: isComparing ? 'Comparing' : 'Viewing',
    analysisRef,
  };
}
