import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { usageProviderLabel } from "@t3tools/client-runtime/state/localUsageSummary";
import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useLocale } from "gt-react";
import { formatTokens } from "@t3tools/shared/tokenFormat";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
} from "../ui/dialog";
import { UsageChart } from "./UsageChart";
import { UsageControls, UsageEnvironments } from "./UsageControls";
import { UsageBreakdown } from "./UsageBreakdown";
import { createUsageView, type UsageView } from "./usageState";

function UsageTotals({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const locale = useLocale();
  const summary = useAtomValue(view.summary);
  const prices = useAtomValue(view.prices);
  const amount = formatUsageCost(summary.totals.costUsd, locale);
  return (
    <section
      className="grid gap-5 border-y border-border py-5 sm:grid-cols-2"
      aria-label={gt("Totals")}
    >
      <div>
        <p className="mb-1 text-sm text-muted-foreground">
          <T>Processed tokens</T>
        </p>
        <p className="text-4xl font-semibold tracking-tight tabular-nums">
          {summary.available ? formatTokens(summary.totals.totalTokens) : gt("N/A")}
        </p>
      </div>
      <div>
        <p className="mb-1 text-sm text-muted-foreground">
          <T>API equivalent cost estimate</T>
        </p>
        <p className="text-4xl font-semibold tracking-tight tabular-nums">
          {summary.available &&
          prices.data &&
          !prices.data.unavailable &&
          !(summary.totals.unpricedRecords > 0 && summary.totals.costUsd === 0)
            ? amount
            : gt("N/A")}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          <T>USD · Estimated with current prices, not your subscription bill.</T>
        </p>
      </div>
    </section>
  );
}

function PriceNotice({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const prices = useAtomValue(view.prices);
  return (
    <>
      {prices.data?.fetchedAt !== null && prices.data?.fetchedAt !== undefined ? (
        <p>
          {gt("Prices synchronized: {time}", {
            time: new Date(prices.data.fetchedAt).toLocaleString(),
          })}
          {prices.data.stale ? ` · ${gt("Using cached prices")}` : ""}
        </p>
      ) : (
        <p>
          <T>Prices unavailable. Token statistics remain available.</T>
        </p>
      )}
    </>
  );
}

function UsageNotices({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const summary = useAtomValue(view.summary);
  return (
    <div className="space-y-2 text-sm text-muted-foreground" aria-live="polite">
      {summary.loading ? (
        <p>
          <T>Reading local records…</T>
        </p>
      ) : null}
      {summary.previewAt !== null ? (
        <p>
          {gt("Cached preview from {time}. Waiting for a fresh scan.", {
            time: new Date(summary.previewAt).toLocaleString(),
          })}
        </p>
      ) : null}
      {summary.totals.undatedRecords > 0 ? (
        <p>
          {gt("{count} undated records are included in totals but not in the trend.", {
            count: summary.totals.undatedRecords,
          })}
        </p>
      ) : null}
      {summary.incomplete ? (
        <p>
          <T>
            Partial totals. Some environments or records are unavailable, or could not be reliably
            deduplicated.
          </T>
        </p>
      ) : null}
      {summary.totals.unpricedRecords > 0 ? (
        <p>
          {gt(
            "{count} records could not be priced. Their tokens are included; their cost is excluded.",
            { count: summary.totals.unpricedRecords },
          )}
        </p>
      ) : null}
      {summary.duplicates > 0 ? (
        <p>{gt("{count} duplicate records excluded.", { count: summary.duplicates })}</p>
      ) : null}
      <PriceNotice view={view} />
    </div>
  );
}

function UsageSources({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const rows = useAtomValue(view.rows);
  const sources = rows.flatMap(
    (row) =>
      row.snapshot?.sources.map(({ source }) => ({ ...source, environment: row.label })) ?? [],
  );
  const states = {
    ok: gt("Available"),
    missing: gt("No local records"),
    partial: gt("Partially readable"),
    failed: gt("Read failed"),
    unsupported: gt("Local statistics unavailable"),
  };
  return (
    <details className="border-t border-border pt-4">
      <summary className="cursor-pointer text-sm font-medium">
        <T>Data sources</T>
      </summary>
      <div className="mt-3 space-y-2">
        {sources.map((source) => (
          <div
            key={`${source.environment}:${source.id}`}
            className="flex flex-wrap justify-between gap-2 text-sm"
          >
            <span>
              {usageProviderLabel(source.provider)} · {source.environment}
            </span>
            <span className="text-muted-foreground">
              {states[source.status]}
              {source.uncertainRecords > 0 ? ` · ${gt("Deduplication incomplete")}` : ""}
            </span>
          </div>
        ))}
      </div>
    </details>
  );
}

function UsageContent({ view }: { readonly view: UsageView }) {
  const summary = useAtomValue(view.summary);
  const environments = useAtomValue(view.rows);
  const metric = useAtomValue(view.metric);
  return (
    <div className="space-y-6">
      <UsageControls view={view} />
      <UsageEnvironments view={view} />
      <UsageTotals view={view} />
      <UsageNotices view={view} />
      {summary.periods.length ? (
        <UsageChart periods={summary.periods} metric={metric} timeZone={view.timeZone} />
      ) : !summary.loading ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          <T>No dated usage records in this time range.</T>
        </p>
      ) : null}
      <UsageBreakdown
        providers={summary.providers}
        environments={
          new Map(environments.map((environment) => [environment.id, environment.label]))
        }
      />
      <UsageSources view={view} />
    </div>
  );
}

export function UsageDialog({ onClose }: { readonly onClose: () => void }) {
  const [view] = useState(createUsageView);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            <T>Usage</T>
          </DialogTitle>
          <DialogDescription>
            <T>Local agent history across your environments. Only model prices are downloaded.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <UsageContent view={view} />
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
