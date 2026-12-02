import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useLocale } from "gt-react";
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
          {summary.available ? summary.totals.totalTokens.toLocaleString(locale) : gt("N/A")}
        </p>
      </div>
      <div>
        <p className="mb-1 text-sm text-muted-foreground">
          <T>API equivalent cost estimate</T>
        </p>
        <p className="text-4xl font-semibold tracking-tight tabular-nums">
          {summary.available &&
          !(summary.totals.unpricedRecords > 0 && summary.totals.costUsd === 0)
            ? amount
            : gt("N/A")}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          <T>USD estimate from ccusage.</T>
        </p>
      </div>
    </section>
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
      <p>
        {gt("Reporting environments: {ready} of {selected}", {
          ready: summary.ready,
          selected: summary.selected,
        })}
      </p>
      {summary.ready < summary.selected && !summary.loading ? (
        <p>
          <T>Some environments are unavailable. Totals are partial.</T>
        </p>
      ) : null}
      {summary.totals.unpricedRecords > 0 ? (
        <p>
          <T>Some costs are unavailable. Their tokens are included.</T>
        </p>
      ) : null}
    </div>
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
      {summary.providers.length || summary.totals.totalTokens > 0 ? (
        <UsageChart periods={summary.periods} metric={metric} />
      ) : summary.available && summary.selected === summary.ready ? (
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
      <DailyReport view={view} />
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
            <T>
              Daily ccusage totals from the selected environments, using each host’s local dates.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <UsageContent view={view} />
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}

function DailyReport({ view }: { readonly view: UsageView }) {
  const { periods } = useAtomValue(view.summary);
  const locale = useLocale();
  const gt = useGT();
  if (!periods.length) return null;
  return (
    <details className="border-t border-border pt-4">
      <summary className="cursor-pointer text-sm font-medium">
        <T>Daily report</T>
      </summary>
      <table className="mt-3 w-full text-right text-sm tabular-nums">
        <thead>
          <tr>
            <th className="text-left">
              <T>Date</T>
            </th>
            <th>
              <T>Tokens</T>
            </th>
            <th>
              <T>Estimated cost</T>
            </th>
          </tr>
        </thead>
        <tbody>
          {periods.toReversed().map(({ key, totals }) => (
            <tr key={key} className="border-t border-border">
              <th className="py-2 text-left font-normal">{key}</th>
              <td>{totals.totalTokens.toLocaleString(locale)}</td>
              <td>
                {totals.unpricedRecords && !totals.costUsd
                  ? gt("Unpriced")
                  : formatUsageCost(totals.costUsd, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
