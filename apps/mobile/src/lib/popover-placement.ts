import type { LayoutRectangle } from "react-native";
import type { EdgeInsets } from "react-native-safe-area-context";
import type { VerticalHinge } from "./layout";
import { deriveMenuHorizontalPlacement, deriveMenuVerticalPlacement } from "./menu-placement";

export function derivePopoverPlacement(input: {
  readonly anchor: LayoutRectangle;
  readonly overlay: LayoutRectangle;
  readonly insets: EdgeInsets;
  readonly keyboardHeight: number;
  readonly hinge: VerticalHinge | null;
}) {
  const { anchor, overlay, insets } = input;
  const area = {
    left: insets.left,
    top: insets.top,
    width: Math.max(0, overlay.width - insets.left - insets.right),
    height: Math.max(
      0,
      overlay.height - insets.top - Math.max(input.keyboardHeight, insets.bottom),
    ),
  };
  const local = { x: anchor.x - overlay.x - area.left, y: anchor.y - overlay.y - area.top };
  const horizontal = deriveMenuHorizontalPlacement({
    anchorX: local.x,
    anchorWidth: anchor.width,
    overlayWidth: area.width,
    desiredWidth: 320,
    margin: 12,
    centered: true,
    hinge: input.hinge && { x: input.hinge.x - overlay.x - area.left, width: input.hinge.width },
  });
  const vertical = deriveMenuVerticalPlacement({
    anchorY: local.y,
    anchorHeight: anchor.height,
    overlayHeight: area.height,
    keyboardInset: 0,
    gap: 8,
    margin: 12,
    minHeight: 96,
    preferAbove: true,
  });
  return {
    area,
    panel: { ...horizontal, ...vertical, maxHeight: Math.max(0, vertical.maxHeight) },
  };
}
