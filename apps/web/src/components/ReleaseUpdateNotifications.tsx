import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  ReleaseNotifications,
  type ReleaseCheckTarget,
} from "@t3tools/client-runtime/release-notifications";
import {
  UpdateReminderLedger,
  UPDATE_CHECK_INTERVAL_MS,
} from "@t3tools/client-runtime/update-checks";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useDesktopUpdateState } from "../state/desktopUpdate";
import { serverUpdateTargetsAtom } from "./releaseUpdateTargets";
import { toastManager } from "./ui/toast";

export function ReleaseUpdateNotifications() {
  return import.meta.env.DEV ? null : <DesktopReleaseNotices />;
}

function DesktopReleaseNotices() {
  const gt = useGT();
  const navigate = useNavigate();
  const state = useDesktopUpdateState();
  const servers = useAtomValue(serverUpdateTargetsAtom);
  const present = useEffectEvent(
    (group: "client" | "server", targets: readonly ReleaseCheckTarget[]) =>
      showReleaseToast(
        gt,
        group,
        targets,
        (group) =>
          void navigate({ to: group === "client" ? "/settings/about" : "/settings/connections" }),
      ),
  );
  const [controller] = useState(
    () =>
      new ReleaseNotifications(
        new UpdateReminderLedger({
          getItem: (key) => localStorage.getItem(key),
          setItem: (key, value) => localStorage.setItem(key, value),
        }),
        (group, targets) => present(group, targets),
        false,
      ),
  );
  const client = desktopReleaseTarget(state, window.desktopBridge);
  const targets = client ? [...servers, client] : [...servers];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles the polling resource with the connected targets and update feed
  useEffect(() => {
    controller.sync(targets);
  }, [controller, targets]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns release polling and desktop visibility listeners until unmount
  useEffect(() => {
    controller.setActive(true);
    const resume = () => controller.refreshNotices();
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.setActive(false);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [controller]);
  return null;
}

function desktopReleaseTarget(
  state: DesktopUpdateState | null,
  bridge: DesktopBridge | undefined,
): ReleaseCheckTarget | null {
  if (!state?.enabled || state.status === "downloading" || !bridge) return null;
  return {
    id: "client",
    group: "client",
    label: "AgentVela",
    currentVersion: state.currentVersion,
    latestVersion: state.availableVersion ?? state.downloadedVersion,
    source: state.effectiveReleaseBaseUrl ?? "",
    check: async (signal) => {
      let current = await bridge.getUpdateState();
      const checked = current.checkedAt ? Date.parse(current.checkedAt) : NaN;
      if (
        !signal.aborted &&
        current.enabled &&
        (!Number.isFinite(checked) || Date.now() - checked >= UPDATE_CHECK_INTERVAL_MS)
      )
        current = (await bridge.checkForUpdate()).state;
      if (current.status === "checking") return undefined;
      return current.enabled ? (current.availableVersion ?? current.downloadedVersion) : null;
    },
  };
}

function showReleaseToast(
  gt: ReturnType<typeof useGT>,
  group: "client" | "server",
  targets: readonly ReleaseCheckTarget[],
  open: (group: "client" | "server") => void,
) {
  if (document.visibilityState !== "visible" || !document.hasFocus()) return false;
  toastManager.add({
    type: "info",
    title:
      group === "client"
        ? gt("AgentVela {version} is available.", { version: targets[0]?.latestVersion ?? "" })
        : targets.length === 1
          ? gt("Server update available")
          : gt("Updates are available for {count} servers.", { count: targets.length }),
    description:
      group === "server"
        ? [
            targets
              .slice(0, 3)
              .map((target) => target.label)
              .join(", "),
            targets.some((target) => !target.canMaintain)
              ? gt("Contact an administrator to update servers you cannot manage.")
              : null,
          ]
            .filter(Boolean)
            .join("\n")
        : undefined,
    actionProps: {
      children: gt("View updates"),
      onClick: () => open(group),
    },
  });
  return true;
}
