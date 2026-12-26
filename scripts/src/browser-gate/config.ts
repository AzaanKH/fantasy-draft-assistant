/**
 * Browser gate settings: ports, data source, and the layout thresholds the checks assert.
 */
import path from 'node:path';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const WEB_PORT = Number(process.env['BROWSER_GATE_PORT'] ?? 3100);
export const API_PORT = WEB_PORT + 1;
export const ORIGIN = `http://localhost:${String(WEB_PORT)}`;
export const SERVER_START_TIMEOUT_MS = 60_000;
export const MOCK_TIMEOUT_MS = 60_000;
export const ASSISTANT_STATES = ['wait', 'compare', 'roster', 'why'] as const;
export const DESKTOP = 1280;
export const PHONE = 390;
/** Phone widths where a paused mock at the user's pick must fit: the on-clock banner is the header's widest copy. */
export const PHONE_MOCK_WIDTHS = [360, 390] as const;
/** Laptop and desktop widths where the split dock's sidebar narrows the player pool most. */
export const POOL_WIDTHS = [1280, 1366, 1440] as const;
/** The pool's optional columns (data-col in DraftPlayerPoolRow) plus Proj; all must fit at POOL_WIDTHS. */
export const POOL_COLUMNS = ['pos', 'adp', 'bye', 'inj', 'vsadp', 'proj'] as const;
/** Widths at which the readiness checklist must keep its copy readable. */
export const NARROW_WIDTHS = [360, 390, 400] as const;
/** Desktop and laptop viewports the draft room and assistant must fit without wrapping or clipping. */
export const LAPTOP_VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
] as const;
/** Pool rows that must be fully visible by default at 1366x768 (board still showing three full rounds). */
export const MIN_POOL_ROWS_AT_1366 = 6;
/**
 * Whole board rounds the default board must show at every laptop and desktop size. Below 900px tall the board
 * compacts its cells to fit three in the same height (1366x768, 1280x800); taller windows give the board more height.
 */
export const MIN_BOARD_ROUNDS = 3;
/**
 * Text enlarged to 200% (the root font size a reader's browser setting gives): every analysis tab must stay clickable
 * at these widths, pinned (1100 and up) or in the page's flow (below), with both fixture datasets.
 */
export const LARGE_TEXT_ROOT = '200%';
/** From this width the analysis is pinned beside the cards with a window-bounded height (assistant.css). */
export const PINNED_ANALYSIS_WIDTH = 1100;
export const LARGE_TEXT_WIDTHS = [768, 1000, 1100, 1280, 1440] as const;
export const LARGE_TEXT_DATASETS = ['demo', 'worst'] as const;
/**
 * Root sizes the pinned analysis is read at in the short laptop window: the tab answer keeps MIN_ANSWER_HEIGHT (or its
 * whole text) on screen at every enlarged size, and wheel input over it scrolls on to the page's end and back with no
 * trapped scroller, the default size included. 125% once left an 80px answer; a contained answer stopped the wheel.
 */
export const READING_ROOM_ROOTS = ['100%', '125%', '150%', '200%'] as const;
export const READING_ROOM_VIEWPORT = { width: 1100, height: 700 } as const;
/**
 * Windows too short to pin the analysis with room to read: it flows in the page there instead. At 1100x400 and 100%
 * text the pinned box was once 206px, its header, verdict and tabs took all of it, and the answer kept only its 8px
 * padding. In each window, at each root size, every tab answer keeps MIN_SHORT_ANSWER_HEIGHT (or all of a shorter
 * answer) on screen, every tab takes a click, and every focused control lands on screen.
 */
export const SHORT_WINDOWS = [{ width: 1100, height: 500 }, { width: 1100, height: 400 }, { width: 1280, height: 450 }] as const;
export const SHORT_WINDOW_ROOTS = ['100%', '200%'] as const;
export const MIN_SHORT_ANSWER_HEIGHT = 120;
/** Widths whose narrow analysis stacks each Compare row at 200% text (the phone, and the tier drawer at a tablet width). */
export const COMPARE_LABEL_WIDTHS = [320, 768] as const;
/**
 * Main's Compare table at 320px and the default text size, which the enlarged-text label rules must leave alone: row
 * labels keep the table's 21px line-height, and each table its height (once 16.8px labels shrank Suggestions' worst
 * table to 509.75px from 577px). One label in the analysis table fits its line with Linux font widths and wraps on macOS,
 * so that table has two exact heights, one line apart.
 */
export const COMPARE_DEFAULT_PHONE = {
  width: 320,
  labelLineHeight: '21px',
  tableHeights: { suggestions: { demo: [538, 559], worst: [556, 577] }, drawer: { demo: [517], worst: [535] } },
} as const;
/** Cheat-sheet names keep at least this width with the tier analysis open or closed. */
export const MIN_TIER_NAME_WIDTH = 120;
/** Extension side panel widths whose turn banner must never clip. */
export const SIDE_PANEL_WIDTHS = [360, 390, 420] as const;
export const MIN_TEXT_CONTRAST = 4.5;
/** Laptop-height viewports whose board must still show three whole rounds late in the draft (pick 11.05). */
export const LATER_ROUND_VIEWPORTS = [{ width: 1280, height: 800 }, { width: 1366, height: 768 }] as const;
export const LATER_ROUND = 11;
/** The Assistant's list rows (#2-#4; the call above holds #1), all fully visible at 1280x800. */
export const SUGGESTION_CARDS = 3;
/**
 * The analysis's intended height (assistant.css --rec-analysis-height): at most 680px, otherwise what the window
 * leaves below the sticky header (16px above, 16px below), minus the Before your pick rail and its 12px gap. The tier
 * drawer adds its 36px close row to the same bound. There is no floor: a 440px one once pushed the pinned box past
 * the window's bottom in short windows (1100x700 at 200% text), where focus scrolling can't reach it, so a focused
 * control at its bottom stayed partly off screen. Reading room in that window is asserted on the answer itself
 * (MIN_ANSWER_HEIGHT, READING_ROOM_ROOTS) rather than on the box. A window too short for the box to hold its header
 * and a readable answer (assistant.css --rec-pin-min) flows it in the page instead (SHORT_WINDOWS).
 */
export const ANALYSIS_MAX_HEIGHT = 680;
/** "Before your pick" above the analysis (assistant.css --rec-side-summary-height): Just picked, the picks until yours, the takeaway and Queue & roster. */
export const RAIL_SUMMARY_HEIGHT = 70;
export const SIDE_GAP = 12;
export const TIER_CLOSE_HEIGHT = 36;
/** Every chip on a card, verdict included: the verdict and at most one more. */
export const MAX_CARD_CHIPS = 2;
/** Chip-like marks counted on a card: status and verdict chips, badges and position tags. */
export const CARD_CHIP_SELECTOR = '.status-chip, [data-slot="badge"], .position-tag';
/** Suggestion row height, loaded or loading, closed or after any interaction (draft-design.css): every row is compact. */
export const CARD_HEIGHT = 66;
/** A suggestion card's name keeps at least this width (or its whole text) at any width, so it never shrinks to initials. */
export const MIN_CARD_NAME_WIDTH = 96;
/** Tab answer visible before scrolling at laptop sizes, for the slot-12 leader (item A9). */
export const MIN_ANSWER_HEIGHT = 220;
/** Whole tier columns visible beside the open analysis at 1280-1440 (item A10). */
export const MIN_TIER_COLUMNS_WITH_ANALYSIS = 4;
/** A deep available player (rank ~400) that only Overall and WR list in a search (R9-4, R9-5). */
export const DEEP_PLAYER = 'Tyrell Shavers';
/** Full cold-load layout shift allowed, measured from navigation start. */
export const MAX_COLD_LOAD_CLS = 0.001;
/** Full pool rows that must stay visible under an open setup checklist. */
export const MIN_POOL_ROWS_WITH_CHECKLIST = 4;
/** Chip-like text whose contrast is measured: status and verdict chips, position tags, badges and alerts. */
export const CONTRAST_SELECTOR = '.status-chip, .position-tag, [data-slot="badge"], .rec-alert, .suggestion-key, .draft-turn-banner strong';
export const USE_LOCAL_DATA = process.env['BROWSER_GATE_DATA'] === 'local';
/** Demo data by default; an explicitly set data source still wins. */
export const DATA_ENV: Readonly<Record<string, string>> = USE_LOCAL_DATA ? {} : {
  BROWSER_DATA_SOURCE: process.env['BROWSER_DATA_SOURCE'] ?? 'demo',
  VITE_DEMO_MODE: process.env['VITE_DEMO_MODE'] ?? 'true',
};
/** Both themes: every geometry and glance check runs in each (round 12, D25). */
export const THEMES = ['light', 'dark'] as const;
export type GateTheme = (typeof THEMES)[number];
/** Best-available rows are one line: at least this tall (the 40px row floor) and at most ROW_MAX_HEIGHT. */
export const ROW_MIN_HEIGHT = 40;
export const ROW_MAX_HEIGHT = 44;
/** Whole best-available rows on screen before any scrolling, by window height (item 4); none required below 900px. */
export const MIN_POOL_ROWS_ABOVE_FOLD: Readonly<Record<number, number>> = { 900: 1, 1080: 3 };
/** Whole tier columns visible beside the analysis at 1920x1080. */
export const MIN_TIER_COLUMNS_AT_1920 = 5;

/** Reject malformed limits at the environment boundary rather than disabling a deadline with NaN. */
export function positiveSetting(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a finite positive number; received ${JSON.stringify(raw)}`);
  return value;
}

export const GATE_WORKERS = Math.max(1, Math.floor(positiveSetting('BROWSER_GATE_WORKERS', Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2))))));
export const CHECK_TIMEOUT_MS = positiveSetting('BROWSER_GATE_CHECK_TIMEOUT_MS', 240_000);
