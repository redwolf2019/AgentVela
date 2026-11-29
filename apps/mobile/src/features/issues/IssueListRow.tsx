import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { useGT } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { SourceControlIcon } from "../projects/SourceControlIcon";
import { ListRowLabel } from "../pull-requests/PullRequestListRow";
import { PullRequestAvatar } from "../pull-requests/PullRequestPresentation";
import {
  selectedThreadRowColors,
  THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE,
  THREAD_LIST_V2_SIDEBAR_ROW_STYLE,
} from "../threads/thread-list-v2-row-appearance";
import { isPublicDefaultIssueHost } from "./issueListOptions";
import { issueStatus } from "./issuePresentation";

const ThemedSvg = withUniwind(Svg);
const LINEAR_MARK =
  "M1.225 61.523c-.222-.949.908-1.546 1.597-.857l36.512 36.512c.69.69.092 1.82-.857 1.597C20.15 94.612 5.388 79.85 1.225 61.523ZM.002 46.889a.99.99 0 0 0 .29.76l52.062 52.061a.99.99 0 0 0 .76.29c2.765-.169 5.47-.559 8.1-1.152.75-.169 1.014-1.084.47-1.63L2.784 38.32c-.545-.545-1.46-.28-1.63.47A50.229 50.229 0 0 0 .002 46.89ZM4.472 29.34a.99.99 0 0 0 .208 1.104l64.878 64.877a.99.99 0 0 0 1.104.208 50.293 50.293 0 0 0 5.807-3.132.99.99 0 0 0 .154-1.53L9.135 23.38a.99.99 0 0 0-1.53.154 50.29 50.29 0 0 0-3.132 5.807ZM12.293 18.229c-.309-.309-.334-.803-.045-1.13C21.376 6.626 34.637 0 49.45 0 76.869 0 99.1 22.231 99.1 49.65c0 14.813-6.626 28.074-17.099 37.202-.327.29-.821.264-1.13-.045L12.293 18.23Z";

function IssueTrackerGlyph(props: { readonly tracker: string; readonly colorClassName: string }) {
  const icon = sourceControlClients.find(props.tracker)?.icon ?? null;
  if (icon !== null) {
    return <SourceControlIcon icon={icon} size={13} colorClassName={props.colorClassName} />;
  }
  if (props.tracker.toLowerCase() === "linear") {
    return (
      <ThemedSvg
        width={13}
        height={13}
        viewBox="0 0 100 100"
        className={props.colorClassName}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Path fill="currentColor" d={LINEAR_MARK} />
      </ThemedSvg>
    );
  }
  return <SymbolView name="circle.dashed" size={13} tintColorClassName="accent-icon-muted" />;
}

export const IssueListRow = memo(function IssueListRow(props: {
  readonly item: EnvironmentIssueEntry;
  readonly onSelect: (item: EnvironmentIssueEntry) => void;
  readonly selected: boolean;
  readonly sidebar: boolean;
  readonly showHost?: boolean;
}) {
  const gt = useGT();
  const { item } = props;
  const foreground = props.selected
    ? selectedThreadRowColors.foregroundClassName
    : props.sidebar
      ? "text-drawer-foreground"
      : "text-foreground";
  const muted = props.selected
    ? selectedThreadRowColors.mutedForegroundClassName
    : props.sidebar
      ? "text-drawer-foreground-muted"
      : "text-foreground-muted";
  const status = issueStatus(item.state);
  return (
    <View style={props.sidebar ? THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: props.selected }}
        accessibilityLabel={[
          gt("Issue {key}", { key: item.displayKey }),
          item.title,
          status.label,
          gt("by {author}", { author: item.author?.login ?? gt("unknown author") }),
          item.labels.length ? item.labels.map((label) => label.name).join(", ") : null,
          item.commentCount
            ? gt("{count, plural, one {{count} comment} other {{count} comments}}", {
                count: item.commentCount,
              })
            : null,
        ]
          .filter(Boolean)
          .join(", ")}
        onPress={() => props.onSelect(item)}
        style={props.sidebar ? THREAD_LIST_V2_SIDEBAR_ROW_STYLE : undefined}
        className={cn(
          "flex-row gap-3 overflow-hidden",
          !props.sidebar && "px-4 active:bg-row-hover",
          props.sidebar && "bg-drawer",
          props.sidebar && !props.selected && "active:bg-thread-hover",
          props.selected && "bg-thread-selected",
        )}
      >
        <View className={cn("self-start", props.sidebar ? "pt-0.5" : "pt-2.5")}>
          <SymbolView name={status.icon} size={20} tintColorClassName={status.tint} />
        </View>
        <View
          className={cn(
            "min-w-0 flex-1 gap-1",
            !props.sidebar && "border-b border-border-subtle py-2.5",
          )}
        >
          <View className="flex-row items-center gap-1.5">
            <IssueTrackerGlyph tracker={item.tracker} colorClassName={muted} />
            <PullRequestAvatar actor={item.author} size={16} />
            <Text className={cn("min-w-0 flex-1 text-xs", muted)} numberOfLines={1}>
              {/* A Linear key already names its team; a git host's number needs the repository. */}
              {(props.showHost === true || !isPublicDefaultIssueHost(item.host)
                ? `${item.host} · `
                : "") +
                (item.displayKey.startsWith(`${item.scope}-`)
                  ? item.displayKey
                  : `${item.scope} ${item.displayKey}`)}
            </Text>
            <Text className={cn("text-2xs tabular-nums", muted)}>
              <RelativeTime timestamp={item.updatedAt} />
            </Text>
          </View>
          <Text
            className={cn("text-base leading-5 font-t3-medium", foreground)}
            numberOfLines={2}
            ellipsizeMode="tail"
          >
            {item.title}
          </Text>
          {item.labels.length > 0 || item.commentCount > 0 ? (
            <View className="flex-row items-center gap-1.5">
              <View className="min-w-0 flex-1 flex-row items-center gap-1">
                {item.labels.slice(0, 2).map((label) => (
                  <ListRowLabel key={label.name} label={label} textClassName={muted} />
                ))}
                {item.labels.length > 2 ? (
                  <Text className={cn("shrink-0 text-2xs", muted)}>+{item.labels.length - 2}</Text>
                ) : null}
              </View>
              {item.commentCount > 0 ? (
                <View className="shrink-0 flex-row items-center gap-1">
                  <SymbolView name="bubble.left" size={12} tintColorClassName="accent-icon-muted" />
                  <Text className={cn("text-2xs tabular-nums", muted)}>{item.commentCount}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
});
