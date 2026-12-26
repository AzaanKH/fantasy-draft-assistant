import { useViewParam } from '@/lib/use-view-param';
import { POSITIONS, type Position } from '@fantasy-draft/shared/league';
import * as React from 'react';
import { Scale } from 'lucide-react';
import { DraftIcon, DraftMark } from '@/components/DraftIcon';
import { LoadingStatus, SkeletonBlock, SkeletonText } from '@/components/skeletons';
import { ThemeMenu } from '@/features/theme/ThemeMenu';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

/**
 * The side panel's frame. SidePanelPage loads lazily, so its loading state renders these same pieces
 * from the main chunk, with placeholders where the page shows data.
 */

export type SidePanelView = 'draft' | 'compare' | 'assistant' | 'roster';
export type PositionFilter = 'ALL' | Position;

const POSITION_FILTERS: readonly PositionFilter[] = ['ALL', ...POSITIONS];

export const panelTitle: Record<SidePanelView, string> = {
  draft: 'Fantasy Draft', compare: 'Compare players', assistant: 'Assistant', roster: 'My roster',
};

export function usePanelFilters(): {
  view: SidePanelView;
  setView: (view: SidePanelView) => void;
  positionFilter: PositionFilter;
  setPositionFilter: (position: PositionFilter) => void;
} {
  const [view, setView] = useViewParam<SidePanelView>('panel', 'draft', ['draft', 'compare', 'assistant', 'roster']);
  const [positionFilter, setPositionFilter] = useViewParam<PositionFilter>('panelPosition', 'ALL', POSITION_FILTERS);
  return { view, setView, positionFilter, setPositionFilter };
}

/** Card geometry shared by loaded and loading panels. */
export const PANEL_CARD = 'rounded-xl bg-card p-3';
export const HERO_CARD = 'rounded-xl bg-card p-4';
export const PANEL_LABEL = 'px-1 text-sm font-semibold';
/** Provider and current pick share the first row; turn status gets its own full-width row so it never clips. */
export const STATUS_CARD = 'grid grid-cols-[minmax(0,1fr)_auto] items-center overflow-hidden rounded-xl bg-card text-2xs';
export const STATUS_TURN_ROW = 'col-span-2 flex min-w-0 p-1.5';

export function SidePanelFrame({
  header,
  children,
  navigation,
}: {
  readonly header: React.ReactNode;
  readonly children: React.ReactNode;
  readonly navigation: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="mx-auto min-h-dvh max-w-[520px] bg-background pb-24 text-foreground">
      {header}
      <main className="space-y-3 p-3">{children}</main>
      {navigation}
    </div>
  );
}

export function SidePanelHeader({
  leading,
  title,
  subtitle,
}: {
  /** Replaces the brand mark, for example with a back button. */
  readonly leading?: React.ReactNode;
  readonly title: string;
  readonly subtitle?: React.ReactNode;
}): React.ReactElement {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border/70 bg-background/95 px-4 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2.5">
        {leading ?? <DraftMark />}
        <div className="min-w-0">
          <h1 className="truncate text-base font-bold">{title}</h1>
          {subtitle}
        </div>
      </div>
      <ThemeMenu compact />
    </header>
  );
}

export function PositionFilters({
  value,
  onChange,
}: {
  readonly value: PositionFilter;
  /** Omitted while the panel loads, which disables the filters. */
  readonly onChange?: (position: PositionFilter) => void;
}): React.ReactElement {
  return (
    <div
      className="grid grid-cols-7 overflow-hidden rounded-xl bg-card"
      role="group"
      aria-label="Filter recommendations by position"
    >
      {POSITION_FILTERS.map((position) => (
        <button
          key={position}
          type="button"
          aria-pressed={position === value}
          disabled={!onChange}
          onClick={() => { onChange?.(position); }}
          className={cn(
            'h-10 text-xs font-semibold transition-colors focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            position === value
              ? 'bg-primary/10 text-primary'
              : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
          )}
        >
          {position === 'ALL' ? 'All' : position}
        </button>
      ))}
    </div>
  );
}

export function SidePanelNavigation({
  view,
  onChange,
}: {
  readonly view: SidePanelView;
  /** Omitted while the panel loads, which disables navigation. */
  readonly onChange?: (view: SidePanelView) => void;
}): React.ReactElement {
  const items: readonly { readonly id: SidePanelView; readonly label: string }[] = [
    { id: 'draft', label: 'Draft' },
    { id: 'compare', label: 'Compare' },
    { id: 'assistant', label: 'Assistant' },
    { id: 'roster', label: 'Roster' },
  ];

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 mx-auto grid h-(--container-sidepanel-nav) max-w-[520px] grid-cols-4 border-t border-border/80 bg-background/95 px-2 backdrop-blur" aria-label="Side panel navigation">
      {items.map((item) => {
        const active = item.id === view;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            disabled={!onChange}
            onClick={() => { onChange?.(item.id); }}
            className={cn(
              'flex flex-col items-center justify-center gap-1 text-2xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {item.id === 'compare' ? <Scale className="size-5" aria-hidden="true" /> : <DraftIcon name={item.id} className="size-5" />}
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/**
 * "Open draft workspace" as the status card's own footer row: a secondary action inside the card, so it never
 * floats above the header. The loading and loaded cards share it, so it is reachable before data arrives.
 */
export function StatusCardAction({ onOpenWorkspace }: { readonly onOpenWorkspace?: (() => void) | undefined }): React.ReactElement | null {
  if (!onOpenWorkspace) return null;
  return (
    <div className={cn(STATUS_TURN_ROW, 'justify-end')}>
      <Button size="sm" variant="ghost" onClick={onOpenWorkspace}>Open draft workspace</Button>
    </div>
  );
}

/** Loading state for the selected side panel view: the real frame, header, filters and navigation, with placeholders for data. */
export function SidePanelSkeleton({ onOpenWorkspace }: { readonly onOpenWorkspace?: (() => void) | undefined } = {}): React.ReactElement {
  const { view, positionFilter } = usePanelFilters();
  const comparing = view === 'compare' || view === 'draft';
  return (
    <SidePanelFrame
      header={<SidePanelHeader title={panelTitle[view]} />}
      navigation={<SidePanelNavigation view={view} />}
    >
      <LoadingStatus label="Loading draft recommendations" />
      <div className={STATUS_CARD}>
        <div className="flex h-14 min-w-0 flex-col justify-center gap-0.5 px-3" aria-hidden="true">
          <span><SkeletonText className="w-20" /></span>
          <span className="text-2xs"><SkeletonText className="w-16" /></span>
        </div>
        <div className="flex h-14 items-center justify-center px-4" aria-hidden="true"><SkeletonText className="w-8" /></div>
        <StatusCardAction onOpenWorkspace={onOpenWorkspace} />
      </div>
      {comparing ? <PositionFilters value={positionFilter} /> : null}
      <section className={HERO_CARD} aria-hidden="true">
        <div className="flex items-center gap-2.5">
          <SkeletonBlock className="size-11 rounded-lg" />
          <div className="min-w-0 flex-1">
            <div className="text-base leading-6"><SkeletonText className="w-40" /></div>
            <div className="text-xs"><SkeletonText className="w-36" /></div>
          </div>
        </div>
        <div className="mt-2 text-xs"><SkeletonText className="w-56" /></div>
        <p className="mt-2 text-xs leading-5"><SkeletonText className="w-full" /></p>
        <SkeletonBlock className="mt-2.5 h-8 w-full" />
      </section>
      {comparing ? <section className={PANEL_CARD} aria-hidden="true">
        <div className={PANEL_LABEL}>Select two players</div>
        <div className="mt-1.5 space-y-1.5 pt-[26px]">
          {Array.from({ length: 3 }, (_, index) => <SkeletonBlock key={index} className="h-[54px] rounded-lg" />)}
        </div>
        {view === 'draft' ? <SkeletonBlock className="mt-3 h-9" /> : null}
      </section> : null}
    </SidePanelFrame>
  );
}
