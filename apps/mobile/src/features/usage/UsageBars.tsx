import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { useGT, useLocale } from "gt-react-native";
import { formatTokens } from "@t3tools/shared/tokenFormat";
import { View } from "react-native";
import type { UsageMetric, UsagePeriod } from "@t3tools/client-runtime/state/localUsageSummary";

export interface UsageBarsProps {
  readonly periods: readonly UsagePeriod[];
  readonly metric: UsageMetric;
  readonly colors: Readonly<Record<string, string>>;
}

export function UsageBars({ periods, metric, colors }: UsageBarsProps) {
  const gt = useGT();
  const locale = useLocale();
  const label = (period: UsagePeriod) => {
    if (period.missing) return `${period.key}: ${gt("Data unavailable")}`;
    if (metric === "tokens") return `${period.key}: ${formatTokens(period.totals.totalTokens)}`;
    if (period.totals.unpricedRecords && !period.totals.costUsd)
      return `${period.key}: ${gt("Unpriced")}`;
    const amount = formatUsageCost(period.totals.costUsd, locale);
    return `${period.key}: ${amount}${period.totals.unpricedRecords ? ` · ${gt("Partial estimate")}` : ""}`;
  };
  const peak =
    Math.max(
      0,
      ...periods.map((period) =>
        metric === "tokens" ? period.totals.totalTokens : period.totals.costUsd,
      ),
    ) || 1;
  return (
    <View className="h-[180px] flex-row items-end gap-px">
      {periods.map((period) => (
        <View
          key={period.key}
          accessible
          accessibilityRole="image"
          accessibilityLabel={label(period)}
          className="h-full flex-1 flex-col-reverse overflow-hidden rounded-t-sm"
        >
          {[...period.providers].map(([provider, totals]) => (
            <View
              key={provider}
              style={{
                height: ((metric === "tokens" ? totals.totalTokens : totals.costUsd) / peak) * 180,
                backgroundColor: colors[provider] ?? colors.codex,
              }}
            />
          ))}
          {period.missing || (metric === "cost" && period.totals.unpricedRecords > 0) ? (
            <View className="h-1 border-t border-dashed border-foreground-muted" />
          ) : null}
        </View>
      ))}
    </View>
  );
}
