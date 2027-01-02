import { describe, expect, it } from "vite-plus/test";

import {
  formatFileChangeLine,
  formatWorkspaceRelativePath,
  parseInlineThoughtTokens,
  safeExternalWebUrl,
} from "./threadWorkItemInspector.logic";

describe("ThreadWorkItemInspector helpers", () => {
  it("formats workspace-relative paths and multi-file change lines", () => {
    expect(formatWorkspaceRelativePath("/repo/src/app.ts", "/repo")).toBe("src/app.ts");
    expect(formatWorkspaceRelativePath("/other/a.ts", "/repo")).toBe("/other/a.ts");
    expect(
      formatFileChangeLine(
        {
          operation: "rename",
          oldPath: "/repo/a.ts",
          path: "/repo/b.ts",
          fileType: "typescript",
        },
        "/repo",
      ),
    ).toBe("rename a.ts → b.ts (typescript)");
  });

  it("allows only http and https web search URLs", () => {
    expect(safeExternalWebUrl("https://example.com/docs")).toBe("https://example.com/docs");
    expect(safeExternalWebUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalWebUrl("file:///etc/passwd")).toBeNull();
  });

  it("parses inline bold, italic, and code tokens for thought previews", () => {
    expect(parseInlineThoughtTokens("Check **Plan** with `rg` and *care*")).toMatchObject([
      { kind: "text", text: "Check " },
      { kind: "bold", text: "Plan" },
      { kind: "text", text: " with " },
      { kind: "code", text: "rg" },
      { kind: "text", text: " and " },
      { kind: "italic", text: "care" },
    ]);
  });
});
