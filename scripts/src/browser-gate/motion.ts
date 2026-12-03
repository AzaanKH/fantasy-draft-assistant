/**
 * Browser gate: recorded motion with and without reduced motion.
 */
import { type Browser } from 'playwright';
import { MOCK_TIMEOUT_MS, ORIGIN } from './config.js';
import { activateStorage, assert, assertNoConsoleErrors, gateContext, startMockUntilOnClock, watchErrors } from './harness.js';

/**
 * Records every WAAPI animation, CSS animation and CSS transition the page starts: a short target name, the
 * properties it animates (read from its keyframes, or the transition's property) and its duration in ms (-1 when the
 * running animation could not be found, which the reduced-motion check treats as a failure).
 */
export const MOTION_RECORDER = `(() => {
  const records = [];
  const describe = (element, pseudo) => element instanceof Element
    ? element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') + (typeof element.className === 'string' && element.className ? '.' + element.className.trim().split(/\\s+/).join('.') : '') + (pseudo || '')
    : String(element);
  const ancestry = (element) => { const names = []; for (let node = element; node instanceof Element; node = node.parentElement) names.push(describe(node)); return names.join(' < '); };
  const timingKeys = new Set(['offset', 'computedOffset', 'easing', 'composite']);
  const keyframeProps = (keyframes) => {
    const props = new Set();
    for (const frame of Array.isArray(keyframes) ? keyframes : keyframes ? [keyframes] : []) for (const key of Object.keys(frame)) if (!timingKeys.has(key)) props.add(key);
    return [...props];
  };
  const running = (target, pseudo, matches) => document.getAnimations().find((animation) => animation.effect
    && animation.effect.target === target && (animation.effect.pseudoElement || '') === (pseudo || '') && matches(animation));
  const duration = (animation) => { const value = animation ? animation.effect.getTiming().duration : -1; return typeof value === 'number' ? value : -1; };
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    const ms = typeof options === 'number' ? options : options && typeof options.duration === 'number' ? options.duration : -1;
    records.push({ kind: 'waapi', name: '', target: ancestry(this), pseudo: (options && options.pseudoElement) || '', props: keyframeProps(keyframes), duration: ms });
    return animate.call(this, keyframes, options);
  };
  document.addEventListener('animationstart', (event) => {
    const animation = running(event.target, event.pseudoElement, (candidate) => candidate.animationName === event.animationName);
    records.push({ kind: 'animation', name: event.animationName, target: ancestry(event.target), pseudo: event.pseudoElement || '', props: animation ? keyframeProps(animation.effect.getKeyframes()) : ['unknown'], duration: duration(animation) });
  }, true);
  document.addEventListener('transitionrun', (event) => {
    const animation = running(event.target, event.pseudoElement, (candidate) => candidate.transitionProperty === event.propertyName);
    records.push({ kind: 'transition', name: event.propertyName, target: ancestry(event.target), pseudo: event.pseudoElement || '', props: [event.propertyName], duration: duration(animation) });
  }, true);
  window.__motionRecords = records;
})();`;

export interface MotionRecord {
  readonly kind: 'waapi' | 'animation' | 'transition';
  readonly name: string;
  readonly target: string;
  readonly pseudo: string;
  /** Animated properties, as the keyframes name them (camelCase for CSS animations, as written for WAAPI). */
  readonly props: readonly string[];
  readonly duration: number;
}
/** The element itself: the first entry of the recorded ancestry. */
export const ownTarget = (record: MotionRecord): string => record.target.split(' < ')[0] ?? '';

/** Properties that move, scale, rotate or resize an element. Reduced motion allows none of them. */
const MOVEMENT_PROP = /^(transform|translate|scale|rotate|offset|top|left|right|bottom|inset|margin|width|height|grid-?template)/i;
/** What reduced motion still allows: fading. Colour feedback transitions (hover, pressed, focus) are not motion. */
const OPACITY_PROP = /^opacity$/i;
/** An opacity cue under reduced motion stays short: at most the 200ms layout token (MOTION_MS.layout). */
export const REDUCED_FADE_MAX_MS = 200;

const moves = (record: MotionRecord): boolean => record.props.some((prop) => prop === 'unknown' || MOVEMENT_PROP.test(prop));
const describeRecord = (record: MotionRecord): string =>
  `${record.kind} ${record.name || '(waapi)'} [${record.props.join(', ')}] ${String(record.duration)}ms on ${ownTarget(record)}${record.pseudo}`;

/**
 * The movement the flow drives, each matched by how it is built: the WAAPI ring pulse (scale), the pool row leave
 * keyframes and the rows' slide (transform), and the Full reasoning chevron (rotate). With motion allowed each must
 * run and move, or the reduced-motion run proves nothing.
 */
export const MOVEMENT_MOTIONS: readonly { readonly name: string; readonly matches: (record: MotionRecord) => boolean }[] = [
  { name: 'turn pulse', matches: (record) => record.kind === 'waapi' && record.pseudo === '::after' && /draft-turn-banner|board-current-pick/.test(ownTarget(record)) },
  { name: 'pool row leave', matches: (record) => record.kind === 'animation' && record.name === 'draft-pool-row-leave' },
  { name: 'pool rows slide up', matches: (record) => record.kind === 'transition' && record.name === 'transform' && record.target.includes('draft-pool-rows') },
  { name: 'Full reasoning chevron', matches: (record) => record.kind === 'transition' && record.name === 'transform' && ownTarget(record).startsWith('svg') && record.target.includes('rec-details') },
];

/** The opacity cues plan 010 keeps under reduced motion: the roster slot flash and the analysis subject fade. */
export const KEPT_FADES: readonly { readonly name: string; readonly matches: (record: MotionRecord) => boolean }[] = [
  { name: 'roster slot flash', matches: (record) => record.kind === 'animation' && record.name === 'draft-roster-filled' },
  { name: 'analysis subject fade', matches: (record) => record.kind === 'waapi' && /^section\.rec-analysis/.test(ownTarget(record)) },
];

/** Drives the turn pulse, a pick landing, an analysis subject change and the Full reasoning chevron; returns what moved. */
export async function recordMotions(browser: Browser, reducedMotion: 'reduce' | 'no-preference'): Promise<readonly MotionRecord[]> {
  const context = await gateContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion });
  try {
    await context.addInitScript(MOTION_RECORDER);
    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`${ORIGIN}/draft`);
    await activateStorage(page);
    await startMockUntilOnClock(page);
    const before = await page.locator('.board-current-pick').first().innerText();
    await page.locator('.draft-pool [data-player-row] button[aria-label^="Draft "]:enabled').first().click();
    await page.waitForFunction((previous) => document.querySelector('.board-current-pick')?.textContent !== previous, before, { timeout: MOCK_TIMEOUT_MS });
    await page.locator('.draft-turn-banner[data-state="on-clock"]').first().waitFor({ timeout: MOCK_TIMEOUT_MS });
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.getByRole('button', { name: 'Assistant', exact: true }).first().click();
    await page.locator('.suggestion-list .suggestion-row').nth(1).waitFor({ timeout: 20_000 });
    await page.locator('.suggestion-list .suggestion-row').nth(1).locator('[data-suggestion-select]').click();
    // A card's Full reasoning opens the Why tab with the reasoning expanded; closing it turns the chevron.
    await page.locator('.suggestion-list .suggestion-row').first().locator('.suggestion-reason-toggle').click();
    await page.locator('.rec-side .rec-details[open] > summary').click();
    await page.waitForTimeout(400);
    assertNoConsoleErrors(errors, `Motion (${reducedMotion})`);
    return await page.evaluate(() => (window as unknown as { __motionRecords: MotionRecord[] }).__motionRecords);
  } finally {
    await context.close();
  }
}

/**
 * Under prefers-reduced-motion (Playwright's CSS media emulation, not an injected flag) nothing moves: no recorded
 * animation or transition touches a transform, translate, scale, rotate or layout property, and the opacity cues that
 * stay (roster slot flash, analysis fade) run at most REDUCED_FADE_MAX_MS. The same flow without the preference must
 * show each movement, so the check cannot pass by recording nothing.
 */
export async function checkReducedMotionMovement(browser: Browser): Promise<void> {
  const normal = await recordMotions(browser, 'no-preference');
  const silent = MOVEMENT_MOTIONS.filter((motion) => !normal.some((record) => motion.matches(record) && moves(record))).map((motion) => motion.name);
  assert(silent.length === 0, `Motion control: ${silent.join(', ')} did not move with motion allowed, so the reduced-motion check would prove nothing`);
  const reduced = await recordMotions(browser, 'reduce');
  const moving = reduced.filter(moves).slice(0, 6).map(describeRecord);
  assert(moving.length === 0, `Reduced motion still moves: ${moving.join('; ')}`);
  const longFades = reduced.filter((record) => record.props.some((prop) => OPACITY_PROP.test(prop))
    && (record.duration < 0 || record.duration > REDUCED_FADE_MAX_MS)).slice(0, 6).map(describeRecord);
  assert(longFades.length === 0, `Reduced motion fades must stay within ${String(REDUCED_FADE_MAX_MS)}ms: ${longFades.join('; ')}`);
  const missing = KEPT_FADES.filter((fade) => !reduced.some(fade.matches)).map((fade) => fade.name);
  assert(missing.length === 0, `Reduced motion dropped opacity cues it keeps: ${missing.join(', ')}`);
}
