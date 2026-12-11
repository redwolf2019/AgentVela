import { describe, expect, it } from "vite-plus/test";
import { selectionAt, selectionKeyReducer, type Selection } from "@betteroffice/xlsx/headless";

import { coverMerges, extendSelection, lastCell, settleMerges } from "./sheet-cells";

describe("coverMerges", () => {
  it.each([false, true])("expands a long merge chain (reversed: %s)", (reversed) => {
    const count = 15_000;
    const merges = Array.from({ length: count }, (_, i) => ({
      top: i,
      bottom: i + 1,
      left: i % 2,
      right: i % 2,
    }));
    if (reversed) merges.reverse();
    const range = { top: count, bottom: count, left: 0, right: 1 };

    expect(coverMerges(range, merges)).toEqual({ ...range, top: 0 });
    expect(range.top).toBe(count);
  });

  it("revisits merges reached through expansion on every edge without including distant merges", () => {
    const merges = [
      { top: 1, bottom: 1, left: 0, right: 2 },
      { top: 1, bottom: 2, left: 3, right: 3 },
      { top: 3, bottom: 3, left: 3, right: 5 },
      { top: 2, bottom: 5, left: 2, right: 2 },
      { top: 6, bottom: 7, left: 6, right: 7 },
    ];
    const range = { top: 3, bottom: 3, left: 2, right: 3 };

    expect(coverMerges(range, merges)).toEqual({ top: 1, bottom: 5, left: 0, right: 5 });
    expect(coverMerges(range, [])).toEqual(range);
    expect(coverMerges({ top: 6, bottom: 6, left: 0, right: 0 }, merges)).toEqual({
      top: 6,
      bottom: 6,
      left: 0,
      right: 0,
    });
  });
});

describe("extendSelection", () => {
  it("leaves a merged cell after a drag or Shift+click inside it", () => {
    const cell = (row: number, col: number) => ({ row, col });
    const b1d1 = [{ top: 0, left: 1, bottom: 0, right: 3 }];
    const b1 = selectionAt(cell(0, 1));
    const dragged = extendSelection(b1, cell(0, 2), b1d1);
    expect(dragged).toEqual(b1);
    const press = (start: Selection, keys: readonly string[], shiftKey = true) =>
      keys.reduce((selection, key) => {
        const action = selectionKeyReducer(
          selection,
          { key, shiftKey, ctrlKey: false, metaKey: false },
          {
            rows: lastCell.row + 1,
            cols: lastCell.col + 1,
            rowsPerPage: 10,
          },
        );
        if (action.type !== "move") throw new Error(`expected a move for ${key}`);
        return settleMerges(selection, action.selection, b1d1);
      }, start);
    expect(press(dragged, ["ArrowLeft"], false)).toEqual(selectionAt(cell(0, 0)));
    expect(press(dragged, ["ArrowLeft"])).toEqual({ anchor: cell(0, 1), focus: cell(0, 0) });
    expect(extendSelection(b1, cell(0, 4), b1d1)).toEqual({
      anchor: cell(0, 1),
      focus: cell(0, 4),
    });
  });
});
