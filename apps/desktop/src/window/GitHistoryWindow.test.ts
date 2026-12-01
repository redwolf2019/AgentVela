import { describe, expect, it } from "vite-plus/test";
import { isGitHistoryWindow } from "./GitHistoryWindow.ts";

describe("Git history tool window boundary", () => {
  it.each(["agentvela", "agentvela-dev"])("opens Git history on the %s app origin", (scheme) => {
    const owner = `${scheme}://app/threads/one`;
    const history = `${scheme}://app/git-history.html`;
    expect(isGitHistoryWindow(history, owner, "git-history-one", history)).toBe(true);
    for (const other of [
      "agentvela://other",
      "agentvela://app:3000",
      `${scheme === "agentvela" ? "agentvela-dev" : "agentvela"}://app`,
    ]) {
      expect(
        isGitHistoryWindow(`${other}/git-history.html`, owner, "git-history-one", history),
      ).toBe(false);
      expect(isGitHistoryWindow(history, other, "git-history-one", history)).toBe(false);
    }
  });

  it("accepts only the same-origin static tool document with an explicit window name", () => {
    const owner = "http://localhost:3000/threads/one";
    const history = "http://localhost:3000/git-history.html";
    expect(isGitHistoryWindow(history, owner, "git-history-one", history)).toBe(true);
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
      expect(isGitHistoryWindow(url, owner, "git-history-one", history)).toBe(false);
    expect(isGitHistoryWindow(history, owner, "_blank", history)).toBe(false);
  });
});
