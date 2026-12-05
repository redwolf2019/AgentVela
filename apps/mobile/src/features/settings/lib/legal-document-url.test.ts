import { describe, expect, it } from "vite-plus/test";

import { isLegalDocumentUrl, LEGAL_URL } from "./legal-document-url";

describe("isLegalDocumentUrl", () => {
  it.each([LEGAL_URL, `${LEGAL_URL}#reporting`])(
    "keeps the legal document in the app: %s",
    (url) => {
      expect(isLegalDocumentUrl(url)).toBe(true);
    },
  );

  it.each([
    "https://example.com/legal",
    "https://github.com/redwolf2019/AgentVela/blob/main/README.md",
    "javascript:alert(1)",
  ])("rejects a URL outside the legal-document allowlist: %s", (url) => {
    expect(isLegalDocumentUrl(url)).toBe(false);
  });
});
