import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";

interface FloatingWindowProps {
  readonly open: boolean;
  readonly ariaLabel: string;
  readonly header: ReactNode;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly zIndex?: number | undefined;
  readonly onFocus?: (() => void) | undefined;
  /** New windows cascade slightly so a covered window's header stays reachable. */
  readonly initialOffset?: { readonly x: number; readonly y: number } | undefined;
}

interface DragState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly originX: number;
  readonly originY: number;
}

/**
 * A non-modal, draggable page window. Windows keep their own position and are stacked by the
 * caller's z-index; clicking one raises it without closing the window underneath.
 */
export function FloatingWindow({
  open,
  ariaLabel,
  header,
  children,
  className,
  zIndex = 60,
  onFocus,
  initialOffset,
}: FloatingWindowProps) {
  const [offset, setOffset] = useState({
    x: initialOffset?.x ?? 0,
    y: initialOffset?.y ?? 0,
  });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragState | null>(null);

  if (!open) return null;

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest("button, a, input, textarea, select, [role='tab'], [data-no-window-drag]")
    ) {
      return;
    }
    event.preventDefault();
    onFocus?.();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    };
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events have no active capture target.
    }
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    setOffset({
      x: drag.originX + event.clientX - drag.startX,
      y: drag.originY + event.clientY - drag.startY,
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Already released.
    }
  };

  return createPortal(
    <div className="pointer-events-none fixed inset-0" style={{ zIndex }}>
      <div
        role="dialog"
        aria-modal={false}
        aria-label={ariaLabel}
        data-floating-window="true"
        className={cn(
          "pointer-events-auto absolute left-1/2 top-1/2 flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-2xl ring-1 ring-black/5 outline-none dark:ring-white/10",
          dragging ? "cursor-grabbing select-none" : "cursor-default",
          className,
        )}
        style={{
          transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
        }}
        onPointerDownCapture={() => onFocus?.()}
      >
        <div
          data-floating-window-drag="true"
          className="shrink-0"
          onPointerDown={beginDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {header}
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
