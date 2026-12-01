import { expect, it } from "vite-plus/test";
import { derivePopoverPlacement } from "./popover-placement";

it("keeps context details centered above a keyboard and inside safe areas", () => {
  const result = derivePopoverPlacement({
    anchor: { x: 12, y: 402, width: 376, height: 44 },
    overlay: { x: 0, y: 0, width: 400, height: 800 },
    insets: { top: 44, bottom: 34, left: 0, right: 0 },
    keyboardHeight: 300,
    hinge: null,
  });
  expect(result.area).toEqual({ left: 0, top: 44, width: 400, height: 456 });
  expect(result.panel).toEqual({ left: 40, width: 320, maxHeight: 338, bottom: 106 });
});

it.each([
  { width: 280, height: 220, keyboardHeight: 0, anchorY: 60 },
  { width: 400, height: 800, keyboardHeight: 500, anchorY: 180 },
])(
  "keeps narrow or short panels scrollable within the usable area",
  ({ width, height, keyboardHeight, anchorY }) => {
    const { area, panel } = derivePopoverPlacement({
      anchor: { x: 12, y: anchorY, width: width - 24, height: 44 },
      overlay: { x: 0, y: 0, width, height },
      insets: { top: 44, bottom: 34, left: 0, right: 0 },
      keyboardHeight,
      hinge: null,
    });
    expect(panel.left).toBeGreaterThanOrEqual(12);
    expect(panel.left + panel.width).toBeLessThanOrEqual(area.width - 12);
    expect(panel.maxHeight).toBeGreaterThan(0);
    const top = "top" in panel ? panel.top! : area.height - panel.bottom! - panel.maxHeight;
    expect(top).toBeGreaterThanOrEqual(12);
    expect(top + panel.maxHeight).toBeLessThanOrEqual(area.height - 12);
  },
);
