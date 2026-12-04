import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  KEPT_FADES,
  MOTION_RECORDER,
  MOVEMENT_MOTIONS,
  type MotionRecord,
  activeDurationMs,
  longReducedFades,
  movingProps,
  reducedMotionViolations,
  shadowGeometry,
  shadowNeedsTargetContext,
  shadowShiftPx,
} from './motion.js';

const record = (overrides: Partial<MotionRecord>): MotionRecord => ({
  kind: 'transition', name: '', target: 'div.x', pseudo: '', props: [], frames: [], duration: 150, iterations: 1, delay: 0, ...overrides,
});
const transition = (prop: string, from: string, to: string, overrides: Partial<MotionRecord> = {}): MotionRecord =>
  record({ name: prop, props: [prop], frames: [{ [prop.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())]: from }, { [prop.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())]: to }], ...overrides });

describe('reduced motion allow-list', () => {
  it('lets hover, press and focus colour transitions through', () => {
    const feedback = [
      transition('background-color', 'rgba(0, 0, 0, 0)', 'rgb(240, 242, 245)'),
      transition('color', 'rgb(20, 20, 20)', 'rgb(0, 0, 0)'),
      transition('border-top-color', 'rgb(1, 2, 3)', 'rgb(4, 5, 6)'),
      transition('outline-color', 'rgb(1, 2, 3)', 'rgb(4, 5, 6)'),
      transition('fill', 'rgb(1, 2, 3)', 'rgb(4, 5, 6)'),
      record({ kind: 'animation', name: 'dialog-fade-in', props: ['opacity'], frames: [{ opacity: '0' }, { opacity: '1' }], duration: 180 }),
      record({ kind: 'waapi', props: ['opacity', 'backgroundColor'], frames: [{ opacity: '0.25', backgroundColor: 'red' }, { opacity: '1', backgroundColor: 'blue' }] }),
    ];
    expect(reducedMotionViolations(feedback)).toEqual([]);
  });

  it('fails anything not on the list: clip-path, background-position, geometry and transforms', () => {
    const swap = record({
      kind: 'animation', name: 'call-swap', props: ['opacity', 'clipPath', 'backgroundPositionX', 'backgroundPositionY'],
      frames: [{ opacity: '0', clipPath: 'inset(0 100% 0 0)', backgroundPositionX: '0%' }, { opacity: '1', clipPath: 'inset(0)', backgroundPositionX: '100%' }],
    });
    expect(movingProps(swap)).toEqual(['clipPath', 'backgroundPositionX', 'backgroundPositionY']);
    for (const prop of ['clip-path', 'background-position', 'min-height', 'max-width', 'padding-top', 'transform', 'translate', 'filter', 'border-top-width', 'outline-offset', '--tw-gradient-from'])
      expect(movingProps(record({ props: [prop] })), prop).toEqual([prop]);
    for (const prop of ['minHeight', 'maxWidth', 'paddingLeft'])
      expect(movingProps(record({ kind: 'waapi', props: [prop] })), prop).toEqual([prop]);
    expect(movingProps(record({ kind: 'animation', props: ['unknown'] }))).toEqual(['unknown']);
    expect(reducedMotionViolations([swap])[0]).toContain('not allowed: clipPath, backgroundPositionX, backgroundPositionY');
  });

  it('allows a shadow change no wider than the focus ring, and fails a lift or a slide', () => {
    const ring = 'rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0.05) 0px 1px 2px 0px';
    const focused = 'rgb(0, 102, 106) 0px 0px 0px 2px, rgba(0, 0, 0, 0.05) 0px 1px 2px 0px';
    expect(movingProps(transition('box-shadow', ring, focused)), 'focus ring appears').toEqual([]);
    expect(movingProps(transition('box-shadow', focused, ring)), 'focus ring goes').toEqual([]);
    expect(movingProps(transition('box-shadow', 'rgba(0, 0, 0, 0.05) 0px 1px 2px 0px', 'none')), 'hairline shadow goes').toEqual([]);
    expect(movingProps(transition('box-shadow', 'rgb(0, 0, 0) 0px 0px 0px 2px', 'rgb(37, 99, 235) 0px 0px 0px 2px')), 'recolour').toEqual([]);
    expect(movingProps(transition('box-shadow', 'rgb(0, 0, 0) 0px 1px 2px 0px', 'rgb(0, 0, 0) 0px 8px 24px 0px')), 'elevation lift').toEqual(['box-shadow']);
    expect(movingProps(transition('text-shadow', 'rgb(0, 0, 0) -16px 0px 0px', 'rgb(0, 0, 0) 0px 0px 0px')), 'sliding shadow').toEqual(['text-shadow']);
    expect(movingProps(transition('box-shadow', 'rgb(0, 0, 0) 0px 0px 0px 2px inset', 'rgb(0, 0, 0) 0px 0px 0px 2px')), 'inset flip').toEqual(['box-shadow']);
    expect(movingProps(record({ props: ['box-shadow'] })), 'unknown keyframes').toEqual(['box-shadow']);
    expect(shadowGeometry('color-mix(in srgb, rgb(1, 2, 3) 50%, transparent) 0px 2px 4px inset, #fff 1px 1px 0px 3px'))
      .toEqual([{ inset: true, lengths: [0, 2, 4, 0] }, { inset: false, lengths: [1, 1, 0, 3] }]);
    expect(shadowShiftPx('none', 'rgb(0, 0, 0) 0px 8px 24px 0px')).toBe(24);
  });

  it('fails a shadow it cannot measure in px: other units, functions and unresolved keyframes', () => {
    const zero = 'rgb(0, 0, 0) 0px 0px 0px 0px';
    const unmeasurable = {
      rem: 'rgb(0, 0, 0) 0px 2rem 0px 0px',
      em: 'rgb(0, 0, 0) 0px 0.1em 0px 0px',
      calc: 'rgb(0, 0, 0) 0px calc(40px) 0px 0px',
      var: 'rgb(0, 0, 0) 0px var(--x) 0px 0px',
      min: 'rgb(0, 0, 0) 0px min(1px, 40px) 0px 0px',
      'mixed-unit list': 'rgb(0, 0, 0) 0px 0px 0px 2px, rgb(0, 0, 0) 0px 1rem 0px 0px',
      'unitless length': 'rgb(0, 0, 0) 0 2 0 0',
      unresolved: 'unresolved(0px var(--missing) 0px red)',
      'no lengths': 'inherit',
    };
    for (const [name, value] of Object.entries(unmeasurable)) {
      expect(shadowGeometry(value), name).toBeUndefined();
      expect(shadowShiftPx(zero, value), name).toBe(Number.POSITIVE_INFINITY);
      expect(movingProps(transition('box-shadow', zero, value)), name).toEqual(['box-shadow']);
      expect(movingProps(record({ kind: 'waapi', props: ['textShadow'], frames: [{ textShadow: value }, { textShadow: zero }] })), name).toEqual(['textShadow']);
    }
    // Plain px, bare zeros and colour keywords still measure.
    expect(shadowGeometry('0 0 0 2px red, inset 0 1px currentcolor')).toEqual([{ inset: false, lengths: [0, 0, 0, 2] }, { inset: true, lengths: [0, 1, 0, 0] }]);
  });
});

describe('shadow values the probe cannot resolve as the target would', () => {
  it('fails closed on units that depend on the target: lh, %, container units and font metrics', () => {
    for (const value of ['0 0.05lh 0 red', '0 1rlh 0 red', '0 10% 0 red', '0 2cqi 0 red', '0 1cqh 0 red', '0 1ex 0 red', '0 1ch 0 red', '0 1cap 0 red', '0 1ic 0 red', 'calc(1px + 1lh) 0 red']) {
      expect(shadowNeedsTargetContext(value), value).toBe(true);
    }
  });

  it('fails closed on every CSS-wide keyword, alone or in a list', () => {
    for (const keyword of ['inherit', 'initial', 'unset', 'revert', 'revert-layer', 'INHERIT']) {
      expect(shadowNeedsTargetContext(keyword), keyword).toBe(true);
      expect(shadowNeedsTargetContext(`0 0 0 2px red, ${keyword}`), `list with ${keyword}`).toBe(true);
    }
  });

  it('fails closed on attr(), alone or inside calc(), whatever its case', () => {
    for (const value of ['0 attr(data-offset px, 0) 0 red', '0 calc(attr(data-offset px, 0) + 1px) 0 red', '0 calc(2 * ATTR(data-offset px)) 0 red', '0 0 0 2px red, 0 attr(data-y px) 0 red']) {
      expect(shadowNeedsTargetContext(value), value).toBe(true);
    }
  });

  it('fails closed on the other functions that read the target: sibling-index(), if(), inherit(), custom functions', () => {
    for (const value of ['0 calc(sibling-index() * 4px) 0 red', '0 calc(sibling-count() * 1px) 0 red', '0 if(style(--lifted: 1): 8px; else: 0px) 0 red', '0 inherit(--y, 0px) 0 red', '0 container-progress(width from 0px to 100px) 0 red', '0 --lift(2) 0 red']) {
      expect(shadowNeedsTargetContext(value), value).toBe(true);
    }
  });

  it('resolves the units the probe shares with the target, and ignores % and angles inside colours', () => {
    const safe = [
      '0 0 0 2px red',
      '0 0 0 0.125rem red',
      '0 0.1em 0 red',
      '0 1vw 1svh 1dvmax red',
      '0 1pt 1mm 1in red',
      '1e1px 0 red',
      'inset 0 1px #1e3a8a',
      '0 0 0 calc(2px + 0px) oklch(62.3% 0.214 259.815)',
      '0 1px 2px rgb(0 0 0 / 5%)',
      '0 0 0 2px color-mix(in oklab, oklch(70% 0.1 250deg) 50%, transparent)',
      '0 0 0 2px light-dark(hsl(210 40% 50%), rgb(0 0 0 / 10%))',
      '0 env(safe-area-inset-top, 0px) 0 red',
      'none',
    ];
    for (const value of safe) expect(shadowNeedsTargetContext(value), value).toBe(false);
  });

  it('runs the same check in the recorder, so the page marks these values unresolved', () => {
    const start = MOTION_RECORDER.indexOf('const cssWide');
    const end = MOTION_RECORDER.indexOf('const shadowName');
    expect(start).toBeGreaterThan(0);
    expect(MOTION_RECORDER).toContain('needsTargetContext(value)) return unresolved');
    const inPage = runInNewContext(`${MOTION_RECORDER.slice(start, end)}; needsTargetContext`) as (value: string) => boolean;
    for (const value of ['0 0.05lh 0 red', '0 10% 0 red', '0 2cqi 0 red', 'inherit', 'revert-layer', '0 attr(data-offset px, 0) 0 red', '0 calc(attr(data-offset px, 0) + 1px) 0 red', '0 calc(sibling-index() * 4px) 0 red', '0 --lift(2) 0 red', '0 env(safe-area-inset-top, 0px) 0 red', '0 0 0 0.125rem red', '0 1px 2px rgb(0 0 0 / 5%)', '0 0.1em 0 oklch(62.3% 0.2 259)']) {
      expect(inPage(value), value).toBe(shadowNeedsTargetContext(value));
    }
  });
});

describe('reduced fade length', () => {
  it('caps the whole run: every iteration plus the delay, and never an infinite one', () => {
    expect(activeDurationMs(record({ duration: 140, iterations: 3 }))).toBe(420);
    expect(activeDurationMs(record({ duration: 140, delay: 80 }))).toBe(220);
    expect(activeDurationMs(record({ duration: 140, iterations: -1 }))).toBe(Number.POSITIVE_INFINITY);
    expect(activeDurationMs(record({ duration: -1 }))).toBe(Number.POSITIVE_INFINITY);
    const fade = { kind: 'animation', name: 'dialog-fade-in', props: ['opacity'] } as const;
    expect(longReducedFades([record({ ...fade, duration: 180 })])).toEqual([]);
    expect(longReducedFades([record({ ...fade, duration: 140, iterations: 3 })])[0]).toContain('140ms × 3 = 420ms');
    expect(longReducedFades([record({ ...fade, duration: 140, iterations: -1 })])[0]).toContain('= ∞');
    expect(longReducedFades([transition('background-color', 'red', 'blue', { duration: 400 })]), 'colour feedback is not a fade').toEqual([]);
  });
});

describe('Position tiers drawer', () => {
  const drawer = (name: string, props: readonly string[]): MotionRecord =>
    record({ kind: 'animation', name, target: 'aside.rec-tiers-analysis < div.rec-tiers-layout', props, duration: 180 });
  const slide = drawer('rec-drawer-in', ['opacity', 'transform']);
  const fade = drawer('dialog-fade-in', ['opacity']);
  const tierFade = KEPT_FADES.find((cue) => cue.name === 'tier drawer fade');
  const tierSlide = MOVEMENT_MOTIONS.find((motion) => motion.name === 'tier drawer slide');

  it('is a movement control with motion allowed and a kept fade without', () => {
    expect(tierSlide?.matches(slide)).toBe(true);
    expect(tierFade?.matches(fade)).toBe(true);
    expect(tierFade?.matches(drawer('rec-drawer-in', ['transform']))).toBe(false);
    expect(tierFade?.matches(record({ kind: 'animation', target: 'button.rec-tiers-analysis-close', props: ['opacity'] }))).toBe(false);
  });

  it('fails the slide under reduced motion and passes the fade', () => {
    expect(reducedMotionViolations([slide])[0]).toContain('not allowed: transform');
    expect(reducedMotionViolations([fade])).toEqual([]);
  });
});
