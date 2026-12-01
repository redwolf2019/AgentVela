import { formatUsageCost } from "@t3tools/client-runtime/state/localUsageSummary";
import { useState } from "react";
import { T, useGT, useLocale } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  PROVIDER_COLORS,
  type UsagePeriod,
  type UsageMetric,
} from "@t3tools/client-runtime/state/localUsageSummary";
import { formatTokens } from "@t3tools/shared/tokenFormat";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Button } from "../ui/button";

type ChartProps = {
  readonly periods: readonly UsagePeriod[];
  readonly metric: UsageMetric;
  readonly timeZone: string;
};

function UsageBars({ periods, metric }: Omit<ChartProps, "timeZone">) {
  const gt = useGT();
  const locale = useLocale();
  const value = (period: UsagePeriod) =>
    metric === "tokens" ? period.totals.totalTokens : period.totals.costUsd;
  const peak = Math.max(0, ...periods.map(value)) || 1;
  const format = (period: UsagePeriod) => {
    if (period.missing) return gt("Data unavailable");
    if (metric === "tokens") return formatTokens(value(period));
    if (period.totals.unpricedRecords && !value(period)) return gt("Unpriced");
    const amount = formatUsageCost(value(period), locale);
    return period.totals.unpricedRecords ? `${amount} · ${gt("Partial estimate")}` : amount;
  };
  return (
    <div
      className="flex h-48 min-w-0 items-end gap-1 overflow-x-auto border-b border-border"
      role="group"
      aria-label={gt("Usage by agent")}
    >
      {periods.map((period) => (
        <PeriodBar
          key={period.key}
          period={period}
          metric={metric}
          peak={peak}
          label={format(period)}
        />
      ))}
    </div>
  );
}

function PeriodBar({
  period,
  metric,
  peak,
  label,
}: {
  readonly period: UsagePeriod;
  readonly metric: UsageMetric;
  readonly peak: number;
  readonly label: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<div />}
        role="img"
        tabIndex={0}
        className={`flex h-full flex-1 flex-col-reverse rounded-t-sm focus-visible:outline-2 focus-visible:outline-ring ${metric === "tokens" ? "min-w-11 pt-5" : "min-w-1"}`}
        aria-label={`${period.key}: ${label}`}
      >
        {[...period.providers].map(([provider, totals]) => (
          <span
            key={provider}
            style={{
              flexShrink: metric === "tokens" ? 0 : 1,
              height: `${((metric === "tokens" ? totals.totalTokens : totals.costUsd) / peak) * 100}%`,
              backgroundColor: PROVIDER_COLORS[provider] ?? "var(--muted-foreground)",
            }}
          />
        ))}
        {period.missing || (metric === "cost" && period.totals.unpricedRecords > 0) ? (
          <span className="h-1 border-t border-dashed border-muted-foreground" />
        ) : null}
        {metric === "tokens" && !period.missing ? (
          <span
            aria-hidden="true"
            className="shrink-0 pb-0.5 text-center text-xs leading-4 whitespace-nowrap text-muted-foreground tabular-nums"
          >
            {label}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup>
        {period.key}: {label}
      </TooltipPopup>
    </Tooltip>
  );
}

export function UsageChart({ periods, metric, timeZone }: ChartProps) {
  const gt = useGT();
  const [end, setEnd] = useState<number | null>(null);
  const stop = Math.min(periods.length, end ?? periods.length);
  const visible = periods.slice(Math.max(0, stop - 90), stop);
  return (
    <section className="space-y-3" aria-label={gt("Usage trend")}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">
          <T>Usage trend</T>
        </h3>
        <span className="text-xs text-muted-foreground">{timeZone}</span>
      </div>
      <UsageBars periods={visible} metric={metric} />
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{visible[0]?.key ?? ""}</span>
        <span>{visible.at(-1)?.key ?? ""}</span>
        {periods.length > 90 ? (
          <div className="flex gap-1">
            <Button
              size="icon"
              variant="ghost"
              disabled={stop <= 90}
              aria-label={gt("Earlier periods")}
              onClick={() => setEnd(Math.max(90, stop - 90))}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              disabled={stop >= periods.length}
              aria-label={gt("Later periods")}
              onClick={() => setEnd(Math.min(periods.length, stop + 90))}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
