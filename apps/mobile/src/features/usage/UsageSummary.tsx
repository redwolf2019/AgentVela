import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { useAtomValue } from "@effect/atom-react";
import { View } from "react-native";
import { T, useGT, useLocale } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import type { UsageView } from "./usageState";

export function UsageSummary({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const locale = useLocale();
  const summary = useAtomValue(view.summary);
  const cost = formatUsageCost(summary.totals.costUsd, locale);
  const knownCost =
    summary.available && !(summary.totals.unpricedRecords > 0 && summary.totals.costUsd === 0);
  return (
    <View className="gap-5 border-y border-border py-5">
      <View>
        <Text textRole="footnote" className="mb-1 text-foreground-muted">
          <T>Processed tokens</T>
        </Text>
        <Text className="text-[34px] font-t3-semibold tabular-nums">
          {summary.available ? summary.totals.totalTokens.toLocaleString(locale) : gt("N/A")}
        </Text>
      </View>
      <View>
        <Text textRole="footnote" className="mb-1 text-foreground-muted">
          <T>API equivalent cost estimate</T>
        </Text>
        <Text className="text-[34px] font-t3-semibold tabular-nums">
          {knownCost ? cost : gt("N/A")}
        </Text>
        <Text textRole="caption" className="mt-1 text-foreground-muted">
          <T>USD estimate from ccusage.</T>
        </Text>
      </View>
    </View>
  );
}

export function UsageNotices({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const summary = useAtomValue(view.summary);
  return (
    <View className="gap-2" accessibilityLiveRegion="polite">
      {summary.loading ? (
        <Text textRole="footnote" className="text-foreground-muted">
          <T>Reading local records…</T>
        </Text>
      ) : null}
      {summary.previewAt !== null ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt("Cached preview from {time}. Waiting for a fresh scan.", {
            time: new Date(summary.previewAt).toLocaleString(),
          })}
        </Text>
      ) : null}
      <Text>
        {gt("Reporting environments: {ready} of {selected}", {
          ready: summary.ready,
          selected: summary.selected,
        })}
      </Text>
      {summary.ready < summary.selected && !summary.loading ? (
        <Text>
          <T>Some environments are unavailable. Totals are partial.</T>
        </Text>
      ) : null}
      {summary.totals.unpricedRecords > 0 ? (
        <Text>
          <T>Some costs are unavailable. Their tokens are included.</T>
        </Text>
      ) : null}
    </View>
  );
}

export function DailyReport({ view }: { readonly view: UsageView }) {
  const { periods } = useAtomValue(view.summary);
  const locale = useLocale();
  const gt = useGT();
  if (!periods.length) return null;
  return (
    <View className="gap-2">
      <Text textRole="body" className="font-t3-semibold">
        <T>Daily report</T>
      </Text>
      {[...periods].reverse().map(({ key, totals }) => (
        <View
          key={key}
          className="flex-row flex-wrap justify-between gap-2 border-b border-border py-2"
        >
          <Text textRole="footnote">{key}</Text>
          <Text textRole="footnote" className="tabular-nums">
            {gt("{count} tokens", { count: totals.totalTokens.toLocaleString(locale) })} ·{" "}
            {totals.unpricedRecords && !totals.costUsd
              ? gt("Unpriced")
              : formatUsageCost(totals.costUsd, locale)}
          </Text>
        </View>
      ))}
    </View>
  );
}
