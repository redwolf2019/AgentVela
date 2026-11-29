import { msg, useMessages } from "gt-react-native";
import { Platform } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";

const LIST_PAGE_TABS = ["pullRequests", "issues"] as const;
export type WorkspaceListTab = (typeof LIST_PAGE_TABS)[number];

export function isWorkspaceListTab(value: unknown): value is WorkspaceListTab {
  return LIST_PAGE_TABS.some((tab) => tab === value);
}

const TITLES: Readonly<Record<WorkspaceListTab, string>> = {
  pullRequests: msg("Pull requests"),
  issues: msg("Issues", { $context: "screen title, list of issues" }),
};

export function WorkspaceListPageTitle(props: { readonly tab: WorkspaceListTab }) {
  const messages = useMessages();
  const { scale } = useAndroidControlSizing();
  return (
    <Text
      allowFontScaling={Platform.OS === "ios"}
      maxFontSizeMultiplier={1.4}
      numberOfLines={1}
      className="font-t3-bold text-foreground"
      style={{ fontSize: 20 * scale, letterSpacing: -0.4 * scale }}
    >
      {messages(TITLES[props.tab])}
    </Text>
  );
}
