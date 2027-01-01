import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useFocusReturn } from './dialog';

/** Dragged this far down, or flicked this fast (px per ms), the sheet closes. */
const DISMISS_DISTANCE = 110;
const DISMISS_VELOCITY = 0.5;
/** A finger held still this long (ms) before lifting has changed its mind: the flick no longer counts. */
const FLICK_EXPIRES = 80;

/** A phone's bottom sheet. Its bar follows the finger down and closes past the threshold; the body scrolls. */
export function BottomSheet({ open, title, closeLabel, onClose, children }: {
  readonly open: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const contentRef = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ readonly pointerId: number; readonly startY: number; lastY: number; lastAt: number; velocity: number } | null>(null);
  const returnFocus = useFocusReturn();
  // The closing sheet slides out with what it showed, not with what the page moved on to.
  const shown = React.useRef(children);
  React.useLayoutEffect(() => { if (open) shown.current = children; }, [children, open]);
  const moveTo = (offset: number | null): void => {
    const content = contentRef.current;
    if (!content) return;
    content.toggleAttribute('data-dragging', offset !== null);
    content.style.transform = offset === null ? '' : `translateY(${String(Math.max(0, offset))}px)`;
  };
  const endDrag = (event: React.PointerEvent): void => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    drag.current = null;
    const distance = active.lastY - active.startY;
    const flicked = active.velocity > DISMISS_VELOCITY && distance > 20 && event.timeStamp - active.lastAt < FLICK_EXPIRES;
    if (event.type === 'pointerup' && (distance > DISMISS_DISTANCE || flicked)) onClose();
    else moveTo(null);
  };
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay fixed inset-0 z-50 bg-black/60" />
        <DialogPrimitive.Content ref={contentRef} className="bottom-sheet" aria-describedby={undefined} tabIndex={-1}
          onOpenAutoFocus={(event) => {
            returnFocus.onOpen();
            event.preventDefault();
            contentRef.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={returnFocus.onClose}>
          <div className="bottom-sheet-bar"
            onPointerDown={(event) => {
              if (event.target instanceof Element && event.target.closest('button')) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { pointerId: event.pointerId, startY: event.clientY, lastY: event.clientY, lastAt: event.timeStamp, velocity: 0 };
            }}
            onPointerMove={(event) => {
              const active = drag.current;
              if (!active || active.pointerId !== event.pointerId) return;
              active.velocity = (event.clientY - active.lastY) / Math.max(1, event.timeStamp - active.lastAt);
              active.lastY = event.clientY;
              active.lastAt = event.timeStamp;
              moveTo(event.clientY - active.startY);
            }}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}>
            <DialogPrimitive.Title className="bottom-sheet-title">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="bottom-sheet-close" aria-label={closeLabel}><X className="size-5" aria-hidden="true" /></DialogPrimitive.Close>
          </div>
          <div className="bottom-sheet-body">{open ? children : shown.current}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
