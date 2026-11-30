import { msg } from "gt-react";
import { m } from "~/i18n/messages";
import { toastManager } from "../ui/toast";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "~/rpc/atomRegistry";

export interface HistoryTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly name: string;
}
interface HistoryWindow {
  readonly key: string;
  readonly target: HistoryTarget;
  readonly window: Window;
  readonly container: HTMLElement | null;
}
export const historyWindowsAtom = Atom.make<readonly HistoryWindow[]>([]).pipe(Atom.keepAlive);

function syncAppearance(child: Document) {
  child.documentElement.className = document.documentElement.className;
  child.documentElement.style.cssText = document.documentElement.style.cssText;
  child.documentElement.lang = document.documentElement.lang;
  child.documentElement.dir = document.documentElement.dir;
  child.body.className = document.body.className;
  child.querySelectorAll("[data-history-style]").forEach((element) => element.remove());
  for (const source of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
    const clone = source.cloneNode(true) as HTMLElement;
    clone.dataset.historyStyle = "";
    child.head.append(clone);
  }
}

function attachWindow(entry: HistoryWindow) {
  const container = entry.window.document.getElementById("git-history-root");
  if (!container) {
    toastManager.add({
      type: "error",
      title: m(msg("Git history could not load. Update the desktop app and try again.")),
    });
    entry.window.close();
    appAtomRegistry.update(historyWindowsAtom, (windows) =>
      windows.filter((item) => item !== entry),
    );
    return;
  }
  entry.window.document.title = `${entry.target.name} · Git`;
  syncAppearance(entry.window.document);
  const observer = new MutationObserver(() => syncAppearance(entry.window.document));
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  observer.observe(document.documentElement, { attributes: true });
  entry.window.addEventListener(
    "pagehide",
    () => {
      observer.disconnect();
      entry.window.close();
      appAtomRegistry.update(historyWindowsAtom, (windows) =>
        windows.filter((item) => item.key !== entry.key),
      );
    },
    { once: true },
  );
  appAtomRegistry.update(historyWindowsAtom, (windows) =>
    windows.map((item) => (item === entry ? { ...entry, container } : item)),
  );
}

export function openGitHistoryWindow(target: HistoryTarget): boolean {
  const key = JSON.stringify([target.environmentId, target.cwd]);
  const existing = appAtomRegistry
    .get(historyWindowsAtom)
    .find((entry) => entry.key === key && !entry.window.closed);
  if (existing) {
    existing.window.focus();
    return true;
  }
  const child = window.open(
    new URL("/git-history.html", window.location.href),
    `git-history-${encodeURIComponent(key)}`,
    "popup,width=1280,height=820",
  );
  if (!child) return false;
  const entry = { key, target, window: child, container: null };
  appAtomRegistry.update(historyWindowsAtom, (windows) => [
    ...windows.filter((item) => !item.window.closed),
    entry,
  ]);
  child.addEventListener("load", () => attachWindow(entry), { once: true });
  return true;
}
