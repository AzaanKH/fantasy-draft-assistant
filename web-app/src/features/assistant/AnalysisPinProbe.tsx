/**
 * Lets a pinned analysis (beside the cards, or the tier drawer) flow in the page when the window is too short to pin
 * it with room to read. Rendered as the pinned box's last child: assistant.css sizes this probe 1px wide while
 * --rec-pin-room is negative and 0 otherwise. In the stacked layout the probe is always 1px so suggestion cards
 * can reveal the analysis below the list. The box gets data-in-flow while the probe has width.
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
