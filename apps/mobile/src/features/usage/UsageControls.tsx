import { useAtomValue, useAtomSet } from "@effect/atom-react";
import { View, Pressable } from "react-native";
import { T, useGT } from "gt-react-native";
import { DAILY_WINDOWS, type DailyWindow } from "@t3tools/client-runtime/state/localUsageView";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { UsageView } from "./usageState";

export function UsageControls({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const window = useAtomValue(view.window);
  const setWindow = useAtomSet(view.window);
  const metric = useAtomValue(view.metric);
  const setMetric = useAtomSet(view.metric);
  const refresh = useAtomSet(view.revision);
  const summary = useAtomValue(view.summary);
  const labels: Record<DailyWindow, string> = {
    1: gt("Today"),
    7: gt("7 days"),
    30: gt("30 days"),
  };
  return (
    <View className="gap-3">
      <SegmentedControl
        options={DAILY_WINDOWS.map((window) => ({ value: window, label: labels[window] }))}
        selected={window}
        onSelect={setWindow}
      />
      <SegmentedControl
        options={[
          { value: "tokens", label: gt("Tokens") },
          { value: "cost", label: gt("Estimated cost") },
        ]}
        selected={metric}
        onSelect={setMetric}
      />
      <View className="flex-row flex-wrap gap-2">
        <Button
          icon="arrow.clockwise"
          label={gt("Refresh")}
          disabled={summary.loading || !summary.canRefresh}
          onPress={() => refresh((revision) => revision + 1)}
        />
      </View>
    </View>
  );
}

export function UsageEnvironments({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const rows = useAtomValue(view.rows);
  const excluded = useAtomValue(view.excluded);
  const setExcluded = useAtomSet(view.excluded);
  const states = {
    ready: gt("Ready"),
    offline: gt("Offline"),
    denied: gt("No permission"),
    loading: gt("Reading local records…"),
    failed: gt("Could not read usage"),
    excluded: gt("Excluded"),
  };
  return (
    <View className="gap-2">
      <Text textRole="body" className="font-t3-semibold">
        <T>Environments</T>
      </Text>
      {rows.map((row) => (
        <Pressable
          key={row.id}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: row.selected }}
          accessibilityLabel={row.label}
          onPress={() => {
            const next = new Set(excluded);
            if (next.has(row.id)) next.delete(row.id);
            else next.add(row.id);
            setExcluded(next);
          }}
          className="min-h-12 flex-row items-center justify-between gap-3 border-b border-border py-3"
        >
          <SymbolView name={row.selected ? "checkmark.circle.fill" : "circle"} size={20} />
          <Text
            textRole="body"
            className={row.selected ? "flex-1 text-foreground" : "flex-1 text-foreground-muted"}
          >
            {row.label}
          </Text>
          <Text textRole="caption" className="text-foreground-muted">
            {states[row.state]}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
