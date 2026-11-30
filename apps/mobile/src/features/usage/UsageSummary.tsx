import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { usageProviderLabel } from "@t3tools/client-runtime/state/localUsageSummary";
import { useAtomValue } from "@effect/atom-react";
import { View } from "react-native";
import { T, useGT, useLocale } from "gt-react-native";
import { formatTokens } from "@t3tools/shared/tokenFormat";
import { AppText as Text } from "../../components/ui/AppText";
import type { UsageView } from "./usageState";

export function UsageSummary({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const locale = useLocale();
  const summary = useAtomValue(view.summary);
  const prices = useAtomValue(view.prices);
  const cost = formatUsageCost(summary.totals.costUsd, locale);
  const knownCost =
    summary.available &&
    prices.data &&
    !prices.data.unavailable &&
    !(summary.totals.unpricedRecords > 0 && summary.totals.costUsd === 0);
  return (
    <View className="gap-5 border-y border-border py-5">
      <View>
        <Text textRole="footnote" className="mb-1 text-foreground-muted">
          <T>Processed tokens</T>
        </Text>
        <Text className="text-[34px] font-t3-semibold tabular-nums">
          {summary.available && (summary.totals.totalTokens > 0 || !summary.incomplete)
            ? formatTokens(summary.totals.totalTokens)
            : gt("N/A")}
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
          <T>USD · Estimated with current prices, not your subscription bill.</T>
        </Text>
      </View>
    </View>
  );
}

function PriceNotice({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const prices = useAtomValue(view.prices);
  return (
    <>
      {prices.data?.fetchedAt !== null && prices.data?.fetchedAt !== undefined ? (
        <Text textRole="caption" className="text-foreground-muted">
          {gt("Prices synchronized: {time}", {
            time: new Date(prices.data.fetchedAt).toLocaleString(),
          })}
          {prices.data.stale ? ` · ${gt("Using cached prices")}` : ""}
        </Text>
      ) : (
        <Text textRole="caption" className="text-foreground-muted">
          <T>Prices unavailable. Token statistics remain available.</T>
        </Text>
      )}
    </>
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
      {summary.totals.undatedRecords > 0 ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt("{count} undated records are included in totals but not in the trend.", {
            count: summary.totals.undatedRecords,
          })}
        </Text>
      ) : null}
      {summary.incomplete ? (
        <Text textRole="footnote" className="text-foreground-muted">
          <T>
            Partial totals. Some environments or records are unavailable, or could not be reliably
            deduplicated.
          </T>
        </Text>
      ) : null}
      {summary.totals.unpricedRecords ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt(
            "{count} records could not be priced. Their tokens are included; their cost is excluded.",
            { count: summary.totals.unpricedRecords },
          )}
        </Text>
      ) : null}
      {summary.duplicates ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt("{count} duplicate records excluded.", { count: summary.duplicates })}
        </Text>
      ) : null}
      <PriceNotice view={view} />
    </View>
  );
}

export function UsageSources({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const rows = useAtomValue(view.rows);
  const labels = {
    ok: gt("Available"),
    missing: gt("No local records"),
    partial: gt("Partially readable"),
    failed: gt("Read failed"),
    unsupported: gt("Local statistics unavailable"),
  };
  return (
    <View className="gap-3 border-t border-border pt-4">
      <Text textRole="body" className="font-t3-semibold">
        <T>Data sources</T>
      </Text>
      {rows.flatMap(
        (row) =>
          row.snapshot?.sources.map(({ source }) => (
            <View key={`${row.id}:${source.id}`} className="gap-1">
              <Text textRole="footnote">
                {usageProviderLabel(source.provider)} · {row.label}
              </Text>
              <Text textRole="caption" className="text-foreground-muted">
                {labels[source.status]}
                {source.uncertainRecords > 0 ? ` · ${gt("Deduplication incomplete")}` : ""}
              </Text>
            </View>
          )) ?? [],
      )}
    </View>
  );
}
