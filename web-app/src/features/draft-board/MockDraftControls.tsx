import { asProbability } from '@fantasy-draft/shared/units';
import { sendWorkspaceCommand } from '@/workspace/workspace-command';
import { useWorkspace, useDraftState, useConnectionState } from '@/workspace/WorkspaceProvider';
import { useDraftView } from '@/workspace/useDraftView';
import { type Player } from '@fantasy-draft/shared/league';
import { createSlotSequence } from '@fantasy-draft/shared/draft';
import { type DraftType } from '@fantasy-draft/shared/sync';
import * as React from 'react';
import { useLeagueTimingEvidence } from '@/hooks/useLeagueTimingEvidence';
import { useIsPhone } from '@/hooks/useIsPhone';
import { Pause, Play, RotateCcw, Settings2, SkipForward } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useLeagueSetupStore } from '@/stores/leagueSetupStore';
import { type DraftSessionMode, type MockCpuPickPace } from '@/stores/draftStore';
import { estimateMockSurvivalProbabilities, getKeeperAtPick, type MockDraftEngineConfig, type RushAttemptPoints } from '@fantasy-draft/shared/draft';
import { RUSH_ATTEMPT_OPTIONS } from '@/lib/scoring-label';
import { useSimulateNextCpuPick } from './mock-auto-advance';

/** Main-thread time one survival-estimate chunk may take before yielding (about half a 60 Hz frame). */
const SURVIVAL_CHUNK_BUDGET_MS = 8;
/** Iterations per estimate call inside a chunk; small enough that one batch rarely overruns the budget. */
const SURVIVAL_BATCH_ITERATIONS = 5;

const CPU_PICK_PACE_OPTIONS: readonly { value: MockCpuPickPace; label: string }[] = [
  { value: 'watch', label: 'Watch' },
  { value: 'fast', label: 'Fast' },
  { value: 'instant', label: 'Instant' },
];

/** Touch screens get 44px controls; desktop keeps the compact sizes. */
const TOUCH = 'pointer-coarse:h-11';

function numericValue(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The rules as typed. Numbers stay raw strings while editing, so "10" never passes through a clamped "1". */
export interface MockRulesDraft {
  readonly teams: string;
  readonly rounds: string;
  readonly slot: string;
  readonly reception: 0 | 0.5 | 1;
  readonly rushAttempt: RushAttemptPoints;
}

/** Clamps typed rules once, when they are committed: slot against the final team count, never an intermediate one. */
export function resolveMockRules(draft: MockRulesDraft, current: { readonly totalTeams: number; readonly totalRounds: number; readonly myPickPosition: number }, limits: {
  readonly minTeams: number;
  readonly maxTeams: number;
  readonly editableRounds: boolean;
}): { readonly totalTeams: number; readonly totalRounds: number; readonly myPickPosition: number } {
  const totalTeams = clamp(numericValue(draft.teams, current.totalTeams), limits.minTeams, limits.maxTeams);
  return {
    totalTeams,
    totalRounds: limits.editableRounds ? clamp(numericValue(draft.rounds, current.totalRounds), 10, 30) : current.totalRounds,
    myPickPosition: clamp(numericValue(draft.slot, current.myPickPosition), 1, totalTeams),
  };
}

function clearSummary(picks: number, queued: number): string {
  const parts = [
    picks > 0 ? `${String(picks)} ${picks === 1 ? 'pick' : 'picks'}` : null,
    queued > 0 ? 'your queue' : null,
  ].filter((part) => part !== null);
  return `Clears ${parts.join(' and ')}.`;
}

export function clampBranchPick(currentPick: number, requested: string): number {
  return Math.min(currentPick, numericValue(requested, currentPick));
}

function getNextUserPick(
  currentPick: number,
  myPickPosition: number,
  totalTeams: number,
  totalRounds: number,
  draftType: DraftType,
  keeperPickNumbers: ReadonlySet<number>
): number | null {
  return createSlotSequence({ type: draftType, teams: totalTeams, rounds: totalRounds })
    .nextForTeam(myPickPosition - 1, currentPick + 1, keeperPickNumbers)?.pick ?? null;
}

export function MockDraftControls({
  players,
  isMockReady,
  sessionMode,
}: {
  readonly players: readonly Player[];
  readonly isMockReady: boolean;
  readonly sessionMode: DraftSessionMode;
}): React.ReactElement | null {
  const isPhone = useIsPhone();
  const workspace = useWorkspace();
  // Other surfaces (Practice without a league, Mock rules) open this dialog through the store flag.
  const [isOpen, setIsOpen] = React.useState(() => workspace.draft.getState().mockAutoAdvance.settingsOpen);
  const openRequested = useDraftState((state) => state.mockAutoAdvance.settingsOpen);
  const [confirming, setConfirming] = React.useState<'restart' | 'exit' | null>(null);
  const primaryRef = React.useRef<HTMLElement>(null);
  const confirmRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => { if (confirming) confirmRef.current?.focus(); }, [confirming]);
  const [isEstimating, setIsEstimating] = React.useState(false);
  const [branchPick, setBranchPick] = React.useState('1');
  const draftHistory = useDraftState((state) => state.draftHistory);
  const draftedPlayerIds = useDraftView((view) => view.draftedPlayerIds);
  const preloadedKeepers = useDraftState((state) => state.preloadedKeepers);
  const effectiveKeepers = useDraftView((view) => view.effectiveKeepers);
  const keeperPickNumbers = useDraftView((view) => view.keeperPickNumbers);
  const currentPick = useDraftView((view) => view.currentPick);
  const config = useDraftState((state) => state.config);
  const mockSettings = useDraftState((state) => state.mockSettings);
  const isPaused = useDraftState((state) => state.mockAutoAdvance.paused);
  const survivalProbabilities = useDraftState(
    (state) => state.mockSurvivalProbabilities
  );
  const timingEvidence = useLeagueTimingEvidence(sessionMode !== 'live');
  const shortlistLength = useDraftState((state) => state.shortlistedPlayerIds.length);
  const connection = useConnectionState((state) => state.connection);
  const localProfile = useLeagueSetupStore((state) => state.profile);
  const quickMock = useLeagueSetupStore((state) => state.quickMock);
  const saveLeagueSetup = useLeagueSetupStore((state) => state.save);
  // Local quick mocks keep their rules in League setup; the board applies them whenever no pick has been made.
  const quickRules = !connection && localProfile === 'quick-mock';
  const appliedRules = React.useMemo<MockRulesDraft>(() => ({
    teams: String(config.totalTeams),
    rounds: String(config.totalRounds),
    slot: String(config.myPickPosition),
    reception: quickMock.reception,
    rushAttempt: quickMock.rushAttempt ?? 0,
  }), [config.totalTeams, config.totalRounds, config.myPickPosition, quickMock.reception, quickMock.rushAttempt]);
  const [rules, setRules] = React.useState(appliedRules);
  React.useEffect(() => { setRules(appliedRules); }, [appliedRules, isOpen]);

  const engineConfig = React.useMemo<MockDraftEngineConfig>(() => ({
    totalTeams: config.totalTeams,
    totalRounds: config.totalRounds,
    myPickPosition: config.myPickPosition,
    draftType: config.draftType,
    rosterRequirements: config.rosterRequirements,
    randomness: mockSettings.randomness,
    seed: mockSettings.seed,
  }), [config, mockSettings.randomness, mockSettings.seed]);

  const simulateNextCpuPick = useSimulateNextCpuPick(players);

  // The settings dialog holds CPU picks; MockDraftAutoAdvance reads this from the store.
  React.useEffect(() => {
    sendWorkspaceCommand(workspace, 'setMockSettingsOpen', isOpen);
    if (!isOpen) setConfirming(null);
  }, [workspace, isOpen]);
  React.useEffect(() => {
    if (openRequested) setIsOpen(true);
  }, [openRequested]);
  React.useEffect(() => () => {
    sendWorkspaceCommand(workspace, 'setMockSettingsOpen', false);
  }, [workspace]);

  React.useEffect(() => {
    if (sessionMode !== 'mock' || players.length === 0) return;
    let cancelled = false;
    let timer: number | undefined;
    let completedIterations = 0;
    const survivalCounts: Record<string, number> = {};
    const totalIterations = mockSettings.survivalIterations;
    setIsEstimating(true);
    const finish = (): void => {
      const probabilities = Object.fromEntries(
        Object.entries(survivalCounts).map(([playerId, count]) => [
          playerId,
          asProbability(count / totalIterations),
        ])
      );
      if (!cancelled) {
        sendWorkspaceCommand(workspace, 'setMockSurvivalProbabilities', probabilities);
        setIsEstimating(false);
      }
    };
    // Each chunk runs small batches until its time budget is spent, then yields to input and rendering,
    // so slow devices do fewer iterations per frame and fast ones finish sooner.
    const runChunk = (): void => {
      const started = performance.now();
      do {
        const batchIterations = Math.min(SURVIVAL_BATCH_ITERATIONS, totalIterations - completedIterations);
        if (batchIterations <= 0) break;
        const probabilities = estimateMockSurvivalProbabilities({
          players,
          draftedPlayerIds,
          history: draftHistory,
          keepers: effectiveKeepers,
          currentPick,
          config: engineConfig,
          historyModel: timingEvidence.model,
          iterations: batchIterations,
          iterationOffset: completedIterations,
        });
        for (const [playerId, probability] of Object.entries(probabilities)) {
          survivalCounts[playerId] = (survivalCounts[playerId] ?? 0) +
            probability * batchIterations;
        }
        completedIterations += batchIterations;
      } while (performance.now() - started < SURVIVAL_CHUNK_BUDGET_MS);
      if (completedIterations >= totalIterations) { finish(); return; }
      if (!cancelled) timer = window.setTimeout(runChunk, 0);
    };
    timer = window.setTimeout(runChunk, 0);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [
    workspace,
    currentPick,
    draftHistory,
    draftedPlayerIds,
    engineConfig,
    timingEvidence.model,
    mockSettings.survivalIterations,
    players,
    effectiveKeepers,
    sessionMode,
  ]);

  React.useEffect(() => {
    setBranchPick(String(currentPick));
  }, [currentPick]);

  const isMyTurn = useDraftView((view) => view.isMyTurn);
  if (sessionMode === 'live') return null;

  const totalPicks = config.totalTeams * config.totalRounds;
  const keeperAtCurrentPick = getKeeperAtPick(
    effectiveKeepers,
    currentPick,
    config.totalTeams,
    config.draftType
  );
  const nextUserPick = getNextUserPick(
    currentPick,
    config.myPickPosition,
    config.totalTeams,
    config.totalRounds,
    config.draftType,
    keeperPickNumbers
  );
  const survivalLeaders = players
    .filter((player) => !draftedPlayerIds.has(player.id))
    .sort((left, right) => left.ecrRank - right.ecrRank)
    .slice(0, 6);
  const draftStarted = draftHistory.length > 0;
  const pickCount = draftHistory.filter((pick) => pick.source !== 'keeper').length;
  const minimumMockTeams = Math.max(
    2,
    ...preloadedKeepers.map((keeper) => keeper.teamIndex + 1)
  );
  const rulesChanged = rules.teams !== appliedRules.teams || rules.rounds !== appliedRules.rounds ||
    rules.slot !== appliedRules.slot || rules.reception !== appliedRules.reception ||
    rules.rushAttempt !== appliedRules.rushAttempt;
  const commitRules = (draft: MockRulesDraft = rules): void => {
    const next = resolveMockRules(draft, config, { minTeams: minimumMockTeams, maxTeams: quickRules ? 20 : 16, editableRounds: quickRules });
    if (quickRules) saveLeagueSetup('quick-mock', { ...quickMock, totalTeams: next.totalTeams, totalRounds: next.totalRounds, reception: draft.reception, rushAttempt: draft.rushAttempt });
    sendWorkspaceCommand(workspace, 'setConfig', next);
    setRules({ teams: String(next.totalTeams), rounds: String(next.totalRounds), slot: String(next.myPickPosition), reception: draft.reception, rushAttempt: draft.rushAttempt });
  };
  // Before the first pick a typed rule applies when the field is left; after it, edits wait for Restart.
  const commitIfOpen = (): void => { if (!draftStarted) commitRules(); };
  const restart = (): void => {
    sendWorkspaceCommand(workspace, 'resetDraft');
    commitRules();
    setIsOpen(false);
  };
  const exitMock = (): void => {
    sendWorkspaceCommand(workspace, 'resetDraft');
    sendWorkspaceCommand(workspace, 'setSessionMode', 'setup');
    setIsOpen(false);
  };
  const needsConfirm = pickCount > 0 || shortlistLength > 0;
  const requestRestart = (): void => { if (needsConfirm) setConfirming('restart'); else restart(); };
  // Mid-draft rule edits only apply on restart, so the footer offers restart or discard instead of a plain close.
  const pendingRules = draftStarted && rulesChanged;
  /** A phone picks the number from its native list, which needs no keyboard and offers only valid values. */
  const ruleSelect = (label: string, key: 'teams' | 'rounds' | 'slot', min: number, max: number): React.ReactElement => (
    <label className="grid content-start gap-1 text-xs text-muted-foreground last:odd:col-span-2">
      <span>{label}</span>
      <Select
        className={`w-full min-w-0 ${TOUCH}`}
        value={rules[key]}
        onValueChange={(value) => {
          const next = { ...rules, [key]: value };
          // Fewer teams can leave the chosen slot off its own list.
          next.slot = String(Math.min(Number(next.slot), Number(next.teams)));
          setRules(next);
          if (!draftStarted) commitRules(next);
        }}
        options={Array.from({ length: max - min + 1 }, (_, index) => ({ value: String(min + index), label: String(min + index) }))}
      />
    </label>
  );
  const ruleInput = (label: string, key: 'teams' | 'rounds' | 'slot', min: number, max: number): React.ReactElement => isPhone ? ruleSelect(label, key, min, max) : (
    <label className="grid content-start gap-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <Input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={rules[key]}
        onChange={(event) => { setRules({ ...rules, [key]: event.target.value }); }}
        onBlur={commitIfOpen}
        className={`h-9 ${TOUCH}`}
      />
    </label>
  );

  const statusLine = currentPick > totalPicks
    ? 'Draft complete'
    : `${isMyTurn && !keeperAtCurrentPick ? 'Your selection' : 'CPU selection'}: ${createSlotSequence({ type: config.draftType, teams: config.totalTeams, rounds: config.totalRounds }).label(currentPick)}, overall #${String(currentPick)}`;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {sessionMode === 'mock' ? (
        <>
          <Button
            variant="outline"
            size="sm"
            className={`text-xs ${TOUCH}`}
            onClick={() => { sendWorkspaceCommand(workspace, 'setMockAutoAdvancePaused', !isPaused); }}
            disabled={currentPick > totalPicks}
          >
            {isPaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            <span className="mock-control-label">{isPaused ? 'Resume' : 'Pause'}</span>
          </Button>
          {isPaused ? (
            <Button
              variant="outline"
              size="sm"
              className={`text-xs ${TOUCH}`}
              onClick={() => {
                const result = simulateNextCpuPick();
                if (result instanceof Promise) void result.catch(() => undefined);
              }}
              disabled={(isMyTurn && !keeperAtCurrentPick) || currentPick > totalPicks}
            >
              <SkipForward className="size-3.5" />
              <span className="mock-control-label">CPU pick</span>
            </Button>
          ) : null}
        </>
      ) : null}
      <Button
        variant={sessionMode === 'setup' && isMockReady && !isOpen ? 'default' : 'outline'}
        size="sm"
        onClick={() => { setIsOpen(true); }}
        disabled={sessionMode === 'setup' && !isMockReady}
        title={isMockReady ? undefined : 'Confirm and resolve every keeper before starting a mock'}
        className={`text-xs ${TOUCH}`}
      >
        {sessionMode === 'mock' ? <Settings2 className="size-3.5" /> : <Play className="size-3.5" />}
        {sessionMode === 'mock' ? <span className="mock-control-label">Settings</span> : 'Start mock'}
      </Button>

      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent
          className="max-h-[85dvh] sm:max-w-3xl"
          // The body's bottom padding fades out, so a control cut at the scroll fold above the footer reads as more to
          // scroll rather than clipped; at the end of the scroll only that empty padding sits under the fade.
          bodyClassName="pb-4"
          // Outside the scrolling body: the actions and a restart confirmation stay in view on short phones.
          footer={(
            <div className="shrink-0 space-y-3 border-t px-6 pt-4 pb-6">
              {confirming ? (
                <p role="alert" className="text-sm">
                  {clearSummary(pickCount, shortlistLength)}{' '}
                  {confirming === 'exit' ? 'Returns to the preview.' : rulesChanged ? 'Your new rules apply.' : 'Rules, slot, and pace stay.'}
                </p>
              ) : null}
              <DialogFooter>
                {confirming ? (
                  <>
                    <Button variant="outline" className={TOUCH} onClick={() => { setConfirming(null); }}>Cancel</Button>
                    <Button ref={confirmRef} variant="destructive" className={TOUCH} onClick={confirming === 'exit' ? exitMock : restart}>
                      {confirming === 'exit' ? 'Clear and exit' : 'Clear and restart'}
                    </Button>
                  </>
                ) : sessionMode === 'mock' ? (
                  <>
                    <Button variant="ghost" className={TOUCH} onClick={() => { if (needsConfirm) setConfirming('exit'); else exitMock(); }}>
                      Clear and exit
                    </Button>
                    {pendingRules ? (
                      <>
                        <Button variant="outline" className={TOUCH} onClick={() => { setIsOpen(false); }}>Discard changes</Button>
                        <Button ref={primaryRef} className={TOUCH} onClick={requestRestart}>
                          <RotateCcw className="size-3.5" /> Restart with new rules
                        </Button>
                      </>
                    ) : (
                      <Button ref={primaryRef} className={TOUCH} onClick={() => { setIsOpen(false); }}>Return to board</Button>
                    )}
                  </>
                ) : (
                  <Button
                    ref={primaryRef}
                    className={TOUCH}
                    onClick={() => {
                      commitRules();
                      sendWorkspaceCommand(workspace, 'setSessionMode', 'mock');
                      setIsOpen(false);
                    }}
                    disabled={!isMockReady}
                  >
                    Start mock draft
                  </Button>
                )}
              </DialogFooter>
            </div>
          )}
          onOpenAutoFocus={(event) => {
            // Start on the main action, not the first field, so a phone keyboard never covers it. preventScroll keeps
            // Safari from scrolling the form to bring the button into view, so the dialog opens at its title.
            const primary = primaryRef.current;
            if (!(primary instanceof HTMLButtonElement) || primary.disabled) return;
            event.preventDefault();
            primary.focus({ preventScroll: true });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {sessionMode === 'mock' ? 'Mock draft controls' : 'Start a mock draft'}
            </DialogTitle>
            <DialogDescription className="sr-only">Set draft rules and pick speed.</DialogDescription>
          </DialogHeader>

          <section aria-label="Mock rules" className="space-y-2">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {ruleInput('Teams', 'teams', minimumMockTeams, quickRules ? 20 : 16)}
              {quickRules ? ruleInput('Rounds', 'rounds', 10, 30) : null}
              {quickRules ? (
                <div className="grid content-start gap-1 text-xs text-muted-foreground">
                  <label htmlFor="mock-rules-scoring" className="block">Scoring</label>
                  <Select
                    id="mock-rules-scoring"
                    className={`w-full min-w-0 ${TOUCH}`}
                    value={String(rules.reception)}
                    onValueChange={(value) => {
                      const next = { ...rules, reception: Number(value) as 0 | 0.5 | 1 };
                      setRules(next);
                      if (!draftStarted) commitRules(next);
                    }}
                    options={[{ value: '1', label: 'Full PPR' }, { value: '0.5', label: 'Half PPR' }, { value: '0', label: 'Standard' }]}
                  />
                </div>
              ) : null}
              {quickRules ? (
                <div className="grid content-start gap-1 text-xs text-muted-foreground">
                  <label htmlFor="mock-rules-carry" className="block">Points per carry</label>
                  <Select
                    id="mock-rules-carry"
                    className={`w-full min-w-0 ${TOUCH}`}
                    value={String(rules.rushAttempt)}
                    onValueChange={(value) => {
                      const next = { ...rules, rushAttempt: Number(value) as RushAttemptPoints };
                      setRules(next);
                      if (!draftStarted) commitRules(next);
                    }}
                    options={RUSH_ATTEMPT_OPTIONS}
                  />
                </div>
              ) : null}
              {ruleInput('Your draft slot', 'slot', 1, numericValue(rules.teams, config.totalTeams))}
            </div>
            {draftStarted && rulesChanged ? <p className="text-xs text-muted-foreground">Rule changes apply when you restart.</p> : null}
          </section>

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="mr-1 max-sm:basis-full">CPU pick speed</span>
            {CPU_PICK_PACE_OPTIONS.map((option) => (
              <Button
                key={option.value}
                variant={mockSettings.cpuPickPace === option.value ? 'secondary' : 'outline'}
                size="sm"
                className={`h-8 text-xs max-sm:flex-1 ${TOUCH}`}
                aria-pressed={mockSettings.cpuPickPace === option.value}
                onClick={() => {
                  sendWorkspaceCommand(workspace, 'setMockSettings', { cpuPickPace: option.value });
                }}
              >
                {option.label}
              </Button>
            ))}
          </div>

          {sessionMode === 'mock' ? (
            <div className="flex flex-wrap items-center gap-2 border-t pt-4">
              <div className="mr-auto text-xs text-muted-foreground">{statusLine}</div>
              <Button
                variant="outline"
                size="sm"
                className={TOUCH}
                onClick={() => {
                  sendWorkspaceCommand(workspace, 'undoLastPick');
                }}
                disabled={draftHistory.length === 0}
              >
                Undo
              </Button>
              {pendingRules ? null : (
                <Button variant="outline" size="sm" className={TOUCH} onClick={requestRestart}>
                  <RotateCcw className="size-3.5" /> Restart
                </Button>
              )}
            </div>
          ) : null}

          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer py-2 font-medium pointer-coarse:py-3.5">Advanced</summary>
            <div className="mt-2 grid gap-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                  Randomness <output className="ml-2">{String(Math.round(mockSettings.randomness * 100))}%</output>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(mockSettings.randomness * 100)}
                    onChange={(event) => {
                      sendWorkspaceCommand(workspace, 'setMockSettings', {
                        randomness: Number(event.target.value) / 100,
                      });
                    }}
                    className="h-9 w-full accent-primary"
                  />
                </label>
                <label className="space-y-1">
                  Simulation number
                  <Input
                    type="number"
                    min={0}
                    value={mockSettings.seed}
                    onChange={(event) => {
                      sendWorkspaceCommand(workspace, 'setMockSettings', {
                        seed: numericValue(event.target.value, mockSettings.seed),
                      });
                    }}
                    className="h-9"
                  />
                </label>
                <div className="space-y-1">
                  Alternate room
                  <Button
                    variant="outline"
                    size="sm"
                    className={`h-9 w-full text-xs ${TOUCH}`}
                    onClick={() => {
                      sendWorkspaceCommand(workspace, 'setMockSettings', {
                        seed: Math.floor(Date.now() % 2147483647),
                      });
                    }}
                  >
                    New seed
                  </Button>
                </div>
              </div>

              {sessionMode === 'mock' ? (
                <>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="space-y-1">
                      Branch at overall pick
                      <Input
                        type="number"
                        min={1}
                        max={currentPick}
                        value={branchPick}
                        onChange={(event) => { setBranchPick(event.target.value); }}
                        className="h-9 w-28"
                      />
                    </label>
                    <Button
                      variant="outline"
                      size="sm"
                      className={TOUCH}
                      onClick={() => {
                        const pick = clampBranchPick(currentPick, branchPick);
                        sendWorkspaceCommand(workspace, 'branchFromPick', pick);
                      }}
                    >
                      Create branch
                    </Button>
                  </div>

                  <div className="border-t pt-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        Available at {nextUserPick ? createSlotSequence({ type: config.draftType, teams: config.totalTeams, rounds: config.totalRounds }).label(nextUserPick) : 'draft end'}
                      </span>
                      <span>
                        {isEstimating ? 'Running room simulations…' : `${String(mockSettings.survivalIterations)} simulations`}
                      </span>
                    </div>
                    <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                      {survivalLeaders.map((player) => (
                        <div
                          key={player.id}
                          className="flex items-center justify-between gap-2 rounded border bg-muted/25 px-2 py-1.5 text-foreground"
                        >
                          <span className="truncate">{player.name}</span>
                          <span className="tabular-nums">
                            {survivalProbabilities[player.id] === undefined
                              ? '—'
                              : `${String(Math.round((survivalProbabilities[player.id] ?? 0) * 100))}%`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </details>
        </DialogContent>
      </Dialog>
    </div>
  );
}
