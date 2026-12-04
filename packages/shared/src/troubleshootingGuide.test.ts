// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import {
  T3_CONNECT_TROUBLESHOOTING_SECTIONS,
  t3ConnectTroubleshootingUrl,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

const guide = NodeFS.readFileSync(
  new URL("../../../docs/user/t3-connect-troubleshooting.md", import.meta.url),
  "utf8",
);

const githubAnchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s/g, "-");

const guideAnchors = guide
  .split("\n")
  .filter((line) => line.startsWith("## "))
  .map((line) => githubAnchor(line.slice(3).trim()));

describe("t3ConnectTroubleshootingUrl", () => {
  it.each(T3_CONNECT_TROUBLESHOOTING_SECTIONS)("links to an existing heading: %s", (section) => {
    expect(guideAnchors).toContain(section);
  });

  it("links to the top of the guide without a section", () => {
    expect(t3ConnectTroubleshootingUrl(null)).toMatch(/t3-connect-troubleshooting\.md$/);
  });
});
