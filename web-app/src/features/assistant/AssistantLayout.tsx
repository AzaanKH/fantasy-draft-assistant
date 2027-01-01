import { useRankingLens } from '@/features/recommendations/useRankingLens';
import { useIsPhone } from '@/hooks/useIsPhone';
import { useViewParam } from '@/lib/use-view-param';
import { useDraftState } from '@/workspace/WorkspaceProvider';
import { useDraftView } from '@/workspace/useDraftView';
import { createSlotSequence, DECISION_LENSES, DECISION_LENS_LABELS, type DecisionLens } from '@fantasy-draft/shared/draft';
import * as React from 'react';
import { LoadingStatus, SkeletonBlock, SkeletonText } from '@/components/skeletons';
import { DraftTurnBanner } from '@/features/draft-room/DraftTurnBanner';
import { SuggestionListPlaceholder } from '@/features/draft-room/DraftSuggestions';
import { SuggestionShortcutHint } from '@/features/draft-room/SuggestionShortcutHint';
// data-suggestion-keys on each Assistant <main>: SUGGESTION_KEYS_ATTRIBUTE, so 1-4 act only on cards on screen.
import { formatNextTurn, getPickWindow, picksUntilTurn } from './assistant-context';
import type { AssistantLens } from './assistant-navigation';
import { useAssistantDock, type AssistantDock } from './assistant-dock-preference';
import { BeforeYourPickRail } from './AssistantRail';
import { AnalysisPinProbe } from './AnalysisPinProbe';
import './assistant.css';
import './decision-hero.css';

/**
 * The Assistant's layout. AssistantPage loads lazily, so its loading state renders these same pieces
 * from the main chunk, with placeholders where the page shows data.
 */

export type AssistantView = 'suggestions' | 'tiers' | 'needs';

const WIDE_VIEWS = ['suggestions', 'tiers'] as const;
/** On a phone Roster needs is a view of its own; wider windows keep it in the dock under Suggestions. */
const PHONE_VIEWS = ['suggestions', 'tiers', 'needs'] as const;
const VIEW_LABELS: Readonly<Record<AssistantView, string>> = { suggestions: 'Suggestions', tiers: 'Position tiers', needs: 'Roster needs' };

export function useAssistantView(): readonly [AssistantView, (view: AssistantView) => void] {
  return useViewParam<AssistantView>('view', 'suggestions', useIsPhone() ? PHONE_VIEWS : WIDE_VIEWS);
}

/**
 * The analysis tabs. "Can I wait?" is not a tab: the take-now-or-wait answer is always visible above them, so a
 * request for the wait lens opens Why this player?. Roster needs lives in the dock below the list, so a request for
 * the roster lens opens Why this player? here and Roster needs in the dock.
 */
export type AnalysisTab = Extract<AssistantLens, 'why' | 'compare'>;

export const ANALYSIS_TABS: readonly { readonly id: AnalysisTab; readonly label: string }[] = [
  { id: 'why', label: 'Why this player?' },
  { id: 'compare', label: 'Compare' },
];

export function toAnalysisTab(lens: AssistantLens): AnalysisTab {
  return lens === 'compare' ? 'compare' : 'why';
}

export const DOCK_TABS: readonly { readonly id: AssistantDock; readonly label: string }[] = [
  { id: 'roster', label: 'Roster needs' },
  { id: 'queue', label: 'Queue & roster' },
];

const RAIL_SECTIONS = ['Your queue', 'Before your next pick', 'Your roster'] as const;

export function AssistantViewTabs({
  view,
  onChange,
}: {
  readonly view: AssistantView;
  /** Omitted while the page loads, which disables the tabs. */
  readonly onChange?: (view: AssistantView) => void;
}): React.ReactElement {
  const views = useIsPhone() ? PHONE_VIEWS : WIDE_VIEWS;
  return (
    <div
      className="rec-tabs rec-view-tabs"
      role="tablist"
      aria-label="Assistant view"
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const step = event.key === 'ArrowRight' ? 1 : -1;
        const index = event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : ((views as readonly AssistantView[]).indexOf(view) + step + views.length) % views.length;
        const target = views[index];
        if (!onChange || !target) return;
        onChange(target);
        document.getElementById(`rec-view-${target}`)?.focus();
      }}
    >
      {views.map((item) => (
        <button
          key={item}
          id={`rec-view-${item}`}
          type="button"
          role="tab"
          aria-selected={view === item}
          // Only the shown view's panel is rendered, so only the selected tab may point at it.
          aria-controls={view === item ? `rec-view-panel-${item}` : undefined}
          tabIndex={view === item ? 0 : -1}
          disabled={!onChange}
          onClick={() => { onChange?.(item); }}
        >
          {VIEW_LABELS[item]}
        </button>
      ))}
    </div>
  );
}

export function AnalysisTabs({
  tab,
  onChange,
}: {
  readonly tab: AnalysisTab;
  /** Omitted while the page loads, which disables the tabs. */
  readonly onChange?: (tab: AnalysisTab) => void;
}): React.ReactElement {
  const selectedIndex = ANALYSIS_TABS.findIndex((item) => item.id === tab);
  return (
    <div
      className="rec-tabs"
      role="tablist"
      aria-label="Analysis question"
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? ANALYSIS_TABS.length - 1
            : (selectedIndex + (event.key === 'ArrowRight' ? 1 : -1) + ANALYSIS_TABS.length) % ANALYSIS_TABS.length;
        const target = ANALYSIS_TABS[next];
        if (!target || !onChange) return;
        onChange(target.id);
        document.getElementById(`rec-tab-${target.id}`)?.focus();
      }}
    >
      {ANALYSIS_TABS.map((item) => (
        <button
          key={item.id}
          id={`rec-tab-${item.id}`}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          aria-controls="rec-analysis-panel"
          tabIndex={tab === item.id ? 0 : -1}
          disabled={!onChange}
          onClick={() => { onChange?.(item.id); }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The dock below the Suggestions list: Roster needs across its full width, or the queue, upcoming picks and roster.
 * One tab panel, so only the chosen one renders.
 */
export function AssistantDockFrame({
  dock,
  onDockChange,
  children,
}: {
  readonly dock: AssistantDock;
  /** Omitted while the page loads, which disables the switch. */
  readonly onDockChange?: (dock: AssistantDock) => void;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <aside className="rec-rail" aria-label="Roster needs, queue and roster" data-dock={dock}>
      <div
        className="rec-tabs rec-dock-tabs"
        role="tablist"
        aria-label="Dock"
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const target = event.key === 'Home' ? 'roster' : event.key === 'End' ? 'queue' : dock === 'roster' ? 'queue' : 'roster';
          if (!onDockChange) return;
          onDockChange(target);
          document.getElementById(`rec-dock-tab-${target}`)?.focus();
        }}
      >
        {DOCK_TABS.map((item) => (
          <button
            key={item.id}
            id={`rec-dock-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={dock === item.id}
            aria-controls="rec-dock-panel"
            tabIndex={dock === item.id ? 0 : -1}
            disabled={!onDockChange}
            onClick={() => { onDockChange?.(item.id); }}
          >
            {item.label}
          </button>
        ))}
      </div>
      {/* Focusable, so an empty queue still leaves the panel reachable by keyboard. */}
      <div id="rec-dock-panel" role="tabpanel" aria-labelledby={`rec-dock-tab-${dock}`} className="rec-dock-panel" tabIndex={0}>
        {children}
      </div>
    </aside>
  );
}

/** What each lens ranks by, in one sentence: the hover text of its button. */
export const LENS_BASIS: Readonly<Record<DecisionLens, string>> = {
  'ranked-fit': 'The highest-ranked player who still fits your starting lineup.',
  'best-pick': 'The most points over the player you would get later.',
  'best-player': 'The highest-ranked player left, whatever your roster needs.',
};

export function LensToggle({
  lens,
  onChange,
}: {
  readonly lens: DecisionLens;
  readonly onChange?: (lens: DecisionLens) => void;
}): React.ReactElement {
  return (
    <div className="rec-lens" role="group" aria-label="Recommend by">
      {DECISION_LENSES.map((item) => (
        <button key={item} type="button" data-lens={item} title={LENS_BASIS[item]} aria-pressed={lens === item} disabled={!onChange} onClick={() => { onChange?.(item); }}>{DECISION_LENS_LABELS[item]}</button>
      ))}
    </div>
  );
}

/**
 * The decision hero's first row: the turn banner (shown on the clock, a keeper slot or picks done), the current pick
 * and when your next turn comes, and the lens. The loading skeleton renders this same row, so it never moves.
 */
export function HeroTopRow({
  lens,
  onLensChange,
}: {
  readonly lens: DecisionLens;
  /** Omitted while the page loads, which disables the lens. */
  readonly onLensChange?: (lens: DecisionLens) => void;
}): React.ReactElement {
  const config = useDraftState((state) => state.config);
  const currentPick = useDraftView((view) => view.currentPick);
  const keeperPickNumbers = useDraftView((view) => view.keeperPickNumbers);
  const order = createSlotSequence({ type: config.draftType, teams: config.totalTeams, rounds: config.totalRounds });
  const pickWindow = getPickWindow(currentPick, config.totalTeams, config.totalRounds, config.myPickPosition, config.draftType, keeperPickNumbers);
  const currentLabel = currentPick <= config.totalTeams * config.totalRounds ? order.label(currentPick) : null;
  const nextLabel = pickWindow.nextPick === null ? null : order.label(pickWindow.nextPick);
  const nextTurn = formatNextTurn(picksUntilTurn(pickWindow), nextLabel);
  // A phone's header already says whose turn it is.
  if (useIsPhone()) return <div className="call-top"><LensToggle lens={lens} onChange={onLensChange} /></div>;
  return (
    <div className="call-top">
      {/* Waiting, the banner is visually hidden (the line beside it counts the picks) but stays mounted, so its
          announcement still fires when the clock comes round. */}
      <span className="call-turn"><DraftTurnBanner variant="compact" showPick={false} /></span>
      {currentLabel ? (
        <span className="call-context">
          <span>Pick {currentLabel}</span>
          {/* The page's one statement of the next turn. */}
          <span data-next-turn={nextTurn ? '' : undefined}>{nextTurn ?? (pickWindow.onClock ? 'Your final pick' : 'No picks left')}</span>
        </span>
      ) : null}
      <LensToggle lens={lens} onChange={onLensChange} />
    </div>
  );
}

/** The decision hero while the page loads: its real first row, and placeholders for the call. */
function DecisionHeroPlaceholder({ lens }: { readonly lens: DecisionLens }): React.ReactElement {
  return (
    <section className="call" data-loading="" aria-label="Decision">
      <HeroTopRow lens={lens} />
      <div className="call-main" aria-hidden="true">
        <span className="call-headshot" />
        <div className="call-copy">
          <SkeletonBlock className="call-placeholder-name" />
          <p className="call-why"><SkeletonText className="w-72" /></p>
        </div>
        <div className="call-actions">
          <SkeletonBlock className="h-11 w-full" />
          <SkeletonBlock className="h-10 w-full" />
        </div>
      </div>
      <div className="call-range" aria-hidden="true"><SkeletonText className="w-80" /></div>
      <div className="call-foot" aria-hidden="true">
        <div className="call-stats">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="call-stat"><strong><SkeletonText className="w-14" /></strong><span><SkeletonText className="w-20" /></span></div>
          ))}
        </div>
        <div className="call-skip"><span className="call-skip-label"><SkeletonText className="w-48" /></span><ul><li><SkeletonText className="w-80" /></li></ul></div>
      </div>
    </section>
  );
}

/**
 * The suggestions toolbar: "Other options" (the list after the call's #1), the shortcut hint and the player search.
 * The page's h1 is the decision hero's call.
 */
export function LeadHeading({
  search,
  cardsShown = true,
  cardCount,
}: {
  /** Player search, beside the cards it replaces while it has a query. */
  readonly search?: React.ReactNode;
  /** False while search results replace the cards: no "Press 1–4" for cards that are not there. */
  readonly cardsShown?: boolean;
  /** How many cards there are: the hint names only keys that act on one, and hides with none. */
  readonly cardCount?: number;
}): React.ReactElement {
  const shown = cardsShown && cardCount !== 0;
  // A phone has no number keys, and searches on the Players screen.
  if (useIsPhone()) return <h2 className="rec-phone-heading" hidden={!shown}>Other options</h2>;
  return (
    <div className="rec-section-heading rec-lead-heading">
      {/* Kept in the layout while hidden, so the row does not shift when a search starts. */}
      <span className="rec-lead-hint" data-hidden={shown ? undefined : ''} aria-hidden={shown ? undefined : true}>
        <h2>Other options</h2>
        <SuggestionShortcutHint count={cardCount} callFirst />
      </span>
      <div className="rec-lead-tools">
        {search}
      </div>
    </div>
  );
}

/**
 * The Suggestions view: the cards and player list in the center, the one analysis area pinned beside them, and the
 * dock (Roster needs, or the queue, upcoming picks and roster) below the player list. A one-line summary of who picks
 * before you sits above the analysis, so the pinned column is exactly the analysis plus that line and never scrolls
 * (the analysis's tab answer is the only scroller).
 */
export function SuggestionsLayout({
  main,
  analysis,
  summary,
  dock,
}: {
  readonly main: React.ReactNode;
  readonly analysis: React.ReactNode;
  readonly summary: React.ReactNode;
  /** An AssistantDockFrame. */
  readonly dock: React.ReactNode;
}): React.ReactElement {
  // A phone opens the analysis as a sheet, and the dock's panels are screens of their own.
  if (useIsPhone()) return <div id="rec-view-panel-suggestions" role="tabpanel" aria-labelledby="rec-view-suggestions" className="rec-main">{main}</div>;
  return (
    <div id="rec-view-panel-suggestions" role="tabpanel" aria-labelledby="rec-view-suggestions">
      <div className="rec-layout">
        <div className="rec-main">{main}</div>
        <div className="rec-side" role="region" aria-label="Analysis">
          {/* First, so it is on screen at page load as well as once the column is pinned. */}
          {summary}
          {analysis}
          <AnalysisPinProbe />
        </div>
        {dock}
      </div>
    </div>
  );
}

/** Loading state for the lazy Assistant page: the real layout, tabs and headings, with placeholders for player data. */
export function AssistantSkeleton({
  analysisTab,
  dock: shownDock,
}: {
  readonly analysisTab: AssistantLens;
  /** The loaded page's dock, when it is the one reloading, so a refresh never flips the tab. */
  readonly dock?: AssistantDock;
}): React.ReactElement {
  const [lens] = useRankingLens();
  const isPhone = useIsPhone();
  const [view] = useAssistantView();
  const [tab] = useViewParam<AnalysisTab>('analysis', toAnalysisTab(analysisTab), ['why', 'compare']);
  const [storedDock] = useAssistantDock(analysisTab === 'roster');
  const dock = shownDock ?? storedDock;
  return (
    <main className="assistant-workspace rec-workspace" aria-busy="true" data-suggestion-keys="" data-phone={isPhone ? '' : undefined}>
      <LoadingStatus label="Loading the Assistant" />
      {isPhone ? null : <DecisionHeroPlaceholder lens={lens} />}
      <div className="rec-context">
        <AssistantViewTabs view={view} />
      </div>
      {isPhone && view === 'suggestions' ? <DecisionHeroPlaceholder lens={lens} /> : null}
      {view !== 'suggestions' ? (
        <div id={`rec-view-panel-${view}`} className="grid gap-3" aria-hidden="true">
          <SkeletonBlock className="h-10 w-full" />
          {Array.from({ length: 8 }, (_, index) => <SkeletonBlock key={index} className="h-9 w-full" />)}
        </div>
      ) : <SuggestionsLayout
        main={(
          <>
            <LeadHeading search={<SearchPlaceholder />} />
            <SuggestionListPlaceholder variant="assistant" />
          </>
        )}
        analysis={<AssistantAnalysisPlaceholder tab={tab} />}
        summary={<BeforeYourPickRail rail={undefined} queueCount={undefined} />}
        dock={(
          <AssistantDockFrame dock={dock}>
            {dock === 'roster' ? <RosterNeedsPlaceholder /> : (
              <div className="rec-dock-queue">
                {RAIL_SECTIONS.map((title) => (
                  <section key={title} className="rec-rail-section">
                    <div className="rec-section-heading"><h2>{title}</h2></div>
                    <p className="rec-rail-note"><SkeletonText className="w-full" /></p>
                    <p className="rec-rail-note"><SkeletonText className="w-3/4" /></p>
                  </section>
                ))}
              </div>
            )}
          </AssistantDockFrame>
        )}
      />}
    </main>
  );
}

/** Roster needs while the page loads: its heading row, lineup slots and ladders as placeholders. */
function RosterNeedsPlaceholder(): React.ReactElement {
  return (
    <div className="rec-dock-roster-placeholder" aria-hidden="true">
      <SkeletonBlock className="h-8 w-40" />
      <div className="rec-dock-roster-placeholder-grid">
        <div>{Array.from({ length: 4 }, (_, index) => <SkeletonBlock key={index} className="h-[38px] w-full" />)}</div>
        <div>{Array.from({ length: 4 }, (_, index) => <SkeletonText key={index} className="w-full" />)}</div>
      </div>
    </div>
  );
}

function SearchPlaceholder(): React.ReactElement {
  return <span className="rec-search" aria-hidden="true"><SkeletonText className="w-32" /></span>;
}

/** The analysis area while the page loads: the same sections, with placeholders for player data. */
function AssistantAnalysisPlaceholder({ tab }: { readonly tab: AnalysisTab }): React.ReactElement {
  return (
    <section className="rec-analysis" aria-label="Viewed player analysis">
      <header className="rec-analysis-identity">
        <SkeletonBlock className="player-headshot size-11 rounded-md" />
        <div className="rec-analysis-title">
          <div className="rec-analysis-name"><SkeletonText className="w-40" /></div>
          <span className="rec-meta"><SkeletonText className="w-16" /></span>
        </div>
        <div className="rec-viewed-action"><span className="rec-viewed-action-buttons"><SkeletonBlock className="rec-action h-8 w-20" /><SkeletonBlock className="size-8" /></span></div>
        <p className="rec-analysis-sub"><span className="rec-card-label"><SkeletonText className="w-24" /></span></p>
      </header>
      <section className="rec-decision" aria-hidden="true">
        <div className="rec-decision-head"><SkeletonBlock className="h-[18px] w-16" /><p className="rec-decision-reason"><SkeletonText className="w-48" /></p></div>
        <dl className="rec-decision-facts">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className={index > 1 ? 'rec-decision-wide' : undefined}><dt><SkeletonText className="w-20" /></dt><dd><SkeletonText className="w-16" /></dd></div>
          ))}
        </dl>
      </section>
      <AnalysisTabs tab={tab} />
      <div id="rec-analysis-panel" role="tabpanel" aria-labelledby={`rec-tab-${tab}`} className="rec-answer">
        {/* Why this player? has four rows and the calculation toggle; the column's fixed height covers the rest. */}
        <div className="rec-answer-rows">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index}><SkeletonText className="w-28" /><SkeletonText className="w-full" /></div>
          ))}
        </div>
        <div className="rec-details"><SkeletonText className="w-32" /></div>
      </div>
    </section>
  );
}
