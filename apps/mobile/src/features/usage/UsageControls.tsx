import { useAtomValue, useAtomSet } from "@effect/atom-react";
import { View, Pressable } from "react-native";
import { T, useGT } from "gt-react-native";
import { USAGE_WINDOWS, type UsageWindow } from "@t3tools/client-runtime/state/localUsageSummary";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { UsageView } from "./usageState";

export function UsageControls({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const query = useAtomValue(view.query);
  const setQuery = useAtomSet(view.query);
  const metric = useAtomValue(view.metric);
  const setMetric = useAtomSet(view.metric);
  const priceRevision = useAtomSet(view.priceRevision);
  const summary = useAtomValue(view.summary);
  const prices = useAtomValue(view.prices);
  const labels: Record<UsageWindow, string> = {
    "24h": gt("24h"),
    "7d": gt("7d"),
    "30d": gt("30d"),
    "90d": gt("90d"),
    all: gt("All"),
  };
  return (
    <View className="gap-3">
      <SegmentedControl
        options={USAGE_WINDOWS.map((window) => ({ value: window, label: labels[window] }))}
        selected={query.window}
        onSelect={(window) => setQuery({ window, until: Date.now(), revision: query.revision + 1 })}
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
          onPress={() => setQuery({ ...query, until: Date.now(), revision: query.revision + 1 })}
        />
        <Button
          label={gt("Update prices")}
          disabled={prices.loading || !prices.available}
          onPress={() => priceRevision((value) => value + 1)}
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
