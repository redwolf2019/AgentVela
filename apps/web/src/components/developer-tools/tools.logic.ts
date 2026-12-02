import { Cron, Effect, Iterable, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64 } from "effect/encoding";
import { format, visit } from "jsonc-parser";

export function base64Text(input: string, decode: boolean) {
  if (!decode) return Base64.encode(input);
  const bytes = Base64.decode(input);
  if (Result.isFailure(bytes)) throw new RangeError("Invalid Base64");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.success);
}

export class JsonPositionError extends Schema.TaggedError<JsonPositionError>()(
  "JsonPositionError",
  { line: Schema.Int, column: Schema.Int },
) {}
export class JsonDepthError extends Schema.TaggedError<JsonDepthError>()("JsonDepthError", {}) {}

export function formatJson(text: string) {
  let depth = 0;
  const enter = () => {
    if (++depth > 64) throw new JsonDepthError();
  };
  const leave = () => {
    depth--;
  };
  visit(
    text,
    {
      onArrayBegin: enter,
      onObjectBegin: enter,
      onArrayEnd: leave,
      onObjectEnd: leave,
      onError: (_code, _offset, _length, line, column) => {
        throw new JsonPositionError({ line: line + 1, column: column + 1 });
      },
    },
    { disallowComments: true, allowTrailingComma: false },
  );
  const parts: string[] = [];
  let offset = 0;
  for (const edit of format(text, undefined, { insertSpaces: true, tabSize: 2, eol: "\n" })) {
    parts.push(text.slice(offset, edit.offset), edit.content);
    offset = edit.offset + edit.length;
  }
  return parts.join("") + text.slice(offset);
}

export type TimestampUnit = "seconds" | "milliseconds";

export function timestampDate(input: string, unit: TimestampUnit) {
  const value = input.trim();
  if (!/^-?\d+$/.test(value)) throw new RangeError("Expected an integer");
  const date = new Date(Number(value) * (unit === "seconds" ? 1000 : 1));
  if (!Number.isFinite(date.getTime())) throw new RangeError("Invalid timestamp");
  return date;
}

export function localTimestamp(input: string, unit: TimestampUnit) {
  const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(input.trim());
  if (!match) throw new RangeError("Invalid local date format");
  const [year, month, day, hour, minute, second] = match
    .slice(1)
    .map((part) => part.padStart(2, "0"));
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}`);
  if (
    date.getDate() !== Number(day) ||
    date.getHours() !== Number(hour) ||
    date.getMinutes() !== Number(minute) ||
    date.getSeconds() !== Number(second)
  ) {
    throw new RangeError("Invalid local date");
  }
  return unit === "milliseconds" ? date.getTime() : date.getTime() / 1000;
}

export function nextCronDates(input: string, zone: string, now: Date) {
  if (input.length > 256 || input.trim().split(/\s+/).length !== 5)
    throw new RangeError("Expected five fields");
  const cron = Cron.parseUnsafe(input, zone);
  return Array.from(Iterable.take(Cron.sequence(cron, now), 5));
}

const alphabets = {
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lower: "abcdefghijklmnopqrstuvwxyz",
  digit: "0123456789",
  symbol: "!@#$%^&*()-_=+[]{}:,.?",
};
export type CharacterGroup = keyof typeof alphabets;

export function validPasswordSettings(length: number, groups: readonly CharacterGroup[]) {
  return Number.isInteger(length) && length >= 8 && length <= 128 && groups.length > 0;
}

export function password(length: number, groups: readonly CharacterGroup[]) {
  if (!validPasswordSettings(length, groups)) {
    throw new RangeError("Invalid password settings");
  }
  const random = SecureRandom.make(SecureRandom.randomBytesUnsafe);
  const pick = (characters: string) =>
    characters.charAt(Effect.runSync(random.intBetween(0, characters.length - 1)));
  const pools = groups.map((group) => alphabets[group]);
  const all = pools.join("");
  const characters = pools.map(pick);
  while (characters.length < length) characters.push(pick(all));
  return Effect.runSync(random.shuffle(characters)).join("");
}
