import * as React from 'react';
import { Ellipsis, Pause, Play } from 'lucide-react';
import { DraftMark } from './DraftIcon';
import { Button } from '@/components/ui/button';
import { ThemeMenu } from '@/features/theme/ThemeMenu';
import type { AppRoute } from '@/lib/app-route';
import { cn } from '@/lib/utils';
import type { KeeperPreloadStatus } from '@/hooks/useKeeperPreload';
import { DraftTurnBanner, useTurnStatus } from '@/features/draft-room/DraftTurnBanner';
import { useIsPhone } from '@/hooks/useIsPhone';
import { sendWorkspaceCommand } from '@/workspace/workspace-command';
import { useDraftState, useWorkspace } from '@/workspace/WorkspaceProvider';
import { usePhoneDraftTab } from './PhoneTabBar';
import { PHONE_ACTIONS_ID } from './phone-actions';
import { DraftSessionStatus } from './DraftSessionStatus';

export function DraftHeader({
  route,
  onNavigate,
  secondaryControls,
  connectionControl,
  keeperStatus,
  onManageLeagueSettings,
}: {
  readonly keeperStatus?: KeeperPreloadStatus;
  readonly onManageLeagueSettings?: () => void;
  readonly route: AppRoute;
  readonly onNavigate: (route: AppRoute) => void;
  readonly secondaryControls?: React.ReactNode;
  readonly connectionControl?: React.ReactNode;
}): React.ReactElement {
  const headerRef = React.useRef<HTMLElement>(null);
  const isPhone = useIsPhone();
  React.useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const updateHeight = (): void => {
      document.documentElement.style.setProperty('--draft-header-height', `${String(header.getBoundingClientRect().height)}px`);
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(header);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--draft-header-height');
    };
  }, [isPhone]);
  if (isPhone) {
    return (
      <header ref={headerRef} className="draft-app-header phone-header sticky top-0 z-40 border-b border-border/70">
        <PhoneHeader route={route} onNavigate={onNavigate} live={connectionControl !== undefined}>
          <DraftSessionStatus keeperStatus={keeperStatus} onManageLeagueSettings={onManageLeagueSettings} />
          {connectionControl}
          {secondaryControls}
          <ThemeMenu />
        </PhoneHeader>
      </header>
    );
  }
  return (
    <header ref={headerRef} className="draft-app-header sticky top-0 z-40 border-b border-border/70 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
      <div className="draft-header-main w-full items-center gap-2 px-2 sm:gap-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-1 sm:gap-3">
          <div className="draft-brand flex items-center gap-2 text-base font-bold">
            <DraftMark />
            <span className="draft-header-brand hidden sm:inline">Fantasy Draft</span>
          </div>
          <nav className="flex h-16 items-stretch" aria-label="Primary navigation">
            <button
              type="button"
              aria-current={route === 'draft' ? 'page' : undefined}
              onClick={() => { onNavigate('draft'); }}
              className={cn(
                'relative flex items-center gap-2 px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4',
                route === 'draft'
                  ? 'text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-[var(--color-primary)]'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Draft workspace
            </button>
            <button
              type="button"
              aria-current={route === 'assistant' ? 'page' : undefined}
              onClick={() => { onNavigate('assistant'); }}
              className={cn(
                'relative flex items-center gap-2 px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4',
                route === 'assistant'
                  ? 'text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-[var(--color-primary)]'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Assistant
            </button>
          </nav>
        </div>
        <div className="draft-header-context" data-route={route}>
          <DraftSessionStatus keeperStatus={keeperStatus} onManageLeagueSettings={onManageLeagueSettings} />
          {route === 'draft' ? <DraftTurnBanner /> : null}
          {secondaryControls ? <div className="draft-header-mobile-controls">{secondaryControls}</div> : null}
        </div>
        <div className="draft-header-controls flex min-w-0 items-center gap-1 sm:gap-2">
          {connectionControl}
          {secondaryControls ? (
            <div className="draft-header-desktop-controls items-center gap-2">
              {secondaryControls}
            </div>
          ) : null}
          <ThemeMenu />
        </div>
      </div>
    </header>
  );
}

/**
 * One row on a phone: whose turn it is and the mock's controls (the draft room portals them in). Everything used once
 * a draft sits behind More, which stays mounted so a dialog opened from it keeps its opener. With a live connection to
 * manage, the second row stays open outside a mock: setup and sync are the task then.
 */
function PhoneHeader({ route, onNavigate, live, children }: {
  readonly route: AppRoute;
  readonly onNavigate: (route: AppRoute) => void;
  readonly live: boolean;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const moreRef = React.useRef<HTMLElement>(null);
  const turn = useTurnStatus();
  const workspace = useWorkspace();
  const isMock = useDraftState((state) => state.sessionMode) === 'mock';
  const paused = useDraftState((state) => state.mockAutoAdvance.paused) && isMock;
  const complete = turn?.kind === 'complete';
  const pinned = !isMock && live;
  const [draftTab] = usePhoneDraftTab();
  // Another screen is another task: the panel never follows along.
  React.useEffect(() => { setOpen(false); }, [draftTab, route]);
  return (
    <div data-complete={complete || undefined} onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !open) return;
      setOpen(false);
      moreRef.current?.focus();
    }}>
      <div className="phone-header-row">
        {turn ? <DraftTurnBanner paused={paused} /> : <span className="phone-brand"><DraftMark /> Fantasy Draft</span>}
        {complete && route === 'draft' ? <Button className="h-11" onClick={() => { onNavigate('assistant'); }}>See review</Button> : null}
        {/* The draft room brings all its controls; elsewhere the running mock still needs its pause. */}
        {isMock && !complete && route === 'assistant' ? (
          <Button variant="outline" size="icon" className="size-11" aria-label={paused ? 'Resume' : 'Pause'}
            onClick={() => { sendWorkspaceCommand(workspace, 'setMockAutoAdvancePaused', !paused); }}>
            {paused ? <Play className="size-[18px]" aria-hidden="true" /> : <Pause className="size-[18px]" aria-hidden="true" />}
          </Button>
        ) : null}
        <div id={PHONE_ACTIONS_ID} className="phone-header-actions" />
        {pinned ? null : (
          <Button ref={moreRef} variant="ghost" size="icon" className="size-11" aria-label="More" aria-expanded={open} aria-controls="phone-header-more" onClick={() => { setOpen(!open); }}>
            <Ellipsis className="size-5" aria-hidden="true" />
          </Button>
        )}
      </div>
      {/* The first tap outside only closes the panel; it never lands on what is underneath. */}
      {open && !pinned ? <div className="phone-header-scrim" aria-hidden="true" onClick={() => { setOpen(false); }} /> : null}
      <div id="phone-header-more" className="phone-header-more" data-pinned={pinned || undefined} hidden={!open && !pinned}>{children}</div>
    </div>
  );
}
