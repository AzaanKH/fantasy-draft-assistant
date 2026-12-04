import * as React from 'react';
import { ContentVisibility } from '@/lib/content-visibility';
import { cn } from '@/lib/utils';

/** Mirrors --motion-* in design-tokens.css (generated from docs/design-system/tokens.json). */
const MOTION_EASE = [0.22, 1, 0.36, 1] as const;
export const MOTION_EASE_CSS = `cubic-bezier(${MOTION_EASE.join(', ')})`;
/** Every UI transition stays at or under 200ms; only the 600ms turn pulse is longer (useTurnStartPulse). */
export const MOTION_MS = { feedback: 150, content: 180, layout: 200, exit: 100 } as const;

export function getReducedMotionPreference(): boolean {
  return isMotionDisabled() || (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function isMotionDisabled(): boolean {
  return typeof document !== 'undefined' &&
    document.documentElement.hasAttribute('data-visual-test');
}

function subscribeToReducedMotion(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  mediaQuery.addEventListener('change', listener);
  return () => { mediaQuery.removeEventListener('change', listener); };
}

export function usePrefersReducedMotion(): boolean {
  return React.useSyncExternalStore(
    subscribeToReducedMotion,
    getReducedMotionPreference,
    () => false
  );
}

/** The analysis subject crossfade: inside the 120-150ms band, shorter than a content transition. */
export const SUBJECT_FADE_MS = 140;

/**
 * A short opacity fade when `subjectKey` changes, never on mount. Opacity only, on the element that is already
 * there: no remount, so focus and the element's height are untouched. Opacity only, so it still runs under reduced motion.
 */
export function useSubjectFade(ref: React.RefObject<HTMLElement | null>, subjectKey: string): void {
  const previous = React.useRef(subjectKey);
  React.useLayoutEffect(() => {
    if (previous.current === subjectKey) return;
    previous.current = subjectKey;
    const element = ref.current;
    if (isMotionDisabled() || !element || typeof element.animate !== 'function') return;
    const animation = element.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: SUBJECT_FADE_MS, easing: MOTION_EASE_CSS });
    return () => { animation.cancel(); };
  }, [ref, subjectKey]);
}

/**
 * Plays `keyframes` on the element that is already there whenever `motionKey` changes, never on mount: no remount, so
 * focus survives the swap. The caller owns reduced motion: pass opacity-only keyframes then. Visual fixtures skip it.
 */
export function useChangeAnimation(
  element: React.RefObject<HTMLElement | null>,
  motionKey: React.Key,
  keyframes: Keyframe[],
  duration: number
): void {
  const previousKey = React.useRef(motionKey);

  React.useLayoutEffect(() => {
    const changed = !Object.is(previousKey.current, motionKey);
    previousKey.current = motionKey;
    const node = element.current;
    if (!changed || isMotionDisabled() || !node || typeof node.animate !== 'function') return;

    const animation = node.animate(keyframes, {
      duration,
      easing: MOTION_EASE_CSS,
    });
    return () => { animation.cancel(); };
  }, [duration, element, keyframes, motionKey]);
}

export const FADE_KEYFRAMES: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];

/** Update in place so focus and actions always belong to the current player. */
export function MotionFade({ motionKey, children, className }: {
  readonly motionKey: React.Key;
  readonly children: React.ReactNode;
  readonly className?: string;
}): React.ReactElement {
  const element = React.useRef<HTMLDivElement>(null);
  // Opacity only, so it still runs under reduced motion.
  useChangeAnimation(element, motionKey, FADE_KEYFRAMES, MOTION_MS.feedback);
  return <div ref={element} className={className} data-motion="recommendation-fade">{children}</div>;
}

export function MotionExpandable({
  open,
  children,
  className,
}: {
  readonly open: boolean;
  readonly children: React.ReactNode;
  readonly className?: string;
}): React.ReactElement {
  const reduceMotion = usePrefersReducedMotion();
  const container = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    if (container.current) container.current.inert = !open;
  }, [open]);

  return (
    <div
      ref={container}
      className={cn('motion-expandable-grid', className)}
      data-state={open ? 'open' : 'closed'}
      data-reduced-motion={reduceMotion ? 'true' : 'false'}
      aria-hidden={!open}
    >
      <div className="motion-expandable-content">
        {/* Collapsed content stays mounted but unseen; controls inside must not count as showing anything. */}
        <ContentVisibility visible={open}>{children}</ContentVisibility>
      </div>
    </div>
  );
}
