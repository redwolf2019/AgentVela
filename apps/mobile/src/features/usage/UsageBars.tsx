import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { useGT, useLocale } from "gt-react-native";
import { formatTokens } from "@t3tools/shared/tokenFormat";
import { ScrollView, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import type { UsageMetric, UsagePeriod } from "@t3tools/client-runtime/state/localUsageSummary";

export interface UsageBarsProps {
  readonly periods: readonly UsagePeriod[];
  readonly metric: UsageMetric;
  readonly colors: Readonly<Record<string, string>>;
}

function usePeriodLabel(metric: UsageMetric) {
  const gt = useGT();
  const locale = useLocale();
  return (period: UsagePeriod) => {
    if (period.missing) return `${period.key}: ${gt("Data unavailable")}`;
    if (metric === "tokens") return `${period.key}: ${formatTokens(period.totals.totalTokens)}`;
    if (period.totals.unpricedRecords && !period.totals.costUsd)
      return `${period.key}: ${gt("Unpriced")}`;
    const amount = formatUsageCost(period.totals.costUsd, locale);
    return `${period.key}: ${amount}${period.totals.unpricedRecords ? ` · ${gt("Partial estimate")}` : ""}`;
  };
}

export function UsageBars({ periods, metric, colors }: UsageBarsProps) {
  const label = usePeriodLabel(metric);
  const peak =
    Math.max(
      0,
      ...periods.map((period) =>
        metric === "tokens" ? period.totals.totalTokens : period.totals.costUsd,
      ),
    ) || 1;
  return (
    <ScrollView horizontal contentContainerStyle={{ flexGrow: 1, minHeight: 180, gap: 1 }}>
      {periods.map((period) => (
        <View
          key={period.key}
          accessible
          accessibilityRole="image"
          accessibilityLabel={label(period)}
          className={`flex-1 flex-col-reverse rounded-t-sm ${metric === "tokens" ? "min-w-11" : ""}`}
        >
          {[...period.providers].map(([provider, totals]) => (
            <View
              key={provider}
              style={{
                height:
                  ((metric === "tokens" ? totals.totalTokens : totals.costUsd) / peak) *
                  (metric === "tokens" ? 160 : 180),
                backgroundColor: colors[provider] ?? colors.codex,
              }}
            />
          ))}
          {period.missing || (metric === "cost" && period.totals.unpricedRecords > 0) ? (
            <View className="h-1 border-t border-dashed border-foreground-muted" />
          ) : null}
          {metric === "tokens" && !period.missing ? (
            <Text
              textRole="caption"
              numberOfLines={1}
              className="pb-0.5 text-center text-foreground-muted tabular-nums"
            >
              {formatTokens(period.totals.totalTokens)}
            </Text>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}
