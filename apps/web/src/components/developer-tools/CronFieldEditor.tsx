import { msg, useGT, useLocale, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { fieldLimits, fieldValues, type CronField } from "./cron.logic";

export const fieldLabels = {
  second: msg("Second"),
  minute: msg("Minute"),
  hour: msg("Hour"),
  day: msg("Day"),
  month: msg("Month"),
  weekday: msg("Weekday"),
  year: msg("Year"),
};
const modeLabels = {
  every: msg("Every value"),
  range: msg("Range"),
  step: msg("Interval"),
  list: msg("Specific values"),
  omit: msg("Unspecified"),
};
type Mode = keyof typeof modeLabels;
type FieldProps = {
  field: CronField;
  token: string;
  legacy: boolean;
  onChange: (value: string) => void;
};

function modeOf(token: string): Mode {
  if (token === "*") return "every";
  if (token === "?") return "omit";
  if (token.includes(",") || (token.includes("-") && token.includes("/"))) return "list";
  if (token.includes("/")) return "step";
  return token.includes("-") ? "range" : "list";
}

function NumericRule({ field, legacy, token, onChange }: FieldProps) {
  const gt = useGT();
  const [min, max] = fieldLimits(field, legacy);
  const step = modeOf(token) === "step";
  const separator = step ? "/" : "-";
  const [from = "", end = ""] = token.split(separator);
  const numeric = (value: string) => {
    if (value === "*" || !value) return value === "*" ? String(min) : "";
    if (/^\d+$/.test(value)) return value;
    return String(fieldValues(value, field, legacy)[0]);
  };
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-1 text-xs">
        {gt("Start value")}
        <Input
          type="number"
          min={min}
          max={max}
          value={numeric(from)}
          onChange={(e) => {
            if (/^\d*$/.test(e.target.value)) onChange(e.target.value + separator + end);
          }}
        />
      </label>
      <label className="grid gap-1 text-xs">
        {step ? gt("Step") : gt("To")}
        <Input
          type="number"
          min={step ? 1 : min}
          max={max}
          value={numeric(end)}
          onChange={(e) => {
            if (/^\d*$/.test(e.target.value)) onChange(from + separator + e.target.value);
          }}
        />
      </label>
    </div>
  );
}

function useValueSelection(props: FieldProps) {
  const { token, field, legacy, onChange } = props;
  const selected = new Set(token ? fieldValues(token, field, legacy) : []);
  const drag = useRef<{ add: boolean; values: Set<number> } | null>(null);
  const paint = (n: number, add: boolean, values: Set<number>) => {
    if (add) values.add(n);
    else values.delete(n);
    onChange([...values].sort((a, b) => a - b).join(","));
  };
  const events = (n: number): React.HTMLAttributes<HTMLButtonElement> => ({
    onPointerDown(e) {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      drag.current = { add: !selected.has(n), values: new Set(selected) };
      paint(n, drag.current.add, drag.current.values);
    },
    onPointerEnter(e) {
      if (e.pointerType === "mouse" && e.buttons === 1 && drag.current)
        paint(n, drag.current.add, drag.current.values);
      else drag.current = null;
    },
    onPointerUp() {
      drag.current = null;
    },
    onClick(e) {
      if (
        e.detail === 0 ||
        (e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType !== "mouse")
      )
        paint(n, !selected.has(n), new Set(selected));
    },
  });
  return {
    selected,
    events,
    endDrag: () => {
      drag.current = null;
    },
  };
}

function ValueGrid(props: FieldProps) {
  const { field, legacy, onChange } = props;
  const gt = useGT();
  const locale = useLocale();
  const [min, max] = fieldLimits(field, legacy);
  const values = Array.from({ length: max - min + 1 }, (_, i) => i + min);
  const { selected, events, endDrag } = useValueSelection(props);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="me-auto text-xs text-muted-foreground">
          {gt("{count} selected", { count: selected.size })}
        </span>
        <Button size="sm" variant="ghost" onClick={() => onChange(values.join(","))}>
          {gt("Select all")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onChange("")}>
          {gt("Clear")}
        </Button>
      </div>
      <div
        onPointerLeave={endDrag}
        className="grid max-h-64 grid-cols-[repeat(auto-fit,minmax(3.25rem,1fr))] gap-1 overflow-y-auto"
      >
        {values.map((n) => (
          <Button
            key={n}
            size="sm"
            variant={selected.has(n) ? "default" : "outline"}
            aria-pressed={selected.has(n)}
            {...events(n)}
          >
            {field === "weekday" ? weekday.format(Date.UTC(2023, 0, 1 + n - (legacy ? 0 : 1))) : n}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function CronFieldEditor(props: FieldProps) {
  const m = useMessages();
  const { field, legacy, token, onChange } = props;
  const mode = modeOf(token);
  const [min, max] = fieldLimits(field, legacy);
  const [year] = useState(() => new Date().getFullYear());
  const start = field === "year" ? Math.min(Math.max(year, min), max - 1) : min;
  const canOmit = !legacy && (field === "day" || field === "weekday");
  const defaults = {
    every: "*",
    range: `${start}-${start + 1}`,
    step: `${start}/1`,
    list: "",
    omit: "?",
  };
  return (
    <div className="grid gap-3">
      <RadioGroup
        value={mode}
        aria-label={m(fieldLabels[field])}
        onValueChange={(v: Mode) => onChange(defaults[v])}
      >
        <div className="flex flex-wrap gap-x-3 gap-y-2">
          {(Object.keys(modeLabels) as Mode[])
            .filter((v) => v !== "omit" || canOmit)
            .map((v) => (
              <label key={v} className="flex items-center gap-1.5 text-sm">
                <Radio value={v} />
                {m(modeLabels[v])}
              </label>
            ))}
        </div>
      </RadioGroup>
      {(mode === "range" || mode === "step") && <NumericRule {...props} />}
      {mode === "list" && <ValueGrid {...props} />}
    </div>
  );
}
