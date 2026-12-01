import { UpdateReminderLedger } from "@t3tools/client-runtime/update-checks";
import type { ReleaseCheckTarget } from "@t3tools/client-runtime/release-notifications";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { resolveEffectiveReleaseBaseUrl } from "@t3tools/shared/releaseManifest";
import { defaultAndroidReleaseUpdater } from "./android-release-updater";

const reminderKey = (key: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key);

export function mobileUpdateReminderLedger() {
  return new UpdateReminderLedger({
    getItem: async (key) => SecureStore.getItemAsync(await reminderKey(key)),
    setItem: async (key, value) => SecureStore.setItemAsync(await reminderKey(key), value),
  });
}

export function mobileReleaseTarget(userMirrorUrl: string | null): ReleaseCheckTarget | null {
  const resolved = resolveEffectiveReleaseBaseUrl({ userMirrorUrl });
  if (!resolved.ok) return null;
  const state = defaultAndroidReleaseUpdater.getState();
  return {
    id: "client",
    group: "client",
    label: "AgentVela",
    currentVersion: state.currentVersion,
    latestVersion:
      defaultAndroidReleaseUpdater.getReleaseSource() === resolved.url
        ? state.availableVersion
        : null,
    source: resolved.url,
    check: async (signal) => {
      const next = await defaultAndroidReleaseUpdater.checkForUpdate({ userMirrorUrl, signal });
      return defaultAndroidReleaseUpdater.getReleaseSource() === resolved.url
        ? next.availableVersion
        : null;
    },
  };
}
