import { describe, expect, it } from "vite-plus/test";
import {
  QUICK_REPLY_BUTTON_MARGIN,
  clampQuickReplyFloatingPoint,
  resolveQuickReplyFloatingPoint,
  toQuickReplyFloatingPosition,
} from "./quickReplyFloating.ts";

const container = { width: 800, height: 600 };
const button = { width: 32, height: 32 };

describe("quickReplyFloating", () => {
  it.each([
    {
      name: "top-left",
      point: { left: 24, top: 36 },
      expected: { horizontal: "left", x: 24, vertical: "top", y: 36 },
    },
    {
      name: "top-right",
      point: { left: 740, top: 20 },
      expected: { horizontal: "right", x: 28, vertical: "top", y: 20 },
    },
    {
      name: "bottom-left",
      point: { left: 16, top: 530 },
      expected: { horizontal: "left", x: 16, vertical: "bottom", y: 38 },
    },
    {
      name: "bottom-right",
      point: { left: 744, top: 540 },
      expected: { horizontal: "right", x: 24, vertical: "bottom", y: 28 },
    },
  ])("anchors to the nearest edge ($name) and round-trips", ({ point, expected }) => {
    const position = toQuickReplyFloatingPosition(point, container, button);
    expect(position).toEqual(expected);
    expect(resolveQuickReplyFloatingPoint(position, container, button)).toEqual(point);
  });

  it("preserves chosen edge offset on resize and clamps when container shrinks or insets grow", () => {
    const position = toQuickReplyFloatingPosition({ left: 744, top: 540 }, container, button);
    expect(resolveQuickReplyFloatingPoint(position, { width: 1000, height: 900 }, button)).toEqual({
      left: 1000 - button.width - position.x,
      top: 900 - button.height - position.y,
    });

    expect(
      resolveQuickReplyFloatingPoint(
        position,
        { width: 400, height: 500 },
        { width: 44, height: 44 },
        { top: 44, right: 30, bottom: 300, left: 12 },
      ),
    ).toEqual({
      left: 400 - 30 - 44 - QUICK_REPLY_BUTTON_MARGIN,
      top: 500 - 300 - 44 - QUICK_REPLY_BUTTON_MARGIN,
    });

    // When header + keyboard leave less room than button + 2*margin, minTop wins.
    expect(
      resolveQuickReplyFloatingPoint(
        position,
        { width: 400, height: 400 },
        { width: 44, height: 44 },
        { top: 44, right: 12, bottom: 300, left: 12 },
      ),
    ).toEqual({
      left: 400 - 44 - position.x,
      top: 44 + QUICK_REPLY_BUTTON_MARGIN,
    });
  });

  it("guards non-finite inputs and containers smaller than the button plus margins", () => {
    expect(
      clampQuickReplyFloatingPoint(
        { left: Number.NaN, top: Number.POSITIVE_INFINITY },
        container,
        button,
        { top: 44, left: 12 },
      ),
    ).toEqual({
      left: 12 + QUICK_REPLY_BUTTON_MARGIN,
      top: 44 + QUICK_REPLY_BUTTON_MARGIN,
    });

    expect(
      clampQuickReplyFloatingPoint(
        { left: 200, top: 200 },
        { width: 24, height: 24 },
        { width: 44, height: 44 },
        { top: 10, left: 6 },
      ),
    ).toEqual({
      left: 6 + QUICK_REPLY_BUTTON_MARGIN,
      top: 10 + QUICK_REPLY_BUTTON_MARGIN,
    });
  });
});
