import { expect, it, vi } from "vite-plus/test";
import { cachedTranslation, saveTranslation } from "./translationCache";

it("renews only the retranslated passage and releases expired entries", () => {
  vi.useFakeTimers();
  try {
    saveTranslation("first", "old");
    saveTranslation("second", "other");
    vi.advanceTimersByTime(15 * 60_000);
    saveTranslation("first", "new");
    vi.advanceTimersByTime(15 * 60_000);
    expect(cachedTranslation("first")).toBe("new");
    expect(cachedTranslation("second")).toBe("");
    vi.advanceTimersByTime(15 * 60_000);
    expect(cachedTranslation("first")).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
