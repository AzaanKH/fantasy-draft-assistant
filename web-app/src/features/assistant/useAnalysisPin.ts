import * as React from 'react';

/**
 * Lets a pinned analysis (beside the cards, or the tier drawer) flow in the page when the window is too short to pin it
 * with room to read. assistant.css computes --rec-pin-room from the window, the sticky header and the root font size;
 * it is registered as a <length>, so it reads back in px. This sets data-in-flow while it is negative and re-reads it
 * when an input changes: a resize, or the root's style (DraftHeader writes its height there, and enlarged text sets the
 * root's font size there). Where it can't be read (no layout), the analysis stays pinned.
 */
export function useAnalysisPin<T extends HTMLElement>(): React.RefCallback<T> {
  return React.useCallback((element: T | null) => {
    if (!element) return undefined;
    const update = (): void => {
      element.toggleAttribute('data-in-flow', Number.parseFloat(getComputedStyle(element).getPropertyValue('--rec-pin-room')) < 0);
    };
    update();
    window.addEventListener('resize', update);
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => {
      window.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, []);
}
