import { CircleQuestionMark, ListChecks } from 'lucide-react';
import { sendWorkspaceCommand } from '@/workspace/workspace-command';
import { useWorkspace, useDraftState, useConnectionState } from '@/workspace/WorkspaceProvider';
import { createDefaultLeagueSettings } from '@fantasy-draft/shared/league';
import { createQuickMockSettings, evaluateWorkspaceDraftReadiness } from '@fantasy-draft/shared/draft';
import { useLeagueSetupStore } from '@/stores/leagueSetupStore';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { DraftHeader } from '@/components/DraftHeader';
import { PhoneTabBar } from '@/components/PhoneTabBar';
import { useIsPhone } from '@/hooks/useIsPhone';
import { RouteErrorBoundary } from '@/components/RouteErrorBoundary';
import {
  DEFAULT_ASSISTANT_NAVIGATION_TARGET,
  RETURN_ON_CLOSE,
  getAssistantNavigationTarget,
  type AssistantNavigationTarget,
} from '@/features/assistant/assistant-navigation';
import { AssistantSkeleton } from '@/features/assistant/AssistantLayout';
import { DraftRoom } from '@/features/draft-room/DraftRoom';
import { LiveDraftSyncProvider } from '@/features/draft-room/LiveDraftSyncProvider';
import { MockDraftAutoAdvance } from '@/features/draft-board/mock-auto-advance';
import { SuggestionHotkeys } from '@/features/draft-room/useSuggestionHotkeys';
import { SuggestionActionsProvider } from '@/features/draft-room/SuggestionActionsContext';
import { ShadowRecommendationObserver } from '@/features/draft-room/ShadowRecommendationObserver';
import { DraftDecisionProvider } from '@/features/recommendations/DraftDecisionContext';
import { useKeeperPreload } from '@/hooks/useKeeperPreload';
import { usePlayerDataQuery } from '@/hooks/usePlayerData';
import { getAppHref, getAppRoute, type AppRoute } from '@/lib/app-route';
import { IS_DEMO, RANKINGS_SOURCE } from '@/lib/demo-mode';
import { DraftConnectionControl } from '@/features/draft-room/DraftConnectionControl';
import { DraftSetupActionsContext, type DraftSetupActions } from '@/features/draft-room/draft-setup-actions';
import { SidePanelSkeleton } from '@/features/sidepanel/SidePanelFrame';

const LeagueSetupDialog = React.lazy(() => import('@/features/league-setup/LeagueSetupDialog').then((module) => ({ default: module.LeagueSetupDialog })));

const DraftGlossary = React.lazy(() =>
  import('@/features/help/DraftGlossary').then((module) => ({
    default: module.DraftGlossary,
  }))
);

const RosterSettings = React.lazy(() =>
  import('@/features/roster-settings/RosterSettings').then((module) => ({
    default: module.RosterSettings,
  }))
);

const AssistantPage = React.lazy(() =>
  import('@/features/assistant/AssistantPage').then((module) => ({
    default: module.AssistantPage,
  }))
);

const SidePanelPage = React.lazy(() =>
  import('@/features/sidepanel/SidePanelPage').then((module) => ({
    default: module.SidePanelPage,
  }))
);


/**
 * The two lazy header controls' exact stand-ins (same button, icon and label as How scores work and League roster),
 * so the header keeps its width when they load and nothing beside it moves (R8-4: one blank button grew 79 → 140px).
 */
function HeaderControlsPlaceholder(): React.ReactElement {
  return (
    <>
      <Button variant="outline" size="sm" disabled aria-label="Loading draft controls"><CircleQuestionMark aria-hidden="true" /><span className="draft-header-label">How scores work</span></Button>
      <Button variant="outline" size="sm" disabled aria-hidden="true" tabIndex={-1}><ListChecks aria-hidden="true" /><span className="draft-header-label">League roster</span></Button>
    </>
  );
}

export function App(): React.ReactElement {
  const [leagueSetupOpen, setLeagueSetupOpen] = React.useState(false);
  // Load on first open, then stay mounted so the dialog can animate closed.
  const [leagueSetupLoaded, setLeagueSetupLoaded] = React.useState(false);
  if (leagueSetupOpen && !leagueSetupLoaded) setLeagueSetupLoaded(true);
  const [connectionDialogOpen, setConnectionDialogOpen] = React.useState(false);
  const [route, setRoute] = React.useState<AppRoute>(() => getAppRoute(window.location.pathname));
  const [assistantNavigationTarget, setAssistantNavigationTarget] =
    React.useState<AssistantNavigationTarget>(() =>
      getAppRoute(window.location.pathname) === 'assistant'
        ? getAssistantNavigationTarget(window.history.state)
        : DEFAULT_ASSISTANT_NAVIGATION_TARGET
    );
  const isPhone = useIsPhone();
  const { players, isLoading, dataInfo } = usePlayerDataQuery();
  const keeperStatus = useKeeperPreload(players, isLoading);
  const localProfile = useLeagueSetupStore((state) => state.profile);
  const quickMockPreferences = useLeagueSetupStore((state) => state.quickMock);
  const connection = useConnectionState((state) => state.connection);
  const sessionMode = useDraftState((state) => state.sessionMode);
  const workspace = useWorkspace();

  const hasPicks = useDraftState((state) => state.draftHistory.some((pick) => pick.source !== 'keeper'));
  const useQuickMockSettings = connection ? connection.settingsProfile === 'quick-mock' : localProfile === 'quick-mock';
  React.useEffect(() => {
    // A local quick mock keeps taking its rules from League setup until its first pick, so a restarted mock can change them.
    if (connection || hasPicks || sessionMode === 'live' || (sessionMode === 'mock' && localProfile !== 'quick-mock')) return;
    sendWorkspaceCommand(workspace, 'applyLeagueSettings', localProfile === 'quick-mock' ? createQuickMockSettings(quickMockPreferences) : createDefaultLeagueSettings());
    sendWorkspaceCommand(workspace, 'setConfig', localProfile === 'quick-mock' ? { totalTeams: quickMockPreferences.totalTeams, totalRounds: quickMockPreferences.totalRounds } : { totalTeams: 10, totalRounds: 14 });
  }, [connection, sessionMode, hasPicks, localProfile, quickMockPreferences, workspace]);
  const leagueSettings = useDraftState((state) => state.leagueSettings);
  const usePrimaryLeagueSettings = connection ? connection.provider === 'sleeper' && connection.usePrimaryLeagueSettings === true : localProfile === 'primary-league';
  const totalRounds = useDraftState((state) => state.config.totalRounds);
  const [readinessNow, setReadinessNow] = React.useState(() => Date.now());
  const readiness = React.useMemo(() => evaluateWorkspaceDraftReadiness({
    sources: dataInfo.readinessSources,
    warnings: dataInfo.readinessWarnings,
    leagueSettings,
    totalRounds,
    keeperStatus,
    usePrimaryLeagueSettings,
    useQuickMockSettings,
    rankingsSource: RANKINGS_SOURCE,
  }, readinessNow), [
    dataInfo.readinessSources,
    dataInfo.readinessWarnings,
    keeperStatus,
    leagueSettings,
    readinessNow,
    totalRounds,
    usePrimaryLeagueSettings,
    useQuickMockSettings,
  ]);

  React.useEffect(() => {
    const interval = window.setInterval(() => { setReadinessNow(Date.now()); }, 60_000);
    return () => { window.clearInterval(interval); };
  }, []);

  React.useEffect(() => {
    if (window.location.pathname === '/') {
      window.history.replaceState(
        null,
        '',
        getAppHref('draft', window.location.search, window.location.hash)
      );
    }
    const handlePopState = (event: PopStateEvent): void => {
      React.startTransition(() => {
        const nextRoute = getAppRoute(window.location.pathname);
        setRoute(nextRoute);
        setAssistantNavigationTarget(
          nextRoute === 'assistant'
            ? getAssistantNavigationTarget(event.state)
            : DEFAULT_ASSISTANT_NAVIGATION_TARGET
        );
      });
    };
    window.addEventListener('popstate', handlePopState);
    return () => { window.removeEventListener('popstate', handlePopState); };
  }, []);

  const navigate = React.useCallback((
    nextRoute: AppRoute,
    nextAssistantTarget: AssistantNavigationTarget = DEFAULT_ASSISTANT_NAVIGATION_TARGET
  ): void => {
    if (getAppRoute(window.location.pathname) !== nextRoute) {
      const params = new URLSearchParams(window.location.search);
      if (nextRoute === 'assistant' && nextAssistantTarget !== DEFAULT_ASSISTANT_NAVIGATION_TARGET) {
        // A link from the board must reveal the requested player even after a previous tier search.
        for (const key of ['view', 'details', 'compareTop', 'player', 'against']) params.delete(key);
        if (nextAssistantTarget.selectedPlayerId) params.set('player', nextAssistantTarget.selectedPlayerId);
        params.set('analysis', nextAssistantTarget.lens === 'compare' ? 'compare' : 'why');
        if (nextAssistantTarget.lens === 'roster') params.set('dock', 'roster');
      }
      // A phone opens a player's analysis as a sheet over the Assistant; closing it returns to the list it came from.
      window.history.pushState(nextAssistantTarget.selectedPlayerId ? RETURN_ON_CLOSE : null, '', getAppHref(nextRoute, params.toString(), window.location.hash));
    }
    React.startTransition(() => {
      setRoute(nextRoute);
      setAssistantNavigationTarget(
        DEFAULT_ASSISTANT_NAVIGATION_TARGET
      );
    });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);
  const setupActions = React.useMemo<DraftSetupActions>(() => ({
    openLeagueSetup: () => { setLeagueSetupOpen(true); },
    ...(IS_DEMO ? {} : { openDraftConnection: () => { setConnectionDialogOpen(true); } }),
    // The mock start dialog lives on the draft board and opens from the store flag that holds CPU picks.
    openMockStart: () => {
      setConnectionDialogOpen(false);
      setLeagueSetupOpen(false);
      navigate('draft');
      sendWorkspaceCommand(workspace, 'setMockSettingsOpen', true);
    },
  }), [navigate, workspace]);

  if (route === 'sidepanel') {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <DraftDecisionProvider readiness={readiness}>
          <RouteErrorBoundary>
            <React.Suspense fallback={<SidePanelSkeleton />}>
              <SidePanelPage onOpenWorkspace={() => { navigate('draft'); }} />
            </React.Suspense>
          </RouteErrorBoundary>
        </DraftDecisionProvider>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <LiveDraftSyncProvider>
        <DraftDecisionProvider readiness={readiness}>
          <DraftSetupActionsContext.Provider value={setupActions}>
            {/* Catches the lazy header controls and setup dialog; the sync provider above stays mounted. */}
            <RouteErrorBoundary>
              <DraftHeader
                route={route}
                onNavigate={navigate}
                connectionControl={IS_DEMO ? undefined : <DraftConnectionControl readiness={readiness} open={connectionDialogOpen} onOpenChange={setConnectionDialogOpen} />}
                keeperStatus={keeperStatus}
                onManageLeagueSettings={() => { setLeagueSetupOpen(true); }}
                secondaryControls={(
                  <React.Suspense fallback={<HeaderControlsPlaceholder />}>
                    <DraftGlossary />
                    <RosterSettings />
                  </React.Suspense>
                )}
              />
              {leagueSetupLoaded ? <React.Suspense fallback={null}>
                <LeagueSetupDialog open={leagueSetupOpen} onOpenChange={setLeagueSetupOpen} onConnectPrimary={() => { setConnectionDialogOpen(true); }} />
              </React.Suspense> : null}
              <ShadowRecommendationObserver />
              <MockDraftAutoAdvance />
              {/* One set of suggestion actions for the lists and the 1-4 keys across /draft and /assistant. */}
              <SuggestionActionsProvider>
              <SuggestionHotkeys />
              <RouteErrorBoundary key={route} onReturnToBoard={route === 'draft' ? undefined : () => { navigate('draft'); }}>
                {/* DraftRoom ships in this chunk and is its own loading state, so only the lazy Assistant needs a fallback. */}
                <React.Suspense fallback={route === 'assistant'
                  ? <AssistantSkeleton analysisTab={assistantNavigationTarget.lens} />
                  : null}>
                  {route === 'assistant' ? (
                    <AssistantPage
                      key={`${assistantNavigationTarget.lens}:${assistantNavigationTarget.selectedPlayerId ?? 'none'}`}
                      initialLens={assistantNavigationTarget.lens}
                      initialSelectedPlayerId={assistantNavigationTarget.selectedPlayerId}
                      onReturnToDraft={() => { navigate('draft'); }}
                    />
                  ) : (
                    <DraftRoom
                      keeperStatus={keeperStatus}
                      onOpenAssistant={(target) => { navigate('assistant', target); }}
                    />
                  )}
                </React.Suspense>
              </RouteErrorBoundary>
              </SuggestionActionsProvider>
              {isPhone ? <PhoneTabBar route={route} onNavigate={navigate} /> : null}
            </RouteErrorBoundary>
          </DraftSetupActionsContext.Provider>
        </DraftDecisionProvider>
      </LiveDraftSyncProvider>
    </div>
  );
}
