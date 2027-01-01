/**
 * Browser gate: every check, in run order, with the label BROWSER_GATE_ONLY matches against.
 */
import { type Browser } from 'playwright';
import { checkAssistantGlance } from './glance.js';
import { checkAssistantAxe, checkDialogFocusReturn, checkDraftAxe, checkSidePanelShellAxe } from './accessibility.js';
import { checkHungPickSave, checkHungQueueSave } from './recovery.js';
import {
  checkAnalysisFocusOnScreen, checkAnalysisReadingRoomAndWheel, checkAnalysisShortWindows, checkAnalysisTabsAtLargeText, checkAssistantAnswerRoom, checkAssistantColdLoad, checkAssistantColdLoadSleeperLate,
  checkAssistantSuggestions, checkCompareLabelsFit, checkInFlowSelectionReveals, checkPartlyHiddenCardRetry, checkPhoneAssistant, checkTierDrawerTabsAtLargeText,
} from './assistant.js';
import { checkAppearanceThenFullBoard, checkBoardFollowsLiveOnResize, checkBoardHeightFollowsResize, checkDockRosterHotkeys, checkLaterRoundBoard } from './board.js';
import { DESKTOP, LAPTOP_VIEWPORTS, PHONE, PHONE_MOCK_WIDTHS, POOL_WIDTHS, SIDE_PANEL_WIDTHS, THEMES } from './config.js';
import { checkChipContrast, checkFocusRingContrast } from './contrast.js';
import { checkChecklistPool, checkDraftFlow, checkLaptopDraftRoom, checkPhoneMock, checkPhoneWorkspace, checkPoolColumns, checkRouteFailure } from './draft-room.js';
import { checkReducedMotionMovement } from './motion.js';
import { checkDraftReview } from './review.js';
import { checkFinalPickLabels, checkSidePanelBanner } from './side-panel.js';
import { checkTierSheet } from './tiers.js';
import { VISUAL_CHECKS, checkVisualRoute } from './visual.js';

export type GateTier = 'smoke' | 'full';

export interface GateCheck {
  readonly tier: GateTier;
  readonly serial: boolean;
  readonly label: string;
  readonly run: (browser: Browser) => Promise<void>;
}

/** Registers checks into `checks`. Every registration states its tier; there is no default. */
export function checkRegistrar(checks: GateCheck[]): (label: string, run: GateCheck['run'], tier: GateTier, serial?: boolean) => void {
  return (label, run, tier, serial = false) => { checks.push({ label, run, tier, serial }); };
}

export function gateChecks(): readonly GateCheck[] {
  const checks: GateCheck[] = [];
  const add = checkRegistrar(checks);
  for (const check of VISUAL_CHECKS) {
    for (const width of check.widths) add(`${check.url} @ ${String(width)}px`, (browser) => checkVisualRoute(browser, check, width), width === check.widths[0] ? 'smoke' : 'full');
  }
  add('draft workspace @ 390px', checkPhoneWorkspace, 'full');
  for (const width of PHONE_MOCK_WIDTHS) add(`paused mock @ ${String(width)}px`, (browser) => checkPhoneMock(browser, width), 'full');
  for (const width of PHONE_MOCK_WIDTHS) add(`assistant on the clock @ ${String(width)}px`, (browser) => checkPhoneAssistant(browser, width), width === PHONE ? 'smoke' : 'full');
  for (const width of POOL_WIDTHS) add(`pool columns @ ${String(width)}px`, (browser) => checkPoolColumns(browser, width), 'full');
  for (const viewport of LAPTOP_VIEWPORTS) {
    const size = `${String(viewport.width)}x${String(viewport.height)}`;
    add(`draft room layout @ ${size}`, (browser) => checkLaptopDraftRoom(browser, viewport), viewport.width === 1280 ? 'smoke' : 'full');
    add(`position tiers layout @ ${size}`, (browser) => checkTierSheet(browser, viewport), 'full');
  }
  for (const width of [DESKTOP, PHONE]) add(`draft review pick detail and wide tables @ ${String(width)}px`, (browser) => checkDraftReview(browser, width), 'smoke');
  add('later-round board @ 1280x800 and 1366x768', checkLaterRoundBoard, 'full');
  add('board default height follows resize', checkBoardHeightFollowsResize, 'full');
  add('board keeps team 14 live pick in view through a resize', checkBoardFollowsLiveOnResize, 'full');
  add('key 1 with the dock on Roster', checkDockRosterHotkeys, 'full');
  add('appearance choice then Full board @ 1280x800', checkAppearanceThenFullBoard, 'full');
  add('final-pick labels in the side panel and cards', checkFinalPickLabels, 'full');
  add('reduced motion stops all movement and keeps only short opacity fades', checkReducedMotionMovement, 'full');
  add('assistant suggestions and single analysis @ 1280x800', checkAssistantSuggestions, 'full');
  add('assistant cold load with Sleeper late never warns @ 1280x800', checkAssistantColdLoadSleeperLate, 'full');
  add('analysis tabs clickable with 200% text @ 768-1440px', checkAnalysisTabsAtLargeText, 'smoke');
  add('tier drawer tabs clickable with 200% text @ 1100x900', checkTierDrawerTabsAtLargeText, 'full');
  add('analysis answer room and wheel hand-off at 100-200% text @ 1100x700', (browser) => checkAnalysisReadingRoomAndWheel(browser, 'suggestions'), 'full');
  add('tier drawer answer room and wheel hand-off at 100-200% text @ 1100x700', (browser) => checkAnalysisReadingRoomAndWheel(browser, 'drawer'), 'full');
  add('analysis and tier drawer focus stays on screen with 200% text @ 1100x700', checkAnalysisFocusOnScreen, 'full');
  add('analysis answer, tabs and focus in short windows at 100% and 200% text', (browser) => checkAnalysisShortWindows(browser, 'suggestions'), 'full');
  add('tier drawer answer, tabs and focus in short windows at 100% and 200% text', (browser) => checkAnalysisShortWindows(browser, 'drawer'), 'full');
  add('selecting a list player below an analysis in flow brings its whole name on screen @ 1100x400; pinned stays put @ 1100x700', checkInFlowSelectionReveals, 'full');
  add('Compare labels stay inside their cells with 200% text @ 320 and 768px; default text keeps its line height @ 320px', checkCompareLabelsFit, 'full');
  for (const viewport of LAPTOP_VIEWPORTS) {
    const size = `${String(viewport.width)}x${String(viewport.height)}`;
    add(`assistant cold load shows skeleton @ ${size}`, (browser) => checkAssistantColdLoad(browser, viewport), viewport.width === 1280 ? 'smoke' : 'full');
    add(`assistant answer room and best-available density @ ${size}`, (browser) => checkAssistantAnswerRoom(browser, viewport), 'full');
    add(`assistant at a glance @ ${size} light/dark`, (browser) => checkAssistantGlance(browser, viewport), viewport.width === 1280 ? 'smoke' : 'full');
    if (viewport.width < 1920) add(`partly hidden card hands its failure to the workspace Retry @ ${size}`, (browser) => checkPartlyHiddenCardRetry(browser, viewport), 'full');
    if (viewport.width < 1920) add(`pool footer with checklist @ ${size}`, (browser) => checkChecklistPool(browser, viewport), 'full');
  }
  add(`side panel turn banner @ ${SIDE_PANEL_WIDTHS.join('/')}px`, checkSidePanelBanner, 'smoke');
  add('light-theme chip contrast', (browser) => checkChipContrast(browser, 'light'), 'full');
  add('dark-theme chip contrast', (browser) => checkChipContrast(browser, 'dark'), 'full');
  for (const theme of THEMES) add(`${theme}-theme focus ring contrast`, (browser) => checkFocusRingContrast(browser, theme), 'full');
  for (const theme of THEMES) {
    add(`axe /assistant Suggestions and Tiers @ 1280x800 ${theme}`, (browser) => checkAssistantAxe(browser, theme, { width: 1280, height: 800 }), theme === 'light' ? 'smoke' : 'full');
    // The wide layout adds the pinned rail, its own scroll region.
    add(`axe /assistant Suggestions and Tiers @ 1920x1080 ${theme}`, (browser) => checkAssistantAxe(browser, theme, { width: 1920, height: 1080 }), 'full');
    add(`axe /draft ${theme}`, (browser) => checkDraftAxe(browser, theme), theme === 'light' ? 'smoke' : 'full');
    add(`axe built side panel ${theme}`, (browser) => checkSidePanelShellAxe(browser, theme), 'full', true);
  }
  add('controlled dialog returns focus to its opener', checkDialogFocusReturn, 'full');
  add('hung Draft save turns into Retry after 15s', checkHungPickSave, 'smoke');
  add('hung queue save turns into Retry after 15s', checkHungQueueSave, 'full');
  add('draft flow', checkDraftFlow, 'smoke');
  add('route failure fallback', checkRouteFailure, 'full');
  return checks;
}
