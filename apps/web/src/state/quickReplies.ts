import { createQuickReplies } from "@t3tools/client-runtime/state/quick-replies";
import type { EnvironmentId } from "@t3tools/contracts";
import { connectionAtomRuntime } from "../connection/runtime";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";

function deviceKeyFor(id: EnvironmentId) {
  return new Promise<string>((resolve, reject) => {
    const open = indexedDB.open("agentvela-quick-reply-keys", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("keys", "readwrite");
      const store = tx.objectStore("keys");
      const get = store.get(id);
      let key: string;
      get.onsuccess = () => {
        key = get.result ?? randomUUID();
        if (!get.result) store.add(key, id);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(key);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
export const quickReplies = createQuickReplies(
  connectionAtomRuntime,
  appAtomRegistry,
  deviceKeyFor,
);
