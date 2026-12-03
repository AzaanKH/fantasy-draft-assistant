// @vitest-environment jsdom
import { act, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MotionFade, useSubjectFade } from './motion';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

function renderFade(player: string): void {
  act(() => {
    root.render(<MotionFade motionKey={player}><span>{player}</span></MotionFade>);
  });
}

/** jsdom has no Web Animations API, so record calls instead. */
function stubAnimate(): ReturnType<typeof vi.fn> {
  const animate = vi.fn(() => ({ cancel: () => undefined }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  return animate;
}

function removeAnimate(): void {
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
}

function stubReducedMotion(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

it('keeps the opacity fade when the user prefers reduced motion', () => {
  stubReducedMotion();
  const animate = stubAnimate();
  try {
    renderFade('Bijan');
    renderFade('Chase');
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]?.[0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  } finally {
    removeAnimate();
  }
});

it('runs no fade in visual fixtures', () => {
  stubReducedMotion();
  document.documentElement.setAttribute('data-visual-test', '');
  const animate = stubAnimate();
  try {
    renderFade('Bijan');
    renderFade('Chase');
    expect(animate).not.toHaveBeenCalled();
  } finally {
    document.documentElement.removeAttribute('data-visual-test');
    removeAnimate();
  }
});

function SubjectFade({ subject }: { readonly subject: string }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useSubjectFade(ref, subject);
  return <div ref={ref}>{subject}</div>;
}

it('keeps the analysis subject fade under reduced motion', () => {
  stubReducedMotion();
  const animate = stubAnimate();
  try {
    act(() => { root.render(<SubjectFade subject="Bijan" />); });
    act(() => { root.render(<SubjectFade subject="Chase" />); });
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]?.[0]).toEqual([{ opacity: 0.25 }, { opacity: 1 }]);
  } finally {
    removeAnimate();
  }
});
