import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";

export interface UnconfiguredIssueTrackerNotice {
  readonly key: string;
  readonly text: string;
}

export function IssueListNotices(props: {
  readonly unconfigured: ReadonlyArray<UnconfiguredIssueTrackerNotice>;
  readonly errors: ReadonlyArray<string>;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  if (props.unconfigured.length === 0 && props.errors.length === 0) return null;
  return (
    <View className="gap-1.5 px-4 pb-2">
      {props.unconfigured.map((notice) => (
        <View
          key={notice.key}
          className="flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-grouped-card px-3 py-2"
        >
          <Text selectable className="min-w-0 flex-1 text-xs text-foreground-muted">
            {notice.text}
          </Text>
          <Button
            label={gt("Settings")}
            tone="secondary"
            size="compact"
            onPress={props.onOpenSettings}
          />
        </View>
      ))}
      {props.errors.map((error) => (
        <Text key={error} selectable className="text-xs text-foreground-muted">
          {error}
        </Text>
      ))}
    </View>
  );
}

export function IssueListEmptyState(props: {
  readonly isPendingEmpty: boolean;
  readonly listError: string | null;
  readonly connectedCount: number;
  readonly capableCount: number;
  readonly environmentCount: number;
  readonly query: string;
  readonly hasGroups: boolean;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  if (props.isPendingEmpty) {
    return (
      <View className="items-center py-12">
        <AppActivityIndicator colorClassName="accent-icon" />
      </View>
    );
  }
  const canOpenSettings =
    !props.listError && props.connectedCount > 0 && !props.query && !props.hasGroups;
  return (
    <View className="items-center gap-4 px-8 py-12">
      <EmptyState
        title={
          props.listError
            ? gt("Couldn't load issues")
            : props.connectedCount > 0
              ? props.query
                ? gt("No results")
                : !props.hasGroups
                  ? gt("No trackers configured")
                  : gt("No matching issues")
              : props.capableCount > 0
                ? gt("Environment offline")
                : props.environmentCount > 0
                  ? gt("Issues unavailable")
                  : gt("Connect an environment")
        }
        detail={
          props.listError ??
          (props.connectedCount > 0
            ? !props.hasGroups
              ? gt(
                  "Add a Git repository, watch remote GitLab projects, or connect Linear in Settings.",
                )
              : gt("Issues from your environments' projects appear here.")
            : props.capableCount > 0
              ? gt("Reconnect to load issues.")
              : props.environmentCount > 0
                ? gt("Update the environment's AgentVela server to browse issues.")
                : gt("Add an environment in Settings to browse its issues."))
        }
        variant="plain"
      />
      {canOpenSettings ? (
        <Button
          label={gt("Open Settings")}
          tone="secondary"
          size="compact"
          onPress={props.onOpenSettings}
        />
      ) : null}
    </View>
  );
}
