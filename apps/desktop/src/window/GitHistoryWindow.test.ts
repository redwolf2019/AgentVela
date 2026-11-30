import { describe, expect, it } from "vite-plus/test";
import { isGitHistoryWindow } from "./GitHistoryWindow.ts";

describe("Git history tool window boundary", () => {
  it("accepts only the same-origin static tool document with an explicit window name", () => {
    const owner = "http://localhost:3000/threads/one";
    expect(
      isGitHistoryWindow("http://localhost:3000/git-history.html", owner, "git-history-one"),
    ).toBe(true);
    for (const url of [
      "about:blank",
      "file:///git-history.html",
      "javascript:alert(1)",
      "https://example.test/git-history.html",
      "http://localhost:3001/git-history.html",
      "http://localhost:3000/git-history.html?url=evil",
      "http://localhost:3000/git-history.html#evil",
      "http://localhost:3000/threads/one",
      "http://user:password@localhost:3000/git-history.html",
    ])
      expect(isGitHistoryWindow(url, owner, "git-history-one")).toBe(false);
    expect(isGitHistoryWindow("http://localhost:3000/git-history.html", owner, "_blank")).toBe(
      false,
    );
  });
});
