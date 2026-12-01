import { expect, it, vi } from "vite-plus/test";
import { AppState } from "react-native";
import { ReleaseNotifications } from "@t3tools/client-runtime/release-notifications";
import {
  UpdateReminderLedger,
  UPDATE_CHECK_INTERVAL_MS,
} from "@t3tools/client-runtime/update-checks";
import { installAppUpdateChecks, isAppUpdateCheckAvailable } from "./app-updates";

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  AppState: { currentState: "active", addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));

it("checks iOS and Android release builds", () => {
  expect(isAppUpdateCheckAvailable("android")).toBe(true);
  expect(isAppUpdateCheckAvailable("ios")).toBe(true);
  expect(isAppUpdateCheckAvailable("web")).toBe(false);
});

it("pauses native checks in the background and performs one overdue check on activation", async () => {
  vi.useFakeTimers();
  try {
    let listener: ((state: string) => void) | undefined;
    const remove = vi.fn();
    vi.mocked(AppState.addEventListener).mockImplementation((_event, visit) => {
      listener = visit as (state: string) => void;
      return { remove };
    });
    const check = vi.fn(async () => null);
    const controller = new ReleaseNotifications(
      new UpdateReminderLedger({ getItem: () => null, setItem: () => {} }),
      () => true,
      false,
    );
    controller.sync([
      {
        id: "client",
        group: "client",
        label: "App",
        currentVersion: "1.0.0",
        latestVersion: null,
        source: "default",
        check,
      },
    ]);
    const dispose = installAppUpdateChecks(controller);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(check).toHaveBeenCalledOnce();
    listener?.("background");
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledOnce();
    listener?.("active");
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(2);
    dispose();
    expect(remove).toHaveBeenCalledOnce();
    const stopAgain = installAppUpdateChecks(controller);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(3);
    stopAgain();
    controller.setActive(false);
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});
