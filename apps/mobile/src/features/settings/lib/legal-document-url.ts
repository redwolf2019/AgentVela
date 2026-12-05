// The project has no website; the repository's security document is its published policy.
export const LEGAL_URL = "https://github.com/redwolf2019/AgentVela/blob/main/SECURITY.md";

function webDocumentIdentity(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;

    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.origin}${pathname}`;
  } catch {
    return null;
  }
}

const LEGAL_DOCUMENT_IDENTITY = webDocumentIdentity(LEGAL_URL);

export function isLegalDocumentUrl(value: string): boolean {
  return webDocumentIdentity(value) === LEGAL_DOCUMENT_IDENTITY;
}
