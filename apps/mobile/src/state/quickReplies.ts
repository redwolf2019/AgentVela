import {
  QuickReplyFloatingPosition,
  createQuickReplies,
} from "@t3tools/client-runtime/state/quick-replies";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { uuidv4 } from "../lib/uuid";

const FLOATING_POSITION_KEY = "agentvela.quick-replies.floating-position";
const decodePosition = Schema.decodeUnknownSync(Schema.fromJsonString(QuickReplyFloatingPosition));
const encodePosition = Schema.encodeUnknownSync(Schema.fromJsonString(QuickReplyFloatingPosition));

async function deviceKeyFor(id: EnvironmentId) {
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, id);
  const key = "agentvela.quick-replies." + digest;
  const existing = SecureStore.getItem(key);
  if (existing) return existing;
  const value = uuidv4();
  SecureStore.setItem(key, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return value;
}

function readStoredFloatingPosition(): QuickReplyFloatingPosition | null {
  try {
    const raw = SecureStore.getItem(FLOATING_POSITION_KEY);
    return raw ? decodePosition(raw) : null;
  } catch {
    return null;
  }
}

function createFloatingPositionStore() {
  let cached: QuickReplyFloatingPosition | null | undefined;
  const listeners = new Set<() => void>();

  return {
    position(): QuickReplyFloatingPosition | null {
      if (cached === undefined) cached = readStoredFloatingPosition();
      return cached;
    },
    subscribePosition(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setPosition(next: QuickReplyFloatingPosition | null) {
      cached = next;
      try {
        if (next === null) {
          void SecureStore.deleteItemAsync(FLOATING_POSITION_KEY).catch(() => {});
        } else {
          SecureStore.setItem(FLOATING_POSITION_KEY, encodePosition(next), {
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
          });
        }
      } catch {}
      for (const listener of listeners) listener();
    },
  };
}

export const quickReplies = {
  ...createQuickReplies(connectionAtomRuntime, appAtomRegistry, deviceKeyFor),
  ...createFloatingPositionStore(),
};
