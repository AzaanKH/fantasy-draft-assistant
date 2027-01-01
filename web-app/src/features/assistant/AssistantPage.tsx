import { useRankingLens } from '@/features/recommendations/useRankingLens';
import { useViewParam, useViewFlag } from '@/lib/use-view-param';
import { sendWorkspaceCommand } from '@/workspace/workspace-command';
import { useWorkspace, useDraftSessionMode, useDraftState } from '@/workspace/WorkspaceProvider';
import { useDraftView } from '@/workspace/useDraftView';
import { POSITIONS, type Player, type Position } from '@fantasy-draft/shared/league';
import { createSlotSequence, type DecisionLens, type PoolSort } from '@fantasy-draft/shared/draft';
import { Button } from '@/components/ui/button';
import { BottomSheet } from '@/components/ui/sheet';
import { RETURN_ON_CLOSE, returnsOnClose, type AssistantLens } from '@/features/assistant/assistant-navigation';
import { useIsPhone } from '@/hooks/useIsPhone';
import { DraftReadinessBlockedNotice } from '@/features/draft-room/DraftReadinessBlockedNotice';
import { useLiveDraftSync } from '@/features/draft-room/LiveDraftSyncProvider';
import { ProviderIdentityBlockedNotice } from '@/features/draft-room/ProviderIdentityBlockedNotice';
import { DraftSuggestions } from '@/features/draft-room/DraftSuggestions';
import { useSharedSuggestionActions, useShownSuggestionCount } from '@/features/draft-room/SuggestionActionsContext';
import { useDraftDecision } from '@/features/recommendations/DraftDecisionContext';
import { usePlayerDataQuery } from '@/hooks/usePlayerData';
import { useQueueActions } from '@/hooks/useQueueActions';
import { useTeamNeeds } from '@/hooks/useTeamNeeds';
import { ArrowLeft, X } from 'lucide-react';
import * as React from 'react';
import { flushSync } from 'react-dom';
import { AssistantContextBar } from './AssistantContextBar';
import { AssistantDockFrame, AssistantSkeleton, AssistantViewTabs, LeadHeading, SuggestionsLayout, useAssistantView, type AssistantView } from './AssistantLayout';
import { AssistantQueue, AssistantRoster, BeforeYourPickRail, PickStrip, UpcomingPicks, type BeforeYourPickData } from './AssistantRail';
import { AssistantAnalysisPanel } from './AssistantAnalysisPanel';
import { AssistantPool, AssistantSearch, type PositionFilter } from './AssistantPool';
import { collectRecommendations } from './assistant-pool';
import { PositionTiersView } from './PositionTiersView';
import { AssistantDataProvider, type AssistantData } from './AssistantDataContext';
import { DecisionHero } from './DecisionHero';
import { COMPARE_CARD_COUNT, CompareTopCards } from './CompareTopCards';
import { useTierDrawer } from './useTierDrawer';
import { AnalysisPinProbe } from './AnalysisPinProbe';
import { useAssistantSubject } from './useAssistantSubject';
import { useAssistantDock } from './assistant-dock-preference';
import { RosterNeeds } from './RosterNeeds';
import { DraftReview } from './DraftReview';
import { buildDraftReview } from './draft-review';
import {
  getAlertSignals,
  getAssistantDraftMode,
  getJustPicked,
  getPickTiles,
  getPickWindow,
  needTakeaway,
  openStarterSlots,
  picksUntilTurn,
  teamNamesFrom,
} from './assistant-context';
import { useCollapsedPlayerCount } from './useAssistantLayout';

export type { PositionFilter } from './AssistantPool';

function PausedAssistant({ onReturnToDraft, children }: {
  readonly onReturnToDraft: () => void;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <main className="assistant-workspace rec-workspace rec-paused" data-suggestion-keys="">
      <Button variant="ghost" size="sm" className="justify-self-start" onClick={onReturnToDraft}>
        <ArrowLeft className="size-4" /> Return to draft workspace
      </Button>
      {children}
    </main>
  );
}

export function AssistantPage({
  initialLens = 'why',
  initialSelectedPlayerId = null,
  onReturnToDraft,
}: {
  readonly initialLens?: AssistantLens;
  readonly initialSelectedPlayerId?: string | null;
  readonly onReturnToDraft: () => void;
}): React.ReactElement {
  const isPhone = useIsPhone();
  const [view, setViewState] = useAssistantView();
  const [positionFilter, setPositionFilter] = useViewParam<PositionFilter>('filter', 'ALL', ['ALL', ...POSITIONS]);
  const [searchQuery, setSearchQuery] = useViewParam<string>('search', '');
  const deferredSearch = React.useDeferredValue(searchQuery.trim().toLowerCase());
  const [poolSort, setPoolSort] = useViewParam<PoolSort>('sort', 'recommendation', ['recommendation', 'tier']);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const tiersRef = React.useRef<HTMLDivElement>(null);
  // The tier view keeps its cheat sheet mounted and opens the analysis beside it.
  const tierDrawer = useTierDrawer(tiersRef);
  const resetTierDrawer = tierDrawer.reset;
  // Switching views drops the tier analysis, so a stale analysis for an old player never reopens.
  const setView = React.useCallback((next: AssistantView) => {
    setViewState(next);
    resetTierDrawer();
  }, [resetTierDrawer, setViewState]);
  // A request for the roster lens opens Roster needs in the dock; the analysis opens on Why this player?.
  const [dock, setDock] = useAssistantDock(initialLens === 'roster');
  const collapsedPlayerCount = useCollapsedPlayerCount();
  const decision = useDraftDecision();
  const cardCount = useShownSuggestionCount(decision.overall.recommendations.length);
  // "Show more" is the Assistant's own: leaving the page takes the list back to four.
  const resetShown = useSharedSuggestionActions()?.resetShown;
  React.useEffect(() => resetShown, [resetShown]);
  const liveSync = useLiveDraftSync();
  const { players, seasonRangeById, expertRanksById } = usePlayerDataQuery();
  const { needs } = useTeamNeeds();
  const sessionMode = useDraftSessionMode();
  const config = useDraftState((state) => state.config);
  const currentPick = useDraftView((view) => view.currentPick);
  const draftHistory = useDraftState((state) => state.draftHistory);
  const teamRosters = useDraftView((view) => view.teamRosters);
  const draftedPlayerIds = useDraftView((view) => view.draftedPlayerIds);
  const available = useDraftView((view) => view.available);
  const myRoster = useDraftView((view) => view.myRoster);
  const [decisionLens] = useRankingLens();
  const queuedPlayerIds = useDraftView((view) => view.shortlistedPlayerIds);
  const workspace = useWorkspace();
  const { togglePlayerQueued, removePlayerFromQueue } = useQueueActions(players);

  const playerById = React.useMemo(() => new Map(players.map((player) => [player.id, player])), [players]);
  const queuedSet = React.useMemo(() => new Set(queuedPlayerIds), [queuedPlayerIds]);
  const overall = decision.overall;
  const recommendationById = React.useMemo(
    () => collectRecommendations(overall, decision.byPosition, POSITIONS),
    [decision.byPosition, overall]
  );

  const keeperPickNumbers = useDraftView((view) => view.keeperPickNumbers);
  const keepers = useDraftView((view) => view.effectiveKeepers);
  const preloadedKeepers = useDraftState((state) => state.preloadedKeepers);
  // Every pick made (or the provider says the live draft is over): the review replaces the call and the suggestions.
  // A finished live draft stays connected during a mock, so its state only counts in a live session.
  const draftComplete = currentPick > config.totalTeams * config.totalRounds
    || (sessionMode === 'live' && liveSync.synchronizationState === 'complete');
  const review = React.useMemo(() => {
    if (!draftComplete) return null;
    const order = createSlotSequence({ type: config.draftType, teams: config.totalTeams, rounds: config.totalRounds });
    const keeperPicks = keepers.map((keeper) => ({
      pickNumber: order.forTeamRound(keeper.teamIndex, keeper.round).pick, playerId: keeper.playerId, teamIndex: keeper.teamIndex, keeper: true,
    }));
    const keeperIds = new Set(keepers.map((keeper) => keeper.playerId));
    // A keeper the provider drafts in another round than configured is no longer effective, but his team still kept him.
    const keptByTeam = new Set(preloadedKeepers.map((keeper) => `${String(keeper.teamIndex)}:${keeper.playerId}`));
    return buildDraftReview({
      teamRosters: teamRosters.map((roster) => POSITIONS.flatMap((position) => roster[position]).flatMap((id) => playerById.get(id) ?? [])),
      picks: [...keeperPicks, ...draftHistory.filter((pick) => !keeperIds.has(pick.playerId)).map((pick) => ({
        pickNumber: pick.pickNumber, playerId: pick.playerId, teamIndex: pick.teamIndex,
        keeper: pick.source === 'keeper' || keeperPickNumbers.has(pick.pickNumber) || keptByTeam.has(`${String(pick.teamIndex)}:${pick.playerId}`),
      }))],
      undrafted: available,
      playerById,
      myTeamIndex: config.myPickPosition - 1,
      requirements: config.rosterRequirements,
      pickLabel: (pick) => order.label(pick),
      teamNames: teamNamesFrom(draftHistory),
    });
  }, [available, config, draftComplete, draftHistory, keeperPickNumbers, keepers, playerById, preloadedKeepers, teamRosters]);
  const pickWindow = getPickWindow(currentPick, config.totalTeams, config.totalRounds, config.myPickPosition, config.draftType, keeperPickNumbers);
  const finalPick = pickWindow.nextPick === null;
  const order = createSlotSequence({ type: config.draftType, teams: config.totalTeams, rounds: config.totalRounds });
  const nextPickLabel = pickWindow.nextPick === null ? null : order.label(pickWindow.nextPick);
  const mode = getAssistantDraftMode(sessionMode, liveSync.synchronizationState);
  // Every other team's pick before my next one, keeper slots skipped: the rail's tiles and the Why now demand count.
  const tiles = getPickTiles({ window: pickWindow, totalTeams: config.totalTeams, totalRounds: config.totalRounds, draftType: config.draftType, teamRosters, rosterRequirements: config.rosterRequirements, draftHistory });
  const rail = ((): BeforeYourPickData | null => {
    // Draft complete: nothing is left to plan for.
    if (currentPick > config.totalTeams * config.totalRounds) return null;
    const myTeamIndex = config.myPickPosition - 1;
    const names = teamNamesFrom(draftHistory);
    const justPicked = getJustPicked(draftHistory, currentPick).map((pick) => ({
      pickNumber: pick.pickNumber,
      label: order.label(pick.pickNumber),
      teamName: pick.teamIndex === myTeamIndex ? 'You' : names.get(pick.teamIndex) ?? `Team ${String(pick.teamIndex + 1)}`,
      playerName: pick.playerName,
      position: pick.position,
    }));
    return {
      preview: mode === 'preview' || justPicked.length === 0,
      tiles,
      mine: pickWindow.nextPick === null ? null : {
        label: order.label(pickWindow.nextPick),
        picksAway: picksUntilTurn(pickWindow) ?? 0,
        openSlots: openStarterSlots(teamRosters[myTeamIndex], config.rosterRequirements),
      },
      justPicked,
      takeaway: pickWindow.nextPick === null ? null : needTakeaway(tiles),
    };
  })();
  const sync = {
    mode,
    provider: liveSync.connection?.provider ?? null,
    synchronizationState: liveSync.synchronizationState,
    lastConfirmedPickNumber: liveSync.lastConfirmedPickNumber,
    lastSuccessfulSyncAt: liveSync.viewState.lastSuccessfulSyncAt,
    draftType: config.draftType,
    totalTeams: config.totalTeams,
  };

  const rosteredPlayers = React.useMemo(
    () => POSITIONS.map(position => myRoster[position]).flat().map((id) => playerById.get(id)).filter((player): player is Player => player !== undefined),
    [myRoster, playerById]
  );
  const heroRoster = React.useMemo(
    () => ({ players: rosteredPlayers, requirements: config.rosterRequirements }),
    [config.rosterRequirements, rosteredPlayers]
  );
  const rosterNames = React.useMemo(() => {
    const names: Partial<Record<Position, string[]>> = {};
    rosteredPlayers.forEach((player) => { (names[player.position] ??= []).push(player.name); });
    return names;
  }, [rosteredPlayers]);
  const draftedPickLabels = React.useMemo(() => {
    const order = createSlotSequence({ type: config.draftType, teams: config.totalTeams, rounds: config.totalRounds });
    return new Map(draftHistory.map((pick) => [
      pick.playerId,
      `${order.label(pick.pickNumber)}, ${pick.teamIndex === config.myPickPosition - 1 ? 'My Team' : pick.teamName || `Team ${String(pick.teamIndex + 1)}`}`,
    ]));
  }, [config.draftType, config.myPickPosition, config.totalRounds, config.totalTeams, draftHistory]);
  // Every available player's alerts, once per draft change: rows and the analysis read this map, never recompute.
  const alertsById = React.useMemo(() => {
    const recentPicks = [...draftHistory].sort((first, second) => first.pickNumber - second.pickNumber);
    return new Map(available.map((player) => [player.id, getAlertSignals({ player, rosteredPlayers, recentPicks, currentPick })]));
  }, [available, currentPick, draftHistory, rosteredPlayers]);
  const availabilityById = decision.nextPickAvailabilityById;
  const bestPickId = decision.output.bestPick?.playerId;
  const assistantData = React.useMemo((): AssistantData => ({
    players, playerById, seasonRangeById, expertRanksById, available, draftedPlayerIds, draftedPickLabels, overall, byPosition: decision.byPosition, recommendationById,
    availabilityById, alertsById, queuedSet, needs, bestPickId, finalPick, nextPickLabel, mode,
    rosterSize: rosteredPlayers.length, totalRounds: config.totalRounds, totalTeams: config.totalTeams, onQueue: togglePlayerQueued,
  }), [alertsById, available, availabilityById, bestPickId, config.totalRounds, config.totalTeams, decision.byPosition, draftedPickLabels,
    draftedPlayerIds, expertRanksById, finalPick, mode, needs, nextPickLabel, overall, playerById, players, queuedSet, recommendationById, seasonRangeById,
    rosteredPlayers.length, togglePlayerQueued]);

  const subject = useAssistantSubject({
    initialSelectedPlayerId,
    initialLens,
    overall,
    output: decision.output,
    lens: decisionLens,
    recommendationById,
    playerById,
    draftedPlayerIds,
    alertsById,
    queuedSet,
    availabilityById,
    finalPick,
  });
  // On a phone a selection opens the sheet, so it gets its own history entry: Back closes the sheet, not the page.
  // Another player chosen inside the open sheet replaces it.
  const sheetPlayerId = isPhone ? subject.selectedPlayerId : null;
  const closingSheet = React.useRef(false);
  React.useEffect(() => { closingSheet.current = false; }, [sheetPlayerId]);
  const enterSheet = React.useCallback((): void => {
    if (isPhone && sheetPlayerId === null) window.history.pushState(RETURN_ON_CLOSE, '', window.location.href);
  }, [isPhone, sheetPlayerId]);
  const { select: selectSubject, explain: explainSubject } = subject;
  const handleSelectPlayer = React.useCallback<typeof selectSubject>((...args) => { enterSheet(); selectSubject(...args); }, [enterSheet, selectSubject]);
  const explain = React.useCallback<typeof explainSubject>((...args) => { enterSheet(); explainSubject(...args); }, [enterSheet, explainSubject]);
  const selectSuggestion = React.useCallback((playerId: string) => { handleSelectPlayer(playerId, 'card'); }, [handleSelectPlayer]);
  const openTierDrawer = tierDrawer.open;
  const openTierAnalysis = React.useCallback((playerId: string, origin: HTMLElement) => {
    openTierDrawer(origin);
    explain(playerId);
  }, [explain, openTierDrawer]);
  const setSelectedLens = decision.setSelectedLens;
  const resetSubject = subject.reset;
  const changeLens = React.useCallback((lens: DecisionLens) => {
    setSelectedLens(lens);
    resetSubject();
  }, [resetSubject, setSelectedLens]);
  // Compare top 4 opens in place of the option list, and focus returns to the button that opened it when it closes.
  const [comparing, setComparing] = useViewFlag('compareTop');
  const compareOrigin = React.useRef<HTMLElement | null>(null);
  const compareHeading = React.useRef<HTMLHeadingElement>(null);
  const closeCompare = React.useCallback(() => {
    setComparing(false);
    compareOrigin.current?.focus();
  }, [setComparing]);
  const toggleCompare = React.useCallback((origin: HTMLElement) => {
    if (comparing) { closeCompare(); return; }
    compareOrigin.current = origin;
    flushSync(() => {
      setView('suggestions');
      setComparing(true);
    });
    compareHeading.current?.focus({ preventScroll: true });
    compareHeading.current?.scrollIntoView({ block: isPhone ? 'start' : 'nearest' });
  }, [closeCompare, comparing, isPhone, setView, setComparing]);
  /** The summary's "Queue & roster": switch the dock to the queue, then bring it on screen with focus on its heading. */
  const revealQueue = React.useCallback(() => {
    flushSync(() => { setDock('queue'); });
    const heading = document.getElementById('rec-queue-heading');
    heading?.closest<HTMLElement>('.rec-rail')?.scrollIntoView({ block: 'start' });
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [setDock]);
  const focusFirstResult = React.useCallback(() => {
    document.querySelector<HTMLButtonElement>('.rec-pool-list [data-pool-select]')?.focus();
  }, []);

  const closeSheet = React.useCallback(() => {
    // Going back takes a moment; a second tap must not go back twice.
    if (closingSheet.current) return;
    closingSheet.current = true;
    resetTierDrawer();
    if (returnsOnClose(window.history.state)) window.history.back();
    else resetSubject();
  }, [resetSubject, resetTierDrawer]);
  // Drafting the player answers the question the sheet was open for.
  const sheetPlayerIsMine = sheetPlayerId !== null && rosteredPlayers.some((player) => player.id === sheetPlayerId);
  React.useEffect(() => {
    if (!sheetPlayerIsMine) return;
    // Going back restores the old scroll position, but the next call is at the top.
    if (returnsOnClose(window.history.state)) {
      window.addEventListener('popstate', () => { requestAnimationFrame(() => { window.scrollTo({ top: 0 }); }); }, { once: true });
    }
    closeSheet();
  }, [closeSheet, sheetPlayerIsMine]);
  // A new view, or a pick of mine, puts a new answer at the top of the page, so a phone starts there.
  const myPickCount = rosteredPlayers.length;
  const topKey = `${view}:${String(myPickCount)}`;
  const lastTopKey = React.useRef(topKey);
  React.useEffect(() => {
    if (lastTopKey.current === topKey) return;
    lastTopKey.current = topKey;
    if (isPhone) window.scrollTo({ top: 0 });
  }, [isPhone, topKey]);

  if (decision.recommendationsBlockedByProviderIdentity) {
    return (
      <PausedAssistant onReturnToDraft={onReturnToDraft}>
        <ProviderIdentityBlockedNotice unresolvedPicks={decision.unresolvedProviderPicks} totalTeams={config.totalTeams} draftType={config.draftType} />
      </PausedAssistant>
    );
  }

  // The lazy page's own skeleton, so a ranking refresh never swaps the layout for a centered message.
  if (decision.isLoading) return <AssistantSkeleton analysisTab={subject.tab} dock={dock} />;

  if (decision.recommendationsBlocked && decision.readiness) {
    return (
      <PausedAssistant onReturnToDraft={onReturnToDraft}>
        <DraftReadinessBlockedNotice readiness={decision.readiness} />
      </PausedAssistant>
    );
  }

  if (review) {
    return (
      <main className="assistant-workspace rec-workspace" data-suggestion-keys="" data-phone={isPhone ? '' : undefined}>
        <DraftReview review={review} />
      </main>
    );
  }

  const topSuggestion = overall.recommendations[0];
  // Roster needs follows the viewed player; a drafted subject (or none) previews the leader instead, and says so.
  const viewed = subject.subject.viewed;
  const leader = overall.preferred;
  const rosterSubject = viewed.kind === 'recommendation'
    ? { playerId: viewed.recommendation.playerId, playerName: viewed.recommendation.playerName }
    : viewed.kind === 'unavailable' && viewed.reason === 'unranked'
      ? { playerId: viewed.playerId, playerName: viewed.playerName }
      : leader ? { playerId: leader.playerId, playerName: leader.playerName } : null;
  const analysisSection = (
    <AssistantAnalysisPanel
      ref={subject.analysisRef}
      subject={subject.subject}
      lens={decisionLens}
      tab={subject.tab}
      onTabChange={subject.setTab}
      onViewPlayer={handleSelectPlayer}
      onComparisonPlayerChange={subject.setComparisonPlayerId}
      onQueue={togglePlayerQueued}
      // The call holds the page's one filled action whenever there is a pick to call.
      draft={{ mode, provider: liveSync.connection?.provider ?? null, nextPickLabel, quietAction: topSuggestion !== undefined && !isPhone }}
      decision={overall}
      playerById={playerById}
      needs={needs}
    />
  );

  const contextBar = <AssistantContextBar tabs={<AssistantViewTabs view={view} onChange={setView} />} sync={sync} />;
  const rosterNeeds = rosterSubject
    ? <RosterNeeds subject={rosterSubject} decision={overall} playerById={playerById} onViewPlayer={handleSelectPlayer}
        note={viewed.kind === 'unavailable' && viewed.reason === 'drafted' ? `${viewed.playerName} has been drafted. Showing ${rosterSubject.playerName}.` : undefined} />
    : <p role="status" className="rec-answer-footnote">No available player to preview.</p>;

  return (
    <AssistantDataProvider value={assistantData}>
    <main className="assistant-workspace rec-workspace" data-suggestion-keys="" data-phone={isPhone ? '' : undefined}>
      {view === 'suggestions' && rail && !isPhone ? <PickStrip rail={rail} /> : null}
      {isPhone ? contextBar : null}
      {isPhone && view !== 'suggestions' ? null : <DecisionHero
        view={overall}
        output={decision.output}
        lens={decisionLens}
        onLensChange={changeLens}
        byPosition={decision.byPosition}
        availabilityById={availabilityById}
        playerById={playerById}
        seasonRangeById={seasonRangeById}
        expertRanksById={expertRanksById}
        needs={needs}
        roster={heroRoster}
        draft={{ mode, provider: liveSync.connection?.provider ?? null, nextPickLabel }}
        cardCount={cardCount}
        pickTiles={tiles}
        previewName={rosterSubject?.playerName}
        comparing={comparing}
        onCompare={toggleCompare}
        onAnalyse={explain}
        queue={{ playerIds: queuedSet, onToggle: togglePlayerQueued }}
      />}
      {isPhone ? null : contextBar}

      {view === 'needs' ? (
        <div id="rec-view-panel-needs" role="tabpanel" aria-labelledby="rec-view-needs" className="rec-phone-needs">
          <h1 className="sr-only">Roster needs</h1>
          <section className="rec-phone-card">{rosterNeeds}</section>
          {rail ? <div className="rec-phone-card"><UpcomingPicks rail={rail} viewedPosition={subject.viewedPosition} /></div> : null}
        </div>
      ) : view === 'tiers' ? (
        <div ref={tiersRef} id="rec-view-panel-tiers" role="tabpanel" aria-labelledby="rec-view-tiers" className="rec-tiers-layout" data-analysis={(tierDrawer.isOpen && !isPhone) || undefined}>
          <PositionTiersView
            selectedPlayerId={tierDrawer.isOpen ? subject.viewedPlayerId : undefined}
            onSelect={openTierAnalysis}
          />
          {tierDrawer.isOpen && !isPhone ? (
            // A sheet beside the cheat sheet, not an overlay: nothing sits underneath the analysis (and nothing hidden
            // can take focus). Escape closes it and returns focus to the row that opened it.
            <aside className="rec-tiers-analysis" aria-label="Tier player analysis"
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.defaultPrevented) return;
                event.preventDefault();
                tierDrawer.close();
              }}>
              <Button variant="ghost" size="sm" className="rec-tiers-analysis-close" aria-keyshortcuts="Escape" onClick={tierDrawer.close}>
                <X className="size-4" aria-hidden="true" /> Close analysis
              </Button>
              {analysisSection}
              <AnalysisPinProbe />
            </aside>
          ) : null}
        </div>
      ) : (
      <SuggestionsLayout
        main={(<>
          <LeadHeading cardsShown={!deferredSearch && !comparing} cardCount={cardCount}
            search={<AssistantSearch ref={searchRef} value={searchQuery} onChange={setSearchQuery} onArrowDown={focusFirstResult} />} />

          {/* A search replaces the four cards with its matches, directly under the search box; clearing it brings them back. */}
          {comparing ? (
            <CompareTopCards ref={compareHeading} recommendations={overall.recommendations} callId={overall.preferred?.playerId} onClose={closeCompare} />
          ) : deferredSearch ? null : (
            <DraftSuggestions
              variant="assistant"
              selectedPlayerId={subject.viewedPlayerId}
              onSelect={selectSuggestion}
            />
          )}

          {/* A phone browses the full list on the Players screen. */}
          {isPhone ? null : <AssistantPool
            search={{ query: searchQuery, deferredQuery: deferredSearch, ref: searchRef }}
            positionFilter={positionFilter}
            onPositionFilterChange={setPositionFilter}
            onClearFilters={() => { setPositionFilter('ALL'); setSearchQuery(''); searchRef.current?.focus(); }}
            sort={poolSort}
            onSortChange={setPoolSort}
            selection={{ highlightedPlayerIds: subject.highlightedPlayerIds, label: subject.selectionLabel }}
            collapsedCount={collapsedPlayerCount}
            playersAbove={comparing ? COMPARE_CARD_COUNT : undefined}
            onSelect={handleSelectPlayer}
          />}
        </>)}
        analysis={analysisSection}
        summary={rail ? <BeforeYourPickRail rail={rail} queueCount={queuedPlayerIds.length} onRevealQueue={revealQueue} /> : null}
        dock={(
          <AssistantDockFrame dock={dock} onDockChange={setDock}>
            {dock === 'roster' ? rosterNeeds : (
              <div className="rec-dock-queue">
                <AssistantQueue
                  queuedPlayerIds={queuedPlayerIds}
                  playerById={playerById}
                  recommendationById={recommendationById}
                  bestPick={decision.output.bestPick}
                  nextPickLabel={nextPickLabel}
                  mode={mode}
                  provider={liveSync.connection?.provider ?? null}
                  onMove={(...args) => { sendWorkspaceCommand(workspace, 'moveShortlistedPlayer', ...args); }}
                  onRemove={removePlayerFromQueue}
                  onSelect={handleSelectPlayer}
                />
                {rail ? <UpcomingPicks rail={rail} viewedPosition={subject.viewedPosition} /> : null}
                <AssistantRoster
                  needs={needs}
                  rosterNames={rosterNames}
                  rosterSize={rosteredPlayers.length}
                  totalRounds={config.totalRounds}
                />
              </div>
            )}
          </AssistantDockFrame>
        )}
      />
      )}
    </main>
    {isPhone ? (
      <BottomSheet open={sheetPlayerId !== null} title="Player analysis" closeLabel="Close analysis" onClose={closeSheet}>{analysisSection}</BottomSheet>
    ) : null}
    </AssistantDataProvider>
  );
}
