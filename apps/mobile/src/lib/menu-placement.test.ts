import { describe, expect, it } from "vite-plus/test";

import { deriveMenuHorizontalPlacement, deriveMenuVerticalPlacement } from "./menu-placement";

const base = { gap: 6, margin: 12, minHeight: 110 };

describe("deriveMenuVerticalPlacement", () => {
  it.each([
    {
      name: "context details prefer the available space above even when there is more below",
      input: {
        anchorY: 400,
        anchorHeight: 44,
        overlayHeight: 1000,
        keyboardInset: 0,
        preferAbove: true,
      },
      expected: { maxHeight: 382, bottom: 606 },
    },
    {
      name: "anchor taller than the keyboard-free area stays on screen",
      input: { anchorY: -100, anchorHeight: 1000, overlayHeight: 800, keyboardInset: 300 },
      expected: { maxHeight: 476, top: 12 },
    },
    {
      name: "room below opens down",
      input: { anchorY: 100, anchorHeight: 40, overlayHeight: 800, keyboardInset: 300 },
      expected: { maxHeight: 342, top: 146 },
    },
    {
      name: "room above opens up",
      input: { anchorY: 400, anchorHeight: 40, overlayHeight: 800, keyboardInset: 300 },
      expected: { maxHeight: 382, bottom: 406 },
    },
  ])("$name", ({ input, expected }) => {
    expect(deriveMenuVerticalPlacement({ ...base, ...input })).toEqual(expected);
  });
});

it.each([
  {
    anchorX: 280,
    anchorWidth: 200,
    overlayWidth: 800,
    desiredWidth: 320,
    hinge: null,
    expected: { left: 220, width: 320 },
  },
  {
    anchorX: 50,
    anchorWidth: 100,
    overlayWidth: 200,
    desiredWidth: 320,
    hinge: null,
    expected: { left: 12, width: 176 },
  },
  {
    anchorX: 600,
    anchorWidth: 200,
    overlayWidth: 1000,
    desiredWidth: 320,
    hinge: { x: 480, width: 40 },
    expected: { left: 540, width: 320 },
  },
])("centers details within the available window and hinge bounds", ({ expected, ...input }) => {
  expect(deriveMenuHorizontalPlacement({ ...input, margin: 12, centered: true })).toEqual(expected);
});
