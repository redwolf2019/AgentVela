import { createQuickReplies } from "@t3tools/client-runtime/state/quick-replies";
import type { EnvironmentId } from "@t3tools/contracts";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { uuidv4 } from "../lib/uuid";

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
export const quickReplies = createQuickReplies(
  connectionAtomRuntime,
  appAtomRegistry,
  deviceKeyFor,
);
