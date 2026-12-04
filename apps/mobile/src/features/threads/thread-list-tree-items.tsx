import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import type { ThreadListTreeEnvironmentItem, ThreadListTreeFolderItem } from "./threadListTree";
import { useToggleThreadListTreeNode } from "./useThreadListTree";

const CONNECTION_PHASE_LABEL: Record<EnvironmentConnectionPhase, string> = {
  available: msg("Available", { $context: "connection status" }),
  connected: msg("Connected", { $context: "connection status" }),
  connecting: msg("Connecting..."),
  reconnecting: msg("Reconnecting..."),
  offline: msg("Offline", { $context: "connection status" }),
  error: msg("Connection failed"),
  unsupported: msg("Client not supported"),
};

type Pane = "screen" | "sidebar";

function TreeDisclosure(props: {
  readonly pane: Pane;
  readonly expanded: boolean;
  readonly count: number;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const sidebarPane = props.pane === "sidebar";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.expanded ? gt("Collapses this group.") : gt("Expands this group.")}
      accessibilityState={{ expanded: props.expanded }}
      className={cn("flex-row items-center gap-2", sidebarPane ? "px-3" : "px-5", props.className)}
      onPress={props.onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {props.children}
      <View className="flex-1" />
      <Text
        className={cn(
          "text-xs tabular-nums",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-tertiary",
        )}
      >
        {props.count}
      </Text>
      <SymbolView
        name="chevron.down"
        size={10}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
        type="monochrome"
        style={{ transform: [{ rotate: props.expanded ? "180deg" : "0deg" }] }}
      />
    </Pressable>
  );
}

function EnvironmentHeader(props: {
  readonly item: ThreadListTreeEnvironmentItem;
  readonly pane: Pane;
  readonly onToggle: (key: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = props;
  const sidebarPane = props.pane === "sidebar";
  return (
    <TreeDisclosure
      pane={props.pane}
      expanded={item.expanded}
      count={item.count}
      accessibilityLabel={gt(
        "{label}, {status}, {count, plural, one {{count} active thread} other {{count} active threads}}",
        {
          label: item.label,
          status: m(CONNECTION_PHASE_LABEL[item.connectionState]),
          count: item.count,
        },
      )}
      onPress={() => props.onToggle(item.toggleKey)}
      className="mb-1 mt-4"
    >
      {item.machine ? (
        <EnvironmentMachineSymbol
          kind={item.machine}
          size={12}
          tintColorClassName={sidebarPane ? "accent-drawer-foreground-muted" : "accent-icon-muted"}
        />
      ) : null}
      <Text
        numberOfLines={1}
        className={cn(
          "shrink text-xs font-t3-medium",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-secondary",
        )}
      >
        {item.label}
      </Text>
      <ConnectionStatusDot state={item.connectionState} pulse={false} size={6} />
    </TreeDisclosure>
  );
}

function FolderHeader(props: {
  readonly item: ThreadListTreeFolderItem;
  readonly pane: Pane;
  readonly onToggle: (key: string) => void;
}) {
  const gt = useGT();
  const { item } = props;
  const { project } = item;
  return (
    <TreeDisclosure
      pane={props.pane}
      expanded={item.expanded}
      count={item.count}
      accessibilityLabel={gt(
        "{title}, {count, plural, one {{count} thread} other {{count} threads}}",
        { title: item.title, count: item.count },
      )}
      onPress={() => props.onToggle(item.toggleKey)}
      className="py-1.5"
    >
      <ProjectFavicon
        environmentId={project.environmentId}
        faviconPath={project.faviconPath}
        projectIcon={project.projectIcon}
        size={14}
        projectTitle={project.title}
        workspaceRoot={project.workspaceRoot}
      />
      <Text
        numberOfLines={1}
        className={cn(
          "shrink text-[13px] font-t3-medium",
          props.pane === "sidebar" ? "text-drawer-foreground" : "text-foreground",
        )}
      >
        {item.title}
      </Text>
    </TreeDisclosure>
  );
}

export function ThreadListTreeHeader(props: {
  readonly item: ThreadListTreeEnvironmentItem | ThreadListTreeFolderItem;
  readonly pane: Pane;
}) {
  const onToggle = useToggleThreadListTreeNode();
  return props.item.type === "v2-tree-environment" ? (
    <EnvironmentHeader item={props.item} pane={props.pane} onToggle={onToggle} />
  ) : (
    <FolderHeader item={props.item} pane={props.pane} onToggle={onToggle} />
  );
}
