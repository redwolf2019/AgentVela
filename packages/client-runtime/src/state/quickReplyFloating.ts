import * as Schema from "effect/Schema";

export const QUICK_REPLY_BUTTON_MARGIN = 8;
export const QUICK_REPLY_DRAG_SLOP = 6;

export const QuickReplyFloatingPosition = Schema.Struct({
  horizontal: Schema.Literals(["left", "right"]),
  x: Schema.Finite,
  vertical: Schema.Literals(["top", "bottom"]),
  y: Schema.Finite,
});
export type QuickReplyFloatingPosition = typeof QuickReplyFloatingPosition.Type;

interface FloatingPoint {
  readonly left: number;
  readonly top: number;
}

interface FloatingSize {
  readonly width: number;
  readonly height: number;
}

interface FloatingInsets {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function resolveBounds(container: FloatingSize, button: FloatingSize, insets?: FloatingInsets) {
  const width = Math.max(0, finiteOr(container.width, 0));
  const height = Math.max(0, finiteOr(container.height, 0));
  const buttonWidth = Math.max(0, finiteOr(button.width, 0));
  const buttonHeight = Math.max(0, finiteOr(button.height, 0));
  const minLeft = Math.max(0, finiteOr(insets?.left, 0)) + QUICK_REPLY_BUTTON_MARGIN;
  const maxLeft = Math.max(
    minLeft,
    width - Math.max(0, finiteOr(insets?.right, 0)) - buttonWidth - QUICK_REPLY_BUTTON_MARGIN,
  );
  const minTop = Math.max(0, finiteOr(insets?.top, 0)) + QUICK_REPLY_BUTTON_MARGIN;
  const maxTop = Math.max(
    minTop,
    height - Math.max(0, finiteOr(insets?.bottom, 0)) - buttonHeight - QUICK_REPLY_BUTTON_MARGIN,
  );
  return { width, height, buttonWidth, buttonHeight, minLeft, maxLeft, minTop, maxTop };
}

export function clampQuickReplyFloatingPoint(
  point: FloatingPoint,
  container: FloatingSize,
  button: FloatingSize,
  insets?: FloatingInsets,
): FloatingPoint {
  const bounds = resolveBounds(container, button, insets);
  const rawLeft = Number.isFinite(point.left) ? Math.round(point.left) : bounds.minLeft;
  const rawTop = Number.isFinite(point.top) ? Math.round(point.top) : bounds.minTop;
  return {
    left: Math.max(bounds.minLeft, Math.min(bounds.maxLeft, rawLeft)),
    top: Math.max(bounds.minTop, Math.min(bounds.maxTop, rawTop)),
  };
}

export function toQuickReplyFloatingPosition(
  point: FloatingPoint,
  container: FloatingSize,
  button: FloatingSize,
  insets?: FloatingInsets,
): QuickReplyFloatingPosition {
  const bounds = resolveBounds(container, button, insets);
  const clamped = clampQuickReplyFloatingPoint(point, container, button, insets);
  const horizontal = clamped.left + bounds.buttonWidth / 2 >= bounds.width / 2 ? "right" : "left";
  const vertical = clamped.top + bounds.buttonHeight / 2 >= bounds.height / 2 ? "bottom" : "top";
  return {
    horizontal,
    x:
      horizontal === "right"
        ? Math.max(0, Math.round(bounds.width - bounds.buttonWidth - clamped.left))
        : Math.max(0, Math.round(clamped.left)),
    vertical,
    y:
      vertical === "bottom"
        ? Math.max(0, Math.round(bounds.height - bounds.buttonHeight - clamped.top))
        : Math.max(0, Math.round(clamped.top)),
  };
}

export function resolveQuickReplyFloatingPoint(
  position: QuickReplyFloatingPosition,
  container: FloatingSize,
  button: FloatingSize,
  insets?: FloatingInsets,
): FloatingPoint {
  const bounds = resolveBounds(container, button, insets);
  const left =
    position.horizontal === "right"
      ? bounds.width - bounds.buttonWidth - finiteOr(position.x, QUICK_REPLY_BUTTON_MARGIN)
      : finiteOr(position.x, QUICK_REPLY_BUTTON_MARGIN);
  const top =
    position.vertical === "bottom"
      ? bounds.height - bounds.buttonHeight - finiteOr(position.y, QUICK_REPLY_BUTTON_MARGIN)
      : finiteOr(position.y, QUICK_REPLY_BUTTON_MARGIN);
  return clampQuickReplyFloatingPoint({ left, top }, container, button, insets);
}
