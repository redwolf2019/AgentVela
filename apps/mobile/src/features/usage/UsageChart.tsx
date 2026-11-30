import { useState } from "react";
import { View } from "react-native";
import { T, useGT } from "gt-react-native";
import {
  usageProviderColors,
  usageProviderLabel,
  type UsageMetric,
  type UsagePeriod,
} from "@t3tools/client-runtime/state/localUsageSummary";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { UsageBars } from "./UsageBars";

export function UsageChart({
  periods,
  metric,
  timeZone,
}: {
  readonly periods: readonly UsagePeriod[];
  readonly metric: UsageMetric;
  readonly timeZone: string;
}) {
  const { colorScheme } = useControlTheme();
  const [end, setEnd] = useState<number | null>(null);
  const stop = Math.min(end ?? periods.length, periods.length);
  const visible = periods.slice(Math.max(0, stop - 90), stop);
  const colors = usageProviderColors(
    colorScheme === "dark" ? "#e6e6e6" : "#3c3c43",
    colorScheme === "dark" ? "#a1a1aa" : "#52525b",
  );
  return (
    <View className="gap-3">
      <Text textRole="body" className="font-t3-semibold">
        <T>Usage trend</T>
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {timeZone}
      </Text>
      <UsageBars periods={visible} metric={metric} colors={colors} />
      <ChartLegend periods={visible} colors={colors} />
      <View className="flex-row justify-between">
        <Text textRole="caption" className="text-foreground-muted">
          {visible[0]?.key ?? ""}
        </Text>
        <Text textRole="caption" className="text-foreground-muted">
          {visible.at(-1)?.key ?? ""}
        </Text>
      </View>
      <ChartPager length={periods.length} stop={stop} setEnd={setEnd} />
    </View>
  );
}

function ChartPager({
  length,
  stop,
  setEnd,
}: {
  readonly length: number;
  readonly stop: number;
  readonly setEnd: (value: number) => void;
}) {
  const gt = useGT();
  return (
    <>
      {length > 90 ? (
        <View className="flex-row justify-between">
          <Button
            size="compact"
            label={gt("Earlier periods")}
            disabled={stop <= 90}
            onPress={() => setEnd(Math.max(90, stop - 90))}
          />
          <Button
            size="compact"
            label={gt("Later periods")}
            disabled={stop >= length}
            onPress={() => setEnd(Math.min(length, stop + 90))}
          />
        </View>
      ) : null}
    </>
  );
}

function ChartLegend({
  periods,
  colors,
}: {
  readonly periods: readonly UsagePeriod[];
  readonly colors: Readonly<Record<string, string>>;
}) {
  const providers = [...new Set(periods.flatMap((period) => [...period.providers.keys()]))];
  return (
    <View className="flex-row flex-wrap gap-x-4 gap-y-2">
      {providers.map((provider) => (
        <View key={provider} className="flex-row items-center gap-2">
          <View
            className="size-2 rounded-full"
            style={{ backgroundColor: colors[provider] ?? colors.codex }}
          />
          <Text textRole="caption">{usageProviderLabel(provider)}</Text>
        </View>
      ))}
    </View>
  );
}
