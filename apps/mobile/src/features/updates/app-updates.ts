import { AppState, Platform } from "react-native";
import type { ReleaseNotifications } from "@t3tools/client-runtime/release-notifications";

export function isAppUpdateCheckAvailable(platform: string = Platform.OS): boolean {
  return (
    (platform === "android" || platform === "ios") && !(typeof __DEV__ !== "undefined" && __DEV__)
  );
}

export function installAppUpdateChecks(controller: ReleaseNotifications): () => void {
  controller.setActive(AppState.currentState === "active");
  const subscription = AppState.addEventListener("change", (state) => {
    controller.setActive(state === "active");
  });
  return () => {
    subscription.remove();
    controller.setActive(false);
  };
}
