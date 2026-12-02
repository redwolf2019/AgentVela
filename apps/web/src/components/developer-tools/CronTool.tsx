import { DateTime } from "effect";
import { useGT, useLocale, useMessages } from "gt-react";
import { useId, useState } from "react";
import { ToolCopyButton } from "./ToolFields";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { CronFieldEditor, fieldLabels } from "./CronFieldEditor";
import { editField, editorFields, nextCronDates, parseCron, type CronField } from "./cron.logic";
import { defaultCron, useToolInput } from "./toolboxStore";

function FieldPicker({
  tokens,
  active,
  onSelect,
}: {
  tokens: string[];
  active: CronField;
  onSelect: (field: CronField) => void;
}) {
  const m = useMessages();
  return (
    <div className="grid grid-cols-4 gap-1 @min-[22rem]:grid-cols-7">
      {editorFields(tokens).map((field, i) => (
        <Button
          key={field}
          size="sm-multiline"
          variant={active === field ? "default" : "outline"}
          aria-pressed={field === active}
          onClick={() => onSelect(field)}
        >
          <span className="grid min-w-0 gap-1">
            <span className="truncate">{m(fieldLabels[field])}</span>
            <span className="truncate font-mono text-xs">{tokens[i] ?? "*"}</span>
          </span>
        </Button>
      ))}
    </div>
  );
}

function CronPresets({ apply }: { apply: (value: string) => void }) {
  const gt = useGT();
  const presets = [
    ...[1, 5, 10, 15, 30].map((n) => [
      n === 1 ? gt("Every minute") : gt("Every {count} minutes", { count: n }),
      n === 1 ? "0 * * * * ?" : `0 */${n} * * * ?`,
    ]),
    ...[1, 2, 6].map((n) => [
      n === 1 ? gt("Every hour") : gt("Every {count} hours", { count: n }),
      n === 1 ? "0 0 * * * ?" : `0 0 */${n} * * ?`,
    ]),
    [gt("Daily at midnight"), "0 0 0 * * ?"],
    [gt("Daily at 08:00"), "0 0 8 * * ?"],
  ];
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">{gt("Common schedules")}</summary>
      <div className="mt-2 flex flex-wrap gap-1">
        {presets.map(([label, value]) => (
          <Button key={value} size="sm" variant="outline" onClick={() => apply(value!)}>
            {label}
          </Button>
        ))}
      </div>
    </details>
  );
}

function CronExpressionInput({
  value,
  change,
  apply,
  canCopy,
}: {
  value: string;
  change: (v: string) => void;
  apply: () => void;
  canCopy: boolean;
}) {
  const gt = useGT();
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <label className="grid gap-1 text-sm">
        {gt("Cron expression")}
        <Input
          font="mono"
          value={value}
          maxLength={2048}
          spellCheck={false}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm">
          {gt("Parse expression")}
        </Button>
        <ToolCopyButton key={value} value={value} disabled={!canCopy} />
      </div>
    </form>
  );
}

function ZonePicker({ zone, change }: { zone: string; change: (value: string) => void }) {
  const gt = useGT();
  const id = useId();
  const zones = [
    ...new Set([
      "UTC",
      new Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...Intl.supportedValuesOf("timeZone"),
    ]),
  ];
  return (
    <label className="grid gap-1 text-sm">
      {gt("Time zone")}
      <Input value={zone} list={id} onChange={(e) => change(e.target.value)} />
      <datalist id={id}>
        {zones.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </label>
  );
}

function getPreview(expression: string, zone: string, from: Date, locale: string | undefined) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "short" });
  } catch {
    return { error: "zone" } as const;
  }
  try {
    if (expression.split(" ").includes("")) throw new RangeError("Incomplete field");
    return {
      runs: nextCronDates(expression, zone, from).map((date) => {
        const iso = DateTime.formatIsoOffset(DateTime.makeZonedUnsafe(date, { timeZone: zone }));
        return {
          utc: date.toISOString(),
          iso,
          local: iso.slice(0, 19).replace("T", " "),
          weekday: formatter.format(date),
        };
      }),
    };
  } catch {
    return { error: "fields" } as const;
  }
}

function CronPreview({ preview }: { preview: ReturnType<typeof getPreview> }) {
  const gt = useGT();
  if (preview.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {preview.error === "zone"
          ? gt("Choose a valid time zone.")
          : gt("Check the cron fields and their ranges.")}
      </p>
    );
  const { runs } = preview;
  return (
    <section className="grid gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-sm font-medium">{gt("Next five runs")}</h3>
        {runs.length > 0 && (
          <ToolCopyButton value={runs.map((run) => run.iso).join("\n")} label={gt("Copy times")} />
        )}
      </div>
      {runs.length ? (
        <ol className="grid divide-y">
          {runs.map((run, i) => (
            <li key={run.utc} className="flex gap-3 py-1.5 text-sm tabular-nums">
              <span className="text-muted-foreground">{i + 1}</span>
              <time dateTime={run.utc} className="font-mono">
                {run.local}
              </time>
              <span className="ms-auto text-muted-foreground">{run.weekday}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {gt("No future runs.")}
        </p>
      )}
    </section>
  );
}

function useCronEditor() {
  const [raw, setRaw] = useToolInput("cron");
  const [applied, setApplied] = useToolInput("cronApplied");
  const local = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [zone, setZone] = useToolInput("zone", local);
  const [failed, setFailed] = useState(false);
  const [from, setFrom] = useState(() => new Date());
  const [field, setField] = useState<CronField>("second");
  const tokens = applied.split(" ");
  const active = editorFields(tokens).includes(field) ? field : "minute";
  const apply = (value: string) => {
    setRaw(value);
    setApplied(value);
    setFailed(false);
    setFrom(new Date());
  };
  return {
    raw,
    applied,
    from,
    failed,
    tokens,
    active,
    zone,
    setField,
    apply,
    parse: () => {
      try {
        const value = raw === applied && tokens.includes("") ? "" : raw;
        apply(parseCron(value, "UTC").tokens.join(" "));
      } catch {
        setFailed(true);
      }
    },
    reset: () => {
      apply(defaultCron);
      setZone(local);
      setField("second");
    },
    edit: (value: string) => apply(editField(tokens, active, value)),
    change: (value: string) => {
      setRaw(value);
      setFailed(false);
    },
    changeZone: (value: string) => {
      setZone(value);
      setFrom(new Date());
    },
  };
}

export function CronTool() {
  const gt = useGT();
  const editor = useCronEditor();
  const { tokens, active, applied, raw, failed } = editor;
  const locale = useLocale();
  const preview = raw === applied ? getPreview(applied, editor.zone, editor.from, locale) : null;
  return (
    <div className="@container grid min-w-0 gap-4">
      <FieldPicker tokens={tokens} active={active} onSelect={editor.setField} />
      <CronFieldEditor
        key={active}
        field={active}
        token={tokens[editorFields(tokens).indexOf(active)] ?? "*"}
        legacy={tokens.length === 5}
        onChange={editor.edit}
      />
      <CronExpressionInput
        value={raw}
        change={editor.change}
        apply={editor.parse}
        canCopy={!!preview && !preview.error}
      />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {gt(
            "Enter a five-field crontab or a six- or seven-field Quartz expression with one ? in the day fields.",
          )}
        </p>
      )}
      <CronPresets apply={editor.apply} />
      <ZonePicker zone={editor.zone} change={editor.changeZone} />
      {preview ? (
        <CronPreview preview={preview} />
      ) : (
        !failed && (
          <p role="status" className="text-sm text-muted-foreground">
            {gt("Parse your changes to update the fields and preview.")}
          </p>
        )
      )}
      <div>
        <Button size="sm" variant="outline" onClick={editor.reset}>
          {gt("Reset")}
        </Button>
      </div>
    </div>
  );
}
