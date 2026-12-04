/**
 * Lets a pinned analysis (beside the cards, or the tier drawer) flow in the page when the window is too short to pin
 * it with room to read. Rendered as the pinned box's last child: assistant.css sizes this probe 1px wide while
 * --rec-pin-room is negative and 0 otherwise, and only where the box is pinned, so its resizes are exactly the
 * threshold crossings, whatever moved the room: the window, the sticky header, or the root font size (enlarged text,
 * page zoom, or the browser's default font, which changes neither the window nor any style attribute). The box gets
 * data-in-flow while the probe has width. Without layout (or ResizeObserver) the box stays pinned.
 */
export function AnalysisPinProbe(): React.ReactElement {
  return <span ref={observePinRoom} className="rec-pin-probe" aria-hidden="true" />;
}

function observePinRoom(probe: HTMLSpanElement | null): (() => void) | undefined {
  const box = probe?.parentElement;
  if (!probe || !box || typeof ResizeObserver === 'undefined') return undefined;
  const observer = new ResizeObserver(([entry]) => {
    box.toggleAttribute('data-in-flow', (entry?.contentRect.width ?? 0) > 0);
  });
  observer.observe(probe);
  return () => {
    observer.disconnect();
    box.removeAttribute('data-in-flow');
  };
}
