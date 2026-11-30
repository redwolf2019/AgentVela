import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { ChevronDownIcon } from "lucide-react";
import { T, useGT, useLocale } from "gt-react";
import { formatTokens } from "@t3tools/shared/tokenFormat";
import {
  PROVIDER_COLORS,
  usageProviderAvailable,
  usageProviderLabel,
  type UsageBreakdown as Breakdown,
  type UsageTotals,
} from "@t3tools/client-runtime/state/localUsageSummary";

function TokenDetails({ totals }: { readonly totals: UsageTotals }) {
  return (
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
      <div>
        <dt className="text-muted-foreground">
          <T>Uncached input</T>
        </dt>
        <dd className="tabular-nums">{formatTokens(totals.uncachedInputTokens)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">
          <T>Cached input</T>
        </dt>
        <dd className="tabular-nums">{formatTokens(totals.cachedInputTokens)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">
          <T>Cache writes</T>
        </dt>
        <dd className="tabular-nums">{formatTokens(totals.cacheCreationTokens)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">
          <T>Output</T>
        </dt>
        <dd className="tabular-nums">{formatTokens(totals.outputTokens)}</dd>
      </div>
    </dl>
  );
}

function DetailRows({ items }: { readonly items: readonly (readonly [string, UsageTotals])[] }) {
  const gt = useGT();
  const locale = useLocale();
  const cost = (totals: UsageTotals) =>
    totals.unpricedRecords && !totals.costUsd ? gt("N/A") : formatUsageCost(totals.costUsd, locale);
  return (
    <>
      {items.map(([name, totals]) => (
        <div key={name} className="flex justify-between gap-3 py-1 text-sm">
          <span className="min-w-0 break-all text-muted-foreground">{name}</span>
          <span className="shrink-0 tabular-nums">
            {formatTokens(totals.totalTokens)} · {cost(totals)}
          </span>
        </div>
      ))}
    </>
  );
}

function ProviderDetails({
  provider,
  environments,
}: {
  readonly provider: Breakdown;
  readonly environments: ReadonlyMap<string, string>;
}) {
  return (
    <div className="space-y-4 pt-4">
      <TokenDetails totals={provider.totals} />
      {provider.records > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h4 className="mb-2 text-sm font-medium">
              <T>Models</T>
            </h4>
            <DetailRows items={[...provider.models]} />
          </div>
          <div>
            <h4 className="mb-2 text-sm font-medium">
              <T>Environments</T>
            </h4>
            <DetailRows
              items={[...provider.environments].map(([id, totals]) => [
                environments.get(id) ?? id,
                totals,
              ])}
            />
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>No local usage records in this time range.</T>
        </p>
      )}
    </div>
  );
}

function ProviderRow({
  provider,
  environments,
}: {
  readonly provider: Breakdown;
  readonly environments: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const available = usageProviderAvailable(provider);
  const cost =
    !available || (provider.totals.unpricedRecords > 0 && provider.totals.costUsd === 0)
      ? gt("N/A")
      : formatUsageCost(provider.totals.costUsd, locale);
  const status = provider.sources.every((source) => source.status === "missing")
    ? gt("No local records")
    : gt("Local statistics unavailable");
  return (
    <details className="group border-b border-border py-3">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{
            backgroundColor: PROVIDER_COLORS[provider.provider] ?? "var(--muted-foreground)",
          }}
        />
        <span className="min-w-0 flex-1 truncate font-medium">
          {usageProviderLabel(provider.provider)}
        </span>
        <span className="tabular-nums">
          {available ? formatTokens(provider.totals.totalTokens) : gt("N/A")}
        </span>
        <span className="min-w-24 text-right text-sm tabular-nums">
          {cost}
          {provider.totals.unpricedRecords > 0 ? " *" : ""}
        </span>
        <ChevronDownIcon
          className="size-4 shrink-0 transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      {available ? (
        <ProviderDetails provider={provider} environments={environments} />
      ) : (
        <p className="pt-3 text-sm text-muted-foreground">{status}</p>
      )}
    </details>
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
    <section className="space-y-1">
      <h3 className="mb-3 text-sm font-medium">
        <T>Usage by agent</T>
      </h3>
      {providers.map((provider) => (
        <ProviderRow key={provider.provider} provider={provider} environments={environments} />
      ))}
    </section>
  );
}
