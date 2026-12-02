import { Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { useGT } from "gt-react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { TextField, useToolResult } from "./ToolFields";
import {
  base64Text,
  formatJson,
  JsonPositionError,
  JsonDepthError,
  nextCronDates,
} from "./tools.logic";
import { useToolInput } from "./toolboxStore";

const isJsonDepthError = Schema.is(JsonDepthError);
const isJsonPositionError = Schema.is(JsonPositionError);

export function CodecTool({ tool }: { tool: "base64" | "url" | "json" }) {
  const gt = useGT();
  const [input, setInput] = useToolInput(tool);
  const result = useToolResult();
  const convert = (decode: boolean) =>
    result.run(
      () => {
        if (input.length > 65536) throw new RangeError("Input limit");
        if (tool === "json") return formatJson(input);
        if (tool === "base64") return base64Text(input, decode);
        return decode ? decodeURIComponent(input) : encodeURIComponent(input);
      },
      (error) => {
        if (input.length > 65536) return gt("Use at most 65,536 characters per input.");
        if (isJsonDepthError(error)) return gt("JSON nesting exceeds 64 levels.");
        if (isJsonPositionError(error)) {
          return gt("Invalid JSON at line {line}, column {column}.", {
            line: error.line,
            column: error.column,
          });
        }
        return gt("Check the input and try again.");
      },
    );
  return (
    <>
      <TextField
        label={gt("Input")}
        value={input}
        onChange={(text) => {
          setInput(text);
          result.clear();
        }}
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={() => convert(false)}>
          {tool === "json" ? gt("Format JSON") : gt("Encode")}
        </Button>
        {tool !== "json" && (
          <Button size="sm" variant="outline" onClick={() => convert(true)}>
            {gt("Decode")}
          </Button>
        )}
      </div>
      {result.output}
    </>
  );
}

const cronExample = "0 9 * * MON-FRI";

function previewCron(input: string, zone: string) {
  const fmt = new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });
  return nextCronDates(input, zone, new Date())
    .map((date) => fmt.format(date))
    .join("\n");
}

export function CronTool() {
  const gt = useGT();
  const [input, setInput] = useToolInput("cron");
  const [option, setOption] = useToolInput("zone");
  const result = useToolResult();
  const local = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const run = () =>
    result.run(
      () => previewCron(input, option === "on" ? "UTC" : local),
      () => gt("Enter a five-field cron expression with a future match."),
    );
  return (
    <>
      <TextField
        label={gt("Minute · Hour · Day · Month · Weekday")}
        placeholder={cronExample}
        value={input}
        onChange={(value) => {
          setInput(value);
          result.clear();
        }}
      />
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={option === "on"}
          onCheckedChange={(checked) => {
            setOption(checked ? "on" : "");
            result.clear();
          }}
        />
        {gt("Use UTC (local zone: {zone})", { zone: local })}
      </label>
      <div>
        <Button size="sm" onClick={run}>
          {gt("Preview next five runs")}
        </Button>
      </div>
      {result.output}
    </>
  );
}

const maxUuidCount = 1000;

export function UuidTool() {
  const gt = useGT();
  const [quantity, setQuantity] = useToolInput("uuid");
  const count = Number(quantity);
  const valid = Number.isInteger(count) && count >= 1 && count <= maxUuidCount;
  const result = useToolResult();
  return (
    <>
      <label className="grid gap-1 text-sm">
        {gt("Quantity (1–{max})", { max: maxUuidCount })}
        <Input
          type="number"
          min={1}
          max={maxUuidCount}
          value={quantity}
          aria-invalid={!valid}
          onChange={(event) => {
            setQuantity(event.target.value);
            result.clear();
          }}
        />
      </label>
      <div>
        <Button
          size="sm"
          disabled={!valid}
          onClick={() =>
            result.run(
              () => Array.from({ length: count }, () => SecureRandom.uuidV7Unsafe()).join("\n"),
              () => gt("Secure randomness is unavailable."),
            )
          }
        >
          {gt("Generate UUID v7")}
        </Button>
      </div>
      {result.output}
    </>
  );
}
