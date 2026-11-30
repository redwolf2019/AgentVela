import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { T, useGT, useLocale } from "gt-react-native";
import { formatTokens } from "@t3tools/shared/tokenFormat";
import {
  usageProviderAvailable,
  usageProviderLabel,
  type UsageBreakdown as Breakdown,
  type UsageTotals,
} from "@t3tools/client-runtime/state/localUsageSummary";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";

function TokenDetails({ totals }: { readonly totals: UsageTotals }) {
  return (
    <View className="flex-row flex-wrap gap-x-6 gap-y-3">
      <View>
        <Text textRole="caption" className="text-foreground-muted">
          <T>Uncached input</T>
        </Text>
        <Text textRole="body" className="tabular-nums">
          {formatTokens(totals.uncachedInputTokens)}
        </Text>
      </View>
      <View>
        <Text textRole="caption" className="text-foreground-muted">
          <T>Cached input</T>
        </Text>
        <Text textRole="body" className="tabular-nums">
          {formatTokens(totals.cachedInputTokens)}
        </Text>
      </View>
      <View>
        <Text textRole="caption" className="text-foreground-muted">
          <T>Cache writes</T>
        </Text>
        <Text textRole="body" className="tabular-nums">
          {formatTokens(totals.cacheCreationTokens)}
        </Text>
      </View>
      <View>
        <Text textRole="caption" className="text-foreground-muted">
          <T>Output</T>
        </Text>
        <Text textRole="body" className="tabular-nums">
          {formatTokens(totals.outputTokens)}
        </Text>
      </View>
    </View>
  );
}

function DetailRows({ items }: { readonly items: readonly (readonly [string, UsageTotals])[] }) {
  const gt = useGT();
  const locale = useLocale();
  const cost = (totals: UsageTotals) =>
    totals.unpricedRecords && !totals.costUsd ? gt("N/A") : formatUsageCost(totals.costUsd, locale);
  return (
    <View className="gap-2">
      {items.map(([name, totals]) => (
        <View key={name} className="flex-row items-start justify-between gap-3">
          <Text textRole="footnote" className="flex-1 text-foreground-muted">
            {name}
          </Text>
          <Text textRole="footnote" className="tabular-nums">
            {formatTokens(totals.totalTokens)} · {cost(totals)}
          </Text>
        </View>
      ))}
    </View>
  );
}

function ProviderDetails({
  row,
  environments,
}: {
  readonly row: Breakdown;
  readonly environments: ReadonlyMap<string, string>;
}) {
  return (
    <View className="gap-4">
      <TokenDetails totals={row.totals} />
      <Text textRole="footnote" className="font-t3-semibold">
        <T>Models</T>
      </Text>
      <DetailRows items={[...row.models]} />
      <Text textRole="footnote" className="font-t3-semibold">
        <T>Environments</T>
      </Text>
      <DetailRows
        items={[...row.environments].map(([id, totals]) => [environments.get(id) ?? id, totals])}
      />
    </View>
  );
}

function ProviderRow({
  row,
  environments,
}: {
  readonly row: Breakdown;
  readonly environments: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const available = usageProviderAvailable(row);
  const status = row.sources.every((source) => source.status === "missing")
    ? gt("No local records")
    : gt("Local statistics unavailable");
  const [expanded, setExpanded] = useState(false);
  const locale = useLocale();
  const cost =
    !available || (row.totals.unpricedRecords > 0 && row.totals.costUsd === 0)
      ? gt("N/A")
      : formatUsageCost(row.totals.costUsd, locale);
  return (
    <View className="border-b border-border pb-3">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        className="min-h-14 flex-row items-center gap-3 py-3"
      >
        <Text textRole="body" className="flex-1 font-t3-semibold">
          {usageProviderLabel(row.provider)}
        </Text>
        <Text textRole="body" className="tabular-nums">
          {available ? formatTokens(row.totals.totalTokens) : gt("N/A")}
        </Text>
        <Text textRole="footnote" className="tabular-nums">
          {cost}
          {row.totals.unpricedRecords > 0 ? " *" : ""}
        </Text>
        <SymbolView name={expanded ? "chevron.up" : "chevron.down"} size={14} />
      </Pressable>
      {expanded && available ? <ProviderDetails row={row} environments={environments} /> : null}
      {expanded && !available ? <Text textRole="footnote">{status}</Text> : null}
    </View>
  );
}

export function UsageBreakdown({
  providers,
  environments,
}: {
  readonly providers: readonly Breakdown[];
  readonly environments: ReadonlyMap<string, string>;
}) {
  return (
    <View>
      <Text textRole="body" className="mb-2 font-t3-semibold">
        <T>Usage by agent</T>
      </Text>
      {providers.map((row) => (
        <ProviderRow key={usageProviderLabel(row.provider)} row={row} environments={environments} />
      ))}
    </View>
  );
}
