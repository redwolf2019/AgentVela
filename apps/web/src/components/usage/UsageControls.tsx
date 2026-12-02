import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { DAILY_WINDOWS, type DailyWindow } from "@t3tools/client-runtime/state/localUsageView";
import { Button } from "../ui/button";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../ui/select";
import type { UsageView } from "./usageState";

function UsageWindowSelect({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const window = useAtomValue(view.window);
  const setWindow = useAtomSet(view.window);
  const labels: Record<DailyWindow, string> = {
    1: gt("Today"),
    7: gt("7 days"),
    30: gt("30 days"),
  };
  return (
    <Select
      value={window}
      onValueChange={(value) => {
        if (value) setWindow(value);
      }}
    >
      <SelectTrigger aria-label={gt("Time range")}>
        <SelectValue>{labels[window]}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {DAILY_WINDOWS.map((window) => (
          <SelectItem key={window} value={window}>
            {labels[window]}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function UsageControls({ view }: { readonly view: UsageView }) {
  const metric = useAtomValue(view.metric);

  const setMetric = useAtomSet(view.metric);
  const refresh = useAtomSet(view.revision);
  const summary = useAtomValue(view.summary);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-36 shrink-0">
        <UsageWindowSelect view={view} />
      </div>
      <Button
        size="sm"
        variant={metric === "tokens" ? "secondary" : "ghost"}
        aria-pressed={metric === "tokens"}
        onClick={() => setMetric("tokens")}
      >
        <T>Tokens</T>
      </Button>
      <Button
        size="sm"
        variant={metric === "cost" ? "secondary" : "ghost"}
        aria-pressed={metric === "cost"}
        onClick={() => setMetric("cost")}
      >
        <T>Estimated cost</T>
      </Button>
      <div className="flex-1" />
      <Button
        size="sm"
        variant="outline"
        disabled={summary.loading || !summary.canRefresh}
        onClick={() => refresh((revision) => revision + 1)}
      >
        <RefreshCwIcon />
        <T>Refresh</T>
      </Button>
    </div>
  );
}

export function UsageEnvironments({ view }: { readonly view: UsageView }) {
  const gt = useGT();
  const environments = useAtomValue(view.rows);
  const excluded = useAtomValue(view.excluded);
  const setExcluded = useAtomSet(view.excluded);
  const states = {
    offline: gt("Offline"),
    denied: gt("No permission"),
    loading: gt("Reading local records…"),
    failed: gt("Could not read usage"),
    excluded: gt("Excluded"),
    ready: gt("Ready"),
  };
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">
        <T>Environments</T>
      </legend>
      <div className="flex flex-wrap gap-2">
        {environments.map((environment) => (
          <label
            key={environment.id}
            className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <input
              type="checkbox"
              checked={environment.selected}
              onChange={() => {
                const next = new Set(excluded);
                if (next.has(environment.id)) next.delete(environment.id);
                else next.add(environment.id);
                setExcluded(next);
              }}
            />
            <span>{environment.label}</span>
            <span className="text-xs text-muted-foreground">{states[environment.state]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
