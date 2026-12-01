import { Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { useGT } from "gt-react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { TextField, useToolResult } from "./ToolFields";
import {
  base64Text,
  formatJson,
  JsonPositionError,
  JsonDepthError,
  nextCronDates,
  timestampDate,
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

function convertTime(input: string, cron: boolean, alternate: boolean, local: string) {
  if (!cron) {
    const date = timestampDate(input, alternate ? "milliseconds" : "seconds");
    return date.toLocaleString(undefined, { timeZoneName: "short" }) + "\n" + date.toISOString();
  }
  const zone = alternate ? "UTC" : local;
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

export function TimeTool({ tool }: { tool: "cron" | "timestamp" }) {
  const gt = useGT();
  const cron = tool === "cron";
  const [input, setInput] = useToolInput(tool);
  const [option, setOption] = useToolInput(cron ? "zone" : "unit");
  const result = useToolResult();
  const alternate = option === "on";
  const local = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const run = () =>
    result.run(
      () => {
        return convertTime(input, cron, alternate, local);
      },
      () =>
        cron
          ? gt("Enter a five-field cron expression with a future match.")
          : gt("Enter a valid integer timestamp in the selected unit."),
    );
  return (
    <>
      <TextField
        label={cron ? gt("Minute · Hour · Day · Month · Weekday") : gt("Unix timestamp")}
        placeholder={cron ? cronExample : alternate ? "1700000000000" : "1700000000"}
        value={input}
        onChange={(value) => {
          setInput(value);
          result.clear();
        }}
      />
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={alternate}
          onCheckedChange={(checked) => {
            setOption(checked ? "on" : "");
            result.clear();
          }}
        />
        {cron
          ? gt("Use UTC (local zone: {zone})", { zone: local })
          : gt("Input is in milliseconds")}
      </label>
      <div>
        <Button size="sm" onClick={run}>
          {cron ? gt("Preview next five runs") : gt("Convert")}
        </Button>
      </div>
      {result.output}
    </>
  );
}

export function UuidTool() {
  const gt = useGT();
  const result = useToolResult();
  return (
    <>
      <div>
        <Button
          size="sm"
          onClick={() =>
            result.run(
              () => SecureRandom.uuidV7Unsafe(),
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
