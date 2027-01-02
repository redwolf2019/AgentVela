// Must stay first: the render counter and behavior probe wrap the DevTools hook before any React commit.
import "./src/features/development/render-counter-entry";
import "./src/features/development/behavior-probe-entry";
// Crash reporting loads preferences, which can load GT and capture Hermes's Intl constructors.
import "./src/i18n/intl-polyfills";
import "./src/features/files/text-decoder-polyfill";
// Pin the splash screen and start storage/connection startup before evaluating App's UI graph.
import { MinimalFailureView } from "./src/components/MinimalFailureView";
import { waitForEarlyStartup } from "./src/startup";
import { registerRootComponent } from "expo";
import * as SplashScreen from "expo-splash-screen";
import { createElement, useEffect, useState, type ComponentType } from "react";
import { LogBox } from "react-native";

if (process.env.EXPO_PUBLIC_SHOWCASE === "1") {
  LogBox.ignoreAllLogs();
}

let loadedApp: ComponentType | null = null;
let loadAppPromise: Promise<ComponentType> | null = null;

function loadApp(): ComponentType {
  if (loadedApp !== null) return loadedApp;
  require("react-native-gesture-handler");
  const { featureFlags } = require("react-native-screens") as typeof import("react-native-screens");
  // Enables iOS FormSheet sizing for nested native stacks in non-fitToContents sheets.
  featureFlags.experiment.synchronousScreenUpdatesEnabled = true;
  loadedApp = (require("./src/App") as typeof import("./src/App")).default;
  return loadedApp;
}

function startAppLoad(): Promise<ComponentType> {
  loadAppPromise ??= waitForEarlyStartup().then(loadApp);
  return loadAppPromise;
}

void startAppLoad().catch(() => {});

function hideSplashSafely() {
  try {
    SplashScreen.hide();
  } catch {
    // Ignore native splash errors so fallback UI still mounts.
  }
}

function LaunchRoot() {
  const [App, setApp] = useState<ComponentType | null>(() => loadedApp);
  const [loadError, setLoadError] = useState<unknown>(null);
  useEffect(() => {
    if (App !== null || loadError !== null) return;
    let active = true;
    void startAppLoad().then(
      (resolved) => {
        if (active) setApp(() => resolved);
      },
      (error: unknown) => {
        hideSplashSafely();
        if (active) setLoadError(error);
      },
    );
    return () => {
      active = false;
    };
  }, [App, loadError]);
  if (loadError !== null) {
    const detail =
      loadError instanceof Error ? loadError.message : String(loadError ?? "Unknown error");
    return createElement(MinimalFailureView, {
      title: "AgentVela failed to start",
      detail,
      actionLabel: "Try again",
      onRetry: () => {
        if (loadedApp === null) loadAppPromise = null;
        setLoadError(null);
      },
    });
  }
  return App === null ? null : createElement(App);
}

registerRootComponent(LaunchRoot);
