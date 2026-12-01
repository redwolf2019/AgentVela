import { useAtomValue } from "@effect/atom-react";
import {
  ReleaseNotifications,
  type ReleaseCheckTarget,
} from "@t3tools/client-runtime/release-notifications";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CLI_RELEASES_PAGE_URL } from "@t3tools/shared/cliRelease";
import { Toast } from "../../components/ui/Toast";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { mobilePreferencesAtom } from "../../state/preferences";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { openSettings } from "../settings/settings-navigation";
import { installAppUpdateChecks, isAppUpdateCheckAvailable } from "./app-updates";
import { mobileReleaseTarget, mobileUpdateReminderLedger } from "./release-update-targets";
import { serverUpdateTargetsAtom } from "./server-update-targets";

type Notice = {
  readonly shownAt: number;
  readonly group: "client" | "server";
  readonly message: string;
  readonly description?: string;
  readonly open: () => void;
};

function useReleaseTargets() {
  const servers = useAtomValue(serverUpdateTargetsAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences)) return [...servers];
  const client = mobileReleaseTarget(preferences.value.updateMirrorUrl ?? null);
  return client ? [...servers, client] : [...servers];
}

function UpdateNotice({
  notice,
  dismiss,
}: {
  readonly notice: Notice;
  readonly dismiss: () => void;
}) {
  const expire = useEffectEvent(dismiss);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the native toast's visible countdown until unmount
  useEffect(() => {
    const timer = setTimeout(expire, 8_000);
    return () => clearTimeout(timer);
  }, []);
  const gt = useGT();
  return (
    <Toast
      message={notice.message}
      description={notice.description}
      onDismiss={dismiss}
      action={{
        label: gt("View updates"),
        onPress: () => {
          dismiss();
          notice.open();
        },
      }}
    />
  );
}

function useReleaseController(show: (notice: Notice) => void) {
  const gt = useGT();
  const present = useEffectEvent(
    (group: "client" | "server", targets: readonly ReleaseCheckTarget[]) => {
      show(releaseNotice(gt, group, targets));
      return true;
    },
  );
  const [controller] = useState(
    () =>
      new ReleaseNotifications(
        mobileUpdateReminderLedger(),
        (group, targets) => present(group, targets),
        false,
      ),
  );
  const targets = useReleaseTargets();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles the polling resource with authorized connected targets
  useEffect(() => {
    controller.sync(targets);
  }, [controller, targets]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds polling to native AppState for this host's lifetime
  useEffect(() => installAppUpdateChecks(controller), [controller]);
}

export function ReleaseUpdateNotifications() {
  return isAppUpdateCheckAvailable() ? <UpdateNotices /> : null;
}

function UpdateNotices() {
  const [notices, setNotices] = useState<readonly Notice[]>([]);
  const insets = useSafeAreaInsets();
  useReleaseController((notice) =>
    setNotices((current) => [...current.filter((entry) => entry.group !== notice.group), notice]),
  );
  return notices.length > 0 ? (
    <OverlayPortal>
      <View
        pointerEvents="box-none"
        className="absolute inset-x-3 items-center gap-2"
        style={{ top: insets.top + 12 }}
      >
        {notices.map((notice) => (
          <View key={`${notice.group}:${notice.shownAt}`} className="w-full max-w-160">
            <UpdateNotice
              notice={notice}
              dismiss={() => setNotices((current) => current.filter((entry) => entry !== notice))}
            />
          </View>
        ))}
      </View>
    </OverlayPortal>
  ) : null;
}

function releaseNotice(
  gt: ReturnType<typeof useGT>,
  group: "client" | "server",
  targets: readonly ReleaseCheckTarget[],
): Notice {
  const version = targets[0]?.latestVersion ?? "";
  return {
    shownAt: Date.now(),
    group,
    message:
      group === "server"
        ? targets.length === 1
          ? gt("Server update available")
          : gt("Updates are available for {count} servers.", { count: targets.length })
        : Platform.OS === "ios"
          ? gt("Project version {version} is available. Rebuild the iOS app to update.", {
              version,
            })
          : gt("AgentVela {version} is available.", { version }),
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
    open: () => {
      if (group === "client" && Platform.OS === "ios") {
        void tryOpenExternalUrl(`${CLI_RELEASES_PAGE_URL}/tag/v${version}`);
        return;
      }
      whenRootNavigationReady(() =>
        openSettings(
          rootNavigationRef,
          group === "client" ? "SettingsAbout" : "SettingsEnvironments",
        ),
      );
    },
  };
}
