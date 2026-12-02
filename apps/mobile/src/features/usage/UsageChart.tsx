import { View } from "react-native";
import { T } from "gt-react-native";
import {
  usageProviderColors,
  usageProviderLabel,
  type UsageMetric,
  type UsagePeriod,
} from "@t3tools/client-runtime/state/localUsageSummary";
import { AppText as Text } from "../../components/ui/AppText";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { UsageBars } from "./UsageBars";

export function UsageChart({
  periods,
  metric,
}: {
  readonly periods: readonly UsagePeriod[];
  readonly metric: UsageMetric;
}) {
  const { colorScheme } = useControlTheme();
  const colors = usageProviderColors(
    colorScheme === "dark" ? "#e6e6e6" : "#3c3c43",
    colorScheme === "dark" ? "#a1a1aa" : "#52525b",
  );
  return (
    <View className="gap-3">
      <Text textRole="body" className="font-t3-semibold">
        <T>Usage trend</T>
      </Text>

      <UsageBars periods={periods} metric={metric} colors={colors} />
      <ChartLegend periods={periods} colors={colors} />
      <View className="flex-row justify-between">
        <Text textRole="caption" className="text-foreground-muted">
          {periods[0]?.key ?? ""}
        </Text>
        <Text textRole="caption" className="text-foreground-muted">
          {periods.at(-1)?.key ?? ""}
        </Text>
      </View>
    </View>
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
