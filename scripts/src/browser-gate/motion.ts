/**
 * Browser gate: recorded motion with and without reduced motion.
 */
import { type Browser } from 'playwright';
import { MOCK_TIMEOUT_MS, ORIGIN } from './config.js';
import { activateStorage, assert, assertNoConsoleErrors, gateContext, startMockUntilOnClock, waitForAnimations, watchErrors } from './harness.js';

/**
 * Units the recorder's probe resolves as the target would. The probe takes the target's font size and shares its
 * document, root and viewport, so px, the absolute units, em, rem and the viewport units match. Every other unit
 * depends on the target's own context and fails closed: lh (its line height), % (its box), cq* (its container), ex, ch,
 * cap and ic (its font, whose family the probe does not copy), and the rarer root forms (rlh, rex, rch, ...).
 */
export const PROBE_SAFE_UNITS: ReadonlySet<string> = new Set([
  'px', 'cm', 'mm', 'q', 'in', 'pt', 'pc', 'em', 'rem',
  ...['', 's', 'l', 'd'].flatMap((size) => ['vw', 'vh', 'vmin', 'vmax'].map((unit) => size + unit)),
]);
/** CSS-wide keywords resolve against the probe's place in the cascade (inherit reads <html>), not the target's. */
export const CSS_WIDE_KEYWORD = /(?:^|[\s,(])(?:inherit|initial|unset|revert-layer|revert)(?![\w-])/i;
/**
 * Functions that read the target element itself and can yield a length, so the probe would compute them from its own
 * attributes, place in the tree or custom properties: attr(), sibling-index(), sibling-count(), if() (its style()
 * queries), inherit(), container-progress() and custom functions (--name(), whose bodies read the caller's var()s).
 * env() reads only the document, so it resolves on the probe as on the target.
 */
export const TARGET_FUNCTION = /(?<![\w-])(?:attr|sibling-index|sibling-count|if|inherit|container-progress|--[\w-]+)\(/i;
/** Colour calls and hex colours may hold % and angles; they carry no geometry, so the unit scan skips them. */
export const COLOUR_CALL = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\([^()]*\)/gi;
export const HEX_COLOUR = /#[0-9a-f]+/gi;
/** A number with a unit; the unit is group 1. */
export const DIMENSION = /(?:\d*\.)?\d+(?:e[-+]?\d+)?([a-z]+|%)/gi;

/**
 * Whether a shadow value (custom properties already substituted) needs the target's own context to resolve: a
 * CSS-wide keyword, a TARGET_FUNCTION, or a unit outside PROBE_SAFE_UNITS. The recorder marks such a value unresolved,
 * which fails.
 */
export function shadowNeedsTargetContext(value: string): boolean {
  if (CSS_WIDE_KEYWORD.test(value) || TARGET_FUNCTION.test(value)) return true;
  let stripped = value.replace(HEX_COLOUR, ' ');
  for (let previous = ''; previous !== stripped;) {
    previous = stripped;
    stripped = stripped.replace(COLOUR_CALL, ' ');
  }
  return [...stripped.matchAll(DIMENSION)].some(([, unit = '']) => !PROBE_SAFE_UNITS.has(unit.toLowerCase()));
}

/**
 * Records every WAAPI animation, CSS animation and CSS transition the page starts: a short target name, the
 * properties it animates (read from its keyframes, or the transition's property), the keyframe values, and its timing
 * (duration and delay in ms, iterations with -1 for infinite). A duration of -1 means the running animation could not
 * be found, which the reduced-motion check treats as a failure.
 */
export const MOTION_RECORDER = `(() => {
  const records = [];
  const describe = (element, pseudo) => element instanceof Element
    ? element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') + (typeof element.className === 'string' && element.className ? '.' + element.className.trim().split(/\\s+/).join('.') : '') + (pseudo || '')
    : String(element);
  const ancestry = (element) => { const names = []; for (let node = element; node instanceof Element; node = node.parentElement) names.push(describe(node)); return names.join(' < '); };
  const timingKeys = new Set(['offset', 'computedOffset', 'easing', 'composite']);
  const frameList = (keyframes) => {
    if (Array.isArray(keyframes)) return keyframes;
    if (!keyframes) return [];
    // Property-indexed keyframes ({ opacity: [0, 1] }) become one frame per value.
    const entries = Object.entries(keyframes).filter(([key]) => !timingKeys.has(key));
    const count = Math.max(1, ...entries.map(([, value]) => Array.isArray(value) ? value.length : 1));
    return Array.from({ length: count }, (_, index) => Object.fromEntries(entries.map(([key, value]) => [key, Array.isArray(value) ? value[index] : value])));
  };
  // Shadow lengths written in rem, em, calc(), var() and the like hide how far a shadow travels, and WAAPI keeps its
  // keyframes as written. So each shadow keyframe is resolved to its computed px value: custom properties from the
  // target, then a hidden probe with the target's font size computes the rest. A value the probe cannot compute as the
  // target would (a CSS-wide keyword, a function that reads the target such as attr(), or a unit outside
  // PROBE_SAFE_UNITS: lh, %, cq*, ex, ...) and anything else that cannot be resolved is recorded as unresolved(...),
  // which the gate fails. needsTargetContext mirrors shadowNeedsTargetContext with the same patterns.
  const cssWide = ${String(CSS_WIDE_KEYWORD)};
  const targetFunction = ${String(TARGET_FUNCTION)};
  const colourCall = ${String(COLOUR_CALL)};
  const hexColour = ${String(HEX_COLOUR)};
  const dimension = ${String(DIMENSION)};
  const safeUnits = new Set(${JSON.stringify([...PROBE_SAFE_UNITS])});
  const needsTargetContext = (value) => {
    if (cssWide.test(value) || targetFunction.test(value)) return true;
    let stripped = value.replace(hexColour, ' ');
    for (let previous = ''; previous !== stripped;) { previous = stripped; stripped = stripped.replace(colourCall, ' '); }
    return [...stripped.matchAll(dimension)].some(([, unit]) => !safeUnits.has(unit.toLowerCase()));
  };
  const shadowName = (key) => { const name = key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()); return name === 'box-shadow' || name === 'text-shadow' ? name : ''; };
  const customRef = /var\\(\\s*(--[\\w-]+)\\s*(?:,([^()]*))?\\)/;
  const resolveShadow = (element, pseudo, name, raw) => {
    const unresolved = 'unresolved(' + raw + ')';
    if (!(element instanceof Element)) return unresolved;
    const style = getComputedStyle(element, pseudo || null);
    let value = raw;
    for (let guard = 0; customRef.test(value); guard += 1) {
      if (guard > 32) return unresolved;
      value = value.replace(customRef, (_, custom, fallback) => style.getPropertyValue(custom).trim() || (fallback === undefined ? 'unresolved()' : fallback.trim()));
    }
    if (/var\\(|unresolved\\(/.test(value) || needsTargetContext(value)) return unresolved;
    const probe = document.createElement('div');
    probe.style.cssText = 'display:none;transition:none;animation:none';
    probe.style.fontSize = style.fontSize;
    probe.style.setProperty(name, value);
    if (!probe.style.getPropertyValue(name)) return unresolved;
    document.documentElement.appendChild(probe);
    const resolved = getComputedStyle(probe).getPropertyValue(name);
    probe.remove();
    return resolved || unresolved;
  };
  const frameValues = (keyframes, element, pseudo) => frameList(keyframes).map((frame) => Object.fromEntries(Object.entries(frame)
    .filter(([key, value]) => !timingKeys.has(key) && value !== undefined)
    .map(([key, value]) => [key, shadowName(key) ? resolveShadow(element, pseudo, shadowName(key), String(value)) : String(value)])));
  const propsOf = (frames) => [...new Set(frames.flatMap((frame) => Object.keys(frame)))];
  const timing = (animation) => {
    if (!animation) return { duration: -1, iterations: 1, delay: 0 };
    const { duration, iterations, delay } = animation.effect.getTiming();
    return { duration: typeof duration === 'number' ? duration : -1, iterations: Number.isFinite(iterations) ? iterations : -1, delay: delay || 0 };
  };
  const running = (target, pseudo, matches) => document.getAnimations().find((animation) => animation.effect
    && animation.effect.target === target && (animation.effect.pseudoElement || '') === (pseudo || '') && matches(animation));
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    const animation = animate.call(this, keyframes, options);
    const frames = frameValues(keyframes, this, options && options.pseudoElement);
    records.push({ kind: 'waapi', name: '', target: ancestry(this), pseudo: (options && options.pseudoElement) || '', props: propsOf(frames), frames, ...timing(animation) });
    return animation;
  };
  document.addEventListener('animationstart', (event) => {
    const animation = running(event.target, event.pseudoElement, (candidate) => candidate.animationName === event.animationName);
    const frames = animation ? frameValues(animation.effect.getKeyframes(), event.target, event.pseudoElement) : [];
    records.push({ kind: 'animation', name: event.animationName, target: ancestry(event.target), pseudo: event.pseudoElement || '', props: animation ? propsOf(frames) : ['unknown'], frames, ...timing(animation) });
  }, true);
  document.addEventListener('transitionrun', (event) => {
    const animation = running(event.target, event.pseudoElement, (candidate) => candidate.transitionProperty === event.propertyName);
    const frames = animation ? frameValues(animation.effect.getKeyframes(), event.target, event.pseudoElement) : [];
    records.push({ kind: 'transition', name: event.propertyName, target: ancestry(event.target), pseudo: event.pseudoElement || '', props: [event.propertyName], frames, ...timing(animation) });
  }, true);
  window.__motionRecords = records;
})();`;

export interface MotionRecord {
  readonly kind: 'waapi' | 'animation' | 'transition';
  readonly name: string;
  readonly target: string;
  readonly pseudo: string;
  /** Animated properties, as the keyframes name them (camelCase for keyframes, hyphenated for transitions). */
  readonly props: readonly string[];
  /** Keyframe values by property, as the browser reports them; empty when the running animation was not found. */
  readonly frames: readonly Readonly<Record<string, string>>[];
  /** One iteration in ms; -1 when unknown. */
  readonly duration: number;
  /** Iteration count; -1 for infinite. */
  readonly iterations: number;
  readonly delay: number;
}
/** The element itself: the first entry of the recorded ancestry. */
export const ownTarget = (record: MotionRecord): string => record.target.split(' < ')[0] ?? '';

/** `backgroundColor` → `background-color`; hyphenated and custom (`--x`) names pass through. */
export const cssProperty = (prop: string): string => prop.startsWith('--') ? prop : prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/**
 * What reduced motion still allows, as an allow-list: anything else (transform, clip-path, background-position,
 * width, padding, filter, custom properties, ...) moves, reshapes or is unknown, and fails.
 * - opacity: the fades plan 010 keeps, capped at REDUCED_FADE_MAX_MS.
 * - colour-only properties: hover, pressed, focus and selection feedback. None of them carries a position, size or
 *   shape, so they cannot move anything. Transitions report longhands, hence the per-side border colours.
 * - visibility: a discrete on/off flip that pairs with a fade; it has no geometry.
 * Shadows are allowed only through SHADOW_PROPS, when nothing in them travels further than a focus ring is wide.
 */
export const NON_SPATIAL_PROPS: ReadonlySet<string> = new Set([
  'opacity',
  'visibility',
  'color',
  'background-color',
  'border-color',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-block-start-color', 'border-block-end-color', 'border-inline-start-color', 'border-inline-end-color',
  'outline-color',
  'text-decoration-color',
  'text-emphasis-color',
  'caret-color',
  'column-rule-color',
  'accent-color',
  'fill',
  'stroke',
  'stop-color',
  'flood-color',
  'lighting-color',
]);
/**
 * Shadows carry offsets, blur and spread as well as colour. A focus ring appearing (spread 0 → 2px) or a hairline
 * shadow going (0 1px 2px → none) is feedback; an elevation lift (0 1px 2px → 0 8px 24px) or a sliding shadow is
 * movement. So a shadow passes when no offset, blur or spread changes by more than SHADOW_FEEDBACK_MAX_PX.
 */
export const SHADOW_PROPS: ReadonlySet<string> = new Set(['box-shadow', 'text-shadow']);
/** The ring-2 focus ring's width: the most any shadow length may change under reduced motion. */
export const SHADOW_FEEDBACK_MAX_PX = 2;
/** An opacity cue under reduced motion stays short: at most the 200ms layout token (MOTION_MS.layout). */
export const REDUCED_FADE_MAX_MS = 200;

export interface ShadowGeometry { readonly inset: boolean; readonly lengths: readonly number[] }
/** Functions a computed shadow may hold: colours only. Any other (calc, var, min, clamp, unresolved, ...) is unknown. */
const COLOUR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)$/i;
/** A px length or a bare zero; any other unit (rem, em, vw, ...) is unknown. */
const PX_LENGTH = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?px$/i;
const BARE_ZERO = /^[-+]?(?:0+\.?0*|\.0+)$/;

/**
 * A computed shadow list without its colours: each shadow's inset flag and [x, y, blur, spread] in px. Undefined when
 * the value is not plain px (another unit, a calc() or var(), an unresolved keyframe), so it can never pass as small.
 */
export function shadowGeometry(value: string): readonly ShadowGeometry[] | undefined {
  if (value.trim() === 'none') return [];
  let stripped = value;
  let unknown = false;
  // Colour functions, innermost first so color-mix(in srgb, rgb(...) 50%, ...) goes too.
  for (let previous = ''; previous !== stripped;) {
    previous = stripped;
    stripped = stripped.replace(/([a-z-]+)\([^()]*\)/gi, (_, name: string) => { if (!COLOUR_FUNCTION.test(name)) unknown = true; return ' '; });
  }
  if (unknown || /[()]/.test(stripped)) return undefined;
  const shadows: ShadowGeometry[] = [];
  for (const shadow of stripped.split(',')) {
    const tokens = shadow.replace(/#[0-9a-f]+/gi, ' ').split(/\s+/).filter(Boolean);
    const lengths: number[] = [];
    for (const token of tokens) {
      if (PX_LENGTH.test(token) || BARE_ZERO.test(token)) lengths.push(Number.parseFloat(token));
      else if (/^[-+.\d]/.test(token) || !/^[a-z]+$/i.test(token)) return undefined;
    }
    if (lengths.length < 2 || lengths.length > 4) return undefined;
    shadows.push({ inset: tokens.includes('inset'), lengths: [0, 1, 2, 3].map((index) => lengths[index] ?? 0) });
  }
  return shadows;
}

/**
 * The furthest any shadow length moves between two keyframes, padding the shorter list with zero shadows as CSS
 * interpolation does. A shadow that switches between inset and outset does not interpolate smoothly, and one whose
 * lengths are not plain px cannot be measured: both are Infinity.
 */
export function shadowShiftPx(from: string, to: string): number {
  const [a, b] = [shadowGeometry(from), shadowGeometry(to)];
  if (!a || !b) return Number.POSITIVE_INFINITY;
  let shift = 0;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const [left, right] = [a[index], b[index]];
    if (left && right && left.inset !== right.inset) return Number.POSITIVE_INFINITY;
    for (let part = 0; part < 4; part += 1) shift = Math.max(shift, Math.abs((left?.lengths[part] ?? 0) - (right?.lengths[part] ?? 0)));
  }
  return shift;
}

/** A shadow change is feedback when every keyframe names the shadow and no pair of them moves it past the ring width. */
const shadowIsFeedback = (record: MotionRecord, prop: string): boolean => {
  const values = record.frames.map((frame) => Object.entries(frame).find(([key]) => cssProperty(key) === prop)?.[1]);
  if (values.length < 2 || values.some((value) => value === undefined)) return false;
  const known = values as readonly string[];
  return known.every((from) => known.every((to) => shadowShiftPx(from, to) <= SHADOW_FEEDBACK_MAX_PX));
};

/** The properties of a record that reduced motion does not allow; empty when the record only fades or recolours. */
export function movingProps(record: MotionRecord): readonly string[] {
  return record.props.filter((prop) => {
    const name = cssProperty(prop);
    if (NON_SPATIAL_PROPS.has(name)) return false;
    if (SHADOW_PROPS.has(name)) return !shadowIsFeedback(record, name);
    return true;
  });
}
const moves = (record: MotionRecord): boolean => movingProps(record).length > 0;
const fades = (record: MotionRecord): boolean => record.props.some((prop) => cssProperty(prop) === 'opacity');

/** How long the record runs in all: delay plus every iteration. Infinite or unknown timing is Infinity. */
export function activeDurationMs(record: MotionRecord): number {
  if (record.duration < 0 || record.iterations < 0) return Number.POSITIVE_INFINITY;
  return record.duration * record.iterations + Math.max(0, record.delay);
}

const describeTiming = (record: MotionRecord): string => {
  const total = activeDurationMs(record);
  const iterations = record.iterations < 0 ? 'infinite' : String(record.iterations);
  return `${record.duration < 0 ? '?' : String(record.duration)}ms × ${iterations}${record.delay > 0 ? ` + ${String(record.delay)}ms delay` : ''} = ${Number.isFinite(total) ? `${String(total)}ms` : '∞'}`;
};
const describeRecord = (record: MotionRecord): string =>
  `${record.kind} ${record.name || '(waapi)'} [${record.props.join(', ')}] ${describeTiming(record)} on ${ownTarget(record)}${record.pseudo}`;

/** Records that move under reduced motion, described with the properties that fail. */
export function reducedMotionViolations(records: readonly MotionRecord[]): readonly string[] {
  return records.filter(moves).map((record) => `${describeRecord(record)} (not allowed: ${movingProps(record).join(', ')})`);
}

/** Opacity records whose total run (delay and every iteration) passes REDUCED_FADE_MAX_MS, or never ends. */
export function longReducedFades(records: readonly MotionRecord[]): readonly string[] {
  return records.filter((record) => fades(record) && activeDurationMs(record) > REDUCED_FADE_MAX_MS).map(describeRecord);
}

const TIER_DRAWER = /^aside\.rec-tiers-analysis(\.|$)/;

/**
 * The movement the flow drives, each matched by how it is built: the WAAPI ring pulse (scale), the pool row leave
 * keyframes and the rows' slide (transform), the Full reasoning chevron (rotate) and the Position tiers drawer's slide
 * in (translate). With motion allowed each must run and move, or the reduced-motion run proves nothing.
 */
export const MOVEMENT_MOTIONS: readonly { readonly name: string; readonly matches: (record: MotionRecord) => boolean }[] = [
  { name: 'turn pulse', matches: (record) => record.kind === 'waapi' && record.pseudo === '::after' && /draft-turn-banner|board-current-pick/.test(ownTarget(record)) },
  { name: 'pool row leave', matches: (record) => record.kind === 'animation' && record.name === 'draft-pool-row-leave' },
  { name: 'pool rows slide up', matches: (record) => record.kind === 'transition' && record.name === 'transform' && record.target.includes('draft-pool-rows') },
  { name: 'Full reasoning chevron', matches: (record) => record.kind === 'transition' && record.name === 'transform' && ownTarget(record).startsWith('svg') && record.target.includes('rec-details') },
  { name: 'tier drawer slide', matches: (record) => record.kind === 'animation' && TIER_DRAWER.test(ownTarget(record)) },
];

/** The opacity cues plan 010 keeps under reduced motion: the roster slot flash, the analysis subject fade and the tier drawer's fade in. */
export const KEPT_FADES: readonly { readonly name: string; readonly matches: (record: MotionRecord) => boolean }[] = [
  { name: 'roster slot flash', matches: (record) => record.kind === 'animation' && record.name === 'draft-roster-filled' },
  { name: 'analysis subject fade', matches: (record) => record.kind === 'waapi' && /^section\.rec-analysis/.test(ownTarget(record)) },
  { name: 'tier drawer fade', matches: (record) => record.kind === 'animation' && TIER_DRAWER.test(ownTarget(record)) && fades(record) },
];

/**
 * Drives the turn pulse, a pick landing, an analysis subject change, the Full reasoning chevron and the Position tiers
 * drawer opening; returns what moved.
 */
export async function recordMotions(browser: Browser, reducedMotion: 'reduce' | 'no-preference'): Promise<readonly MotionRecord[]> {
  const context = await gateContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion });
  try {
    await context.addInitScript(MOTION_RECORDER);
    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`${ORIGIN}/draft`);
    await activateStorage(page);
    await startMockUntilOnClock(page, 'Watch');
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
    // Position tiers: a tier row opens the analysis drawer, which slides in with motion and only fades without.
    await page.getByRole('tab', { name: 'Position tiers' }).click();
    await page.locator('.rec-tier-columns').waitFor({ timeout: 20_000 });
    await page.locator('.rec-tier-row:not([data-drafted="true"]) .rec-tier-identity').first().click();
    await page.locator('.rec-tiers-analysis').waitFor();
    await waitForAnimations(page);
    assertNoConsoleErrors(errors, `Motion (${reducedMotion})`);
    return await page.evaluate(() => (window as unknown as { __motionRecords: MotionRecord[] }).__motionRecords);
  } finally {
    await context.close();
  }
}

/**
 * Under prefers-reduced-motion (Playwright's CSS media emulation, not an injected flag) nothing moves: every recorded
 * animation or transition touches only NON_SPATIAL_PROPS (opacity, colours, visibility) or a shadow change within
 * SHADOW_FEEDBACK_MAX_PX, and each opacity cue that stays (roster slot flash, analysis fade, tier drawer fade) runs at most
 * REDUCED_FADE_MAX_MS in all. The same flow without the preference must show each movement, so the check cannot pass
 * by recording nothing.
 */
export async function checkReducedMotionMovement(browser: Browser): Promise<void> {
  const normal = await recordMotions(browser, 'no-preference');
  const silent = MOVEMENT_MOTIONS.filter((motion) => !normal.some((record) => motion.matches(record) && moves(record))).map((motion) => motion.name);
  assert(silent.length === 0, `Motion control: ${silent.join(', ')} did not move with motion allowed, so the reduced-motion check would prove nothing`);
  const reduced = await recordMotions(browser, 'reduce');
  const moving = reducedMotionViolations(reduced).slice(0, 6);
  assert(moving.length === 0, `Reduced motion still moves: ${moving.join('; ')}`);
  const longFades = longReducedFades(reduced).slice(0, 6);
  assert(longFades.length === 0, `Reduced motion fades must end within ${String(REDUCED_FADE_MAX_MS)}ms in all: ${longFades.join('; ')}`);
  const missing = KEPT_FADES.filter((fade) => !reduced.some(fade.matches)).map((fade) => fade.name);
  assert(missing.length === 0, `Reduced motion dropped opacity cues it keeps: ${missing.join(', ')}`);
}
