import { use, useState } from "react";
import { View } from "react-native";
import { useHomeRouteVisible } from "../home/home-route-visibility";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react-native";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useHardwareBack } from "../../lib/backHandler";
import { createUsageView } from "./usageState";
import { UsageControls, UsageEnvironments } from "./UsageControls";
import { UsageSummary, UsageNotices, DailyReport } from "./UsageSummary";
import { UsageBreakdown } from "./UsageBreakdown";
import { UsageChart } from "./UsageChart";

function UsageBody() {
  const workspace = useWorkspaceTabs();
  const [view] = useState(createUsageView);
  const summary = useAtomValue(view.summary);
  const rows = useAtomValue(view.rows);
  const metric = useAtomValue(view.metric);
  return (
    <ScreenScrollView contentContainerStyle={{ paddingBottom: workspace?.bottomClearance ?? 0 }}>
      <View className="w-full max-w-5xl self-center gap-6 px-4 py-5">
        <Text textRole="footnote" className="text-foreground-muted">
          <T>Daily ccusage totals from the selected environments, using each host’s local dates.</T>
        </Text>
        <UsageControls view={view} />
        <UsageEnvironments view={view} />
        <UsageSummary view={view} />
        <UsageNotices view={view} />
        {summary.providers.length || summary.totals.totalTokens > 0 ? (
          <UsageChart periods={summary.periods} metric={metric} />
        ) : summary.available && summary.selected === summary.ready ? (
          <Text textRole="body" className="py-5 text-center text-foreground-muted">
            <T>No dated usage records in this time range.</T>
          </Text>
        ) : null}
        <UsageBreakdown
          providers={summary.providers}
          environments={new Map(rows.map((row) => [row.id, row.label]))}
        />
        <DailyReport view={view} />
      </View>
    </ScreenScrollView>
  );
}

export function UsageScreen() {
  const gt = useGT();
  const activity = use(NativeWorkspaceTabActivityContext);
  const homeVisible = useHomeRouteVisible();
  const workspace = useWorkspaceTabs();
  const selectTab = useSelectWorkspaceTab();
  const visible = !activity?.headerOnly && homeVisible && workspace?.state.selectedTab === "usage";
  const back = () => selectTab(workspace?.state.previousTab ?? "threads");
  useHardwareBack(visible, () => {
    back();
    return true;
  });
  return (
    <View className="flex-1 bg-screen">
      <AppBar title={gt("Usage")} guardBack onBack={back} />
      <ScreenContent>{visible ? <UsageBody /> : null}</ScreenContent>
    </View>
  );
}
