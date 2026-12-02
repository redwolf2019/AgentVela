import { Cron, DateTime, Iterable } from "effect";

const cronFields = ["second", "minute", "hour", "day", "month", "weekday", "year"] as const;
export type CronField = (typeof cronFields)[number];
const limits = {
  second: [0, 59],
  minute: [0, 59],
  hour: [0, 23],
  day: [1, 31],
  month: [1, 12],
  weekday: [1, 7],
  year: [1970, 2099],
} as const;
const weekdays = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function fieldLimits(field: CronField, legacy: boolean): readonly [number, number] {
  return field === "weekday" && legacy ? [0, 7] : limits[field];
}

export function fieldValues(token: string, field: CronField, legacy: boolean) {
  const [min, max] = fieldLimits(field, legacy);
  const values = new Set<number>();
  const number = (part: string) => {
    if (/^\d+$/.test(part)) return Number(part);
    const index = (field === "weekday" ? weekdays : field === "month" ? months : []).indexOf(
      part.toUpperCase(),
    );
    return index < 0 ? NaN : index + min;
  };
  for (const item of token.split(",")) {
    const match = /^(\*|[\da-z]+)(?:-([\da-z]+))?(?:\/(\d+))?$/i.exec(item);
    if (!match) throw new RangeError("Invalid cron field");
    const [, left, right, stride] = match;
    const start = left === "*" ? min : number(left!);
    const end = right ? number(right) : left === "*" || stride ? max : start;
    const step = Number(stride ?? 1);
    if (
      !(min <= start && start <= end && end <= max && step >= 1 && step <= max) ||
      (left === "*" && right)
    ) {
      throw new RangeError("Invalid cron range");
    }
    for (let n = start; n <= end; n += step) values.add(n);
  }
  return [...values].sort((a, b) => a - b);
}

export function editorFields(tokens: string[]) {
  return tokens.length === 5 ? cronFields.slice(1, 6) : cronFields;
}

export function editField(tokens: string[], field: CronField, value: string) {
  const fields = editorFields(tokens);
  const updated = [...tokens];
  updated[fields.indexOf(field)] = value;
  if (tokens.length !== 5 && (field === "day" || field === "weekday")) {
    const other = fields.indexOf(field === "day" ? "weekday" : "day");
    if (value !== "?") updated[other] = "?";
    else if (updated[other] === "?") updated[other] = "*";
  }
  return updated.join(" ");
}

export function parseCron(input: string, zone: string) {
  if (input.length > 2048) throw new RangeError("Cron expression too long");
  const tokens = input.trim().split(/\s+/);
  if (tokens.length === 5) return { tokens, cron: Cron.parseUnsafe(input, zone), years: undefined };
  if (tokens.length !== 6 && tokens.length !== 7) throw new RangeError("Invalid field count");
  const [sec, min, hour, day, month, weekday, year] = tokens;
  if ((day === "?") === (weekday === "?"))
    throw new RangeError("Expected one unspecified day field");
  const week =
    weekday === "?" || weekday === "*"
      ? "*"
      : fieldValues(weekday!, "weekday", false)
          .map((n) => n - 1)
          .join(",");
  const cron = Cron.parseUnsafe(
    [sec, min, hour, day === "?" ? "*" : day, month, week].join(" "),
    zone,
  );
  const years = year && year !== "*" ? fieldValues(year, "year", false) : undefined;
  return { tokens, cron, years };
}

export function nextCronDates(input: string, zone: string, now: Date) {
  const { cron, years } = parseCron(input, zone);
  if (!years) return Array.from(Iterable.take(Cron.sequence(cron, now), 5));
  const yearOf = (date: Date) =>
    DateTime.toParts(DateTime.makeZonedUnsafe(date, { timeZone: zone })).year;
  let cursor = now;
  const dates: Date[] = [];
  for (const year of years) {
    if (year < yearOf(cursor)) continue;
    if (year > yearOf(cursor)) {
      const start = DateTime.makeZonedUnsafe(
        { year, month: 1, day: 1 },
        { timeZone: zone, adjustForTimeZone: true },
      );
      cursor = new Date(DateTime.toEpochMillis(start) - 1);
    }
    while (dates.length < 5) {
      const next = Cron.next(cron, cursor);
      if (yearOf(next) !== year) break;
      dates.push(next);
      cursor = next;
    }
    if (dates.length === 5) break;
  }
  return dates;
}
