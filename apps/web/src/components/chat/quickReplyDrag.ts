import {
  QUICK_REPLY_BUTTON_MARGIN,
  QUICK_REPLY_DRAG_SLOP,
  QuickReplyFloatingPosition,
  clampQuickReplyFloatingPoint,
  toQuickReplyFloatingPosition,
} from "@t3tools/client-runtime/state/quick-replies";
import * as Schema from "effect/Schema";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

export const QUICK_REPLIES_POSITION_KEY = "t3code:quick-replies-floating-position";
export const StoredQuickReplyPosition = Schema.NullOr(QuickReplyFloatingPosition);

interface DragCallbacks {
  readonly host: HTMLElement | null;
  readonly onDragStart: () => void;
  readonly onCommit: (position: QuickReplyFloatingPosition) => void;
}

interface ActiveQuickReplyDrag {
  readonly box: HTMLDivElement;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly startBox: DOMRect;
  readonly callbacks: DragCallbacks;
  moved: boolean;
  lastClamped: { readonly left: number; readonly top: number } | null;
}

interface DragWindowListeners {
  readonly move: (event: PointerEvent) => void;
  readonly up: (event: PointerEvent) => void;
  readonly cancel: (event: PointerEvent) => void;
  readonly blur: () => void;
}

function getDragBounds(host: HTMLElement | null) {
  if (host) {
    const rect = host.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }
  return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}

function applyDragTransform(
  box: HTMLDivElement,
  drag: ActiveQuickReplyDrag,
  clientX: number,
  clientY: number,
) {
  const bounds = getDragBounds(drag.callbacks.host);
  const clamped = clampQuickReplyFloatingPoint(
    {
      left: drag.startBox.left - bounds.left + (clientX - drag.startX),
      top: drag.startBox.top - bounds.top + (clientY - drag.startY),
    },
    { width: bounds.width, height: bounds.height },
    { width: drag.startBox.width, height: drag.startBox.height },
  );
  const dx = clamped.left - (drag.startBox.left - bounds.left);
  const dy = clamped.top - (drag.startBox.top - bounds.top);
  box.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  box.style.zIndex = "50";
  drag.lastClamped = clamped;
  return { clamped, bounds };
}

function activateQuickReplyDrag(
  box: HTMLDivElement,
  drag: ActiveQuickReplyDrag,
  event: PointerEvent,
) {
  if (
    Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < QUICK_REPLY_DRAG_SLOP
  ) {
    return false;
  }
  drag.moved = true;
  drag.callbacks.onDragStart();
  try {
    box.setPointerCapture(drag.pointerId);
  } catch {}
  document.body.style.userSelect = "none";
  document.body.style.cursor = "grabbing";
  return true;
}

function finishQuickReplyDrag(
  drag: ActiveQuickReplyDrag,
  commit: boolean,
  clientX?: number,
  clientY?: number,
) {
  const { box } = drag;
  document.body.style.removeProperty("user-select");
  document.body.style.removeProperty("cursor");
  try {
    if (box.hasPointerCapture(drag.pointerId)) box.releasePointerCapture(drag.pointerId);
  } catch {}
  const resolved =
    commit && clientX !== undefined && clientY !== undefined
      ? applyDragTransform(box, drag, clientX, clientY)
      : drag.lastClamped
        ? { clamped: drag.lastClamped, bounds: getDragBounds(drag.callbacks.host) }
        : null;
  box.style.removeProperty("transform");
  box.style.removeProperty("z-index");
  if (commit && resolved) {
    drag.callbacks.onCommit(
      toQuickReplyFloatingPosition(
        resolved.clamped,
        { width: resolved.bounds.width, height: resolved.bounds.height },
        { width: drag.startBox.width, height: drag.startBox.height },
      ),
    );
  }
}

function bindDragWindowListeners(listeners: DragWindowListeners) {
  window.addEventListener("pointermove", listeners.move);
  window.addEventListener("pointerup", listeners.up);
  window.addEventListener("pointercancel", listeners.cancel);
  window.addEventListener("blur", listeners.blur);
}

function unbindDragWindowListeners(listeners: DragWindowListeners) {
  window.removeEventListener("pointermove", listeners.move);
  window.removeEventListener("pointerup", listeners.up);
  window.removeEventListener("pointercancel", listeners.cancel);
  window.removeEventListener("blur", listeners.blur);
}

function createWindowListeners(
  getActive: () => ActiveQuickReplyDrag | null,
  onFirstMove: () => void,
  stop: (commit: boolean, clientX?: number, clientY?: number) => void,
): DragWindowListeners {
  return {
    move(event: PointerEvent) {
      const drag = getActive();
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
        stop(drag.moved, event.clientX, event.clientY);
        return;
      }
      if (!drag.moved) {
        if (!activateQuickReplyDrag(drag.box, drag, event)) return;
        onFirstMove();
      }
      applyDragTransform(drag.box, drag, event.clientX, event.clientY);
    },
    up: (event: PointerEvent) => {
      const drag = getActive();
      if (drag && event.pointerId === drag.pointerId) {
        stop(drag.moved, event.clientX, event.clientY);
      }
    },
    cancel: (event: PointerEvent) => {
      if (getActive()?.pointerId === event.pointerId) stop(false);
    },
    blur: () => {
      const drag = getActive();
      if (drag) stop(drag.moved);
    },
  };
}

function createSuppressedClickGuard() {
  let suppressed = false;
  let timer: number | null = null;
  const clear = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    suppressed = false;
  };
  return {
    clear,
    arm: () => {
      suppressed = true;
    },
    scheduleReset: () => {
      timer = window.setTimeout(clear, 0);
    },
    consume: () => {
      if (!suppressed) return false;
      clear();
      return true;
    },
  };
}

export function createQuickReplyDrag() {
  let active: ActiveQuickReplyDrag | null = null;
  const clickGuard = createSuppressedClickGuard();

  const stop = (commit: boolean, clientX?: number, clientY?: number) => {
    const drag = active;
    if (!drag) return;
    active = null;
    unbindDragWindowListeners(listeners);
    if (drag.moved) clickGuard.scheduleReset();
    finishQuickReplyDrag(drag, commit, clientX, clientY);
  };
  const listeners = createWindowListeners(() => active, clickGuard.arm, stop);

  return {
    cancel: () => {
      clickGuard.clear();
      stop(false);
    },
    begin(event: ReactPointerEvent<HTMLDivElement>, box: HTMLDivElement, callbacks: DragCallbacks) {
      const target = event.target;
      if (event.button !== 0 || active || !(target instanceof Node) || !box.contains(target)) {
        return;
      }
      clickGuard.clear();
      active = {
        box,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startBox: box.getBoundingClientRect(),
        callbacks,
        moved: false,
        lastClamped: null,
      };
      bindDragWindowListeners(listeners);
    },
    clearSuppressedClick: clickGuard.clear,
    consumeSuppressedClick: clickGuard.consume,
  };
}

function clampEdgeOffset(offset: number): string {
  const clamped = Math.max(0, Math.round(offset));
  return `max(${QUICK_REPLY_BUTTON_MARGIN}px, min(${clamped}px, calc(100% - 2.5rem)))`;
}

export function quickReplyFloatingStyle(position: QuickReplyFloatingPosition): CSSProperties {
  return {
    ...(position.horizontal === "left"
      ? { left: clampEdgeOffset(position.x) }
      : { right: clampEdgeOffset(position.x) }),
    ...(position.vertical === "top"
      ? { top: clampEdgeOffset(position.y) }
      : { bottom: clampEdgeOffset(position.y) }),
  };
}
