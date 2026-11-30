import * as DateTime from "effect/DateTime";
import type { LocalUsageRecord, LocalUsageScanInput } from "@t3tools/contracts";

export function localUsageRecordInWindow(
  record: Pick<LocalUsageRecord, "timestampMs">,
  range: LocalUsageScanInput,
) {
  return record.timestampMs === null
    ? range.since === 0
    : record.timestampMs >= range.since && record.timestampMs <= range.until;
}

export function usagePeriodKey(timeZone: string, hourly: boolean) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(hourly ? { hour: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset" } : {}),
  });
  return (timestamp: number) => {
    const parts = new Map(
      formatter.formatToParts(timestamp).map((part) => [part.type, part.value]),
    );
    const day = `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
    return hourly ? `${day} ${parts.get("hour")}:00 ${parts.get("timeZoneName")}` : day;
  };
}

export function enumerateUsagePeriods(
  range: LocalUsageScanInput,
  timeZone: string,
  hourly: boolean,
) {
  const key = usagePeriodKey(timeZone, hourly);
  const periods = new Map<string, number>();
  if (hourly) {
    for (let time = range.since; time <= range.until; time += 15 * 60_000)
      periods.set(key(time), time);
    periods.set(key(range.until), range.until);
  } else {
    const start = Date.parse(`${key(range.since)}T12:00:00Z`);
    const end = Date.parse(`${key(range.until)}T12:00:00Z`);
    for (let time = start; time <= end; time += 86_400_000)
      periods.set(DateTime.formatIsoDateUtc(DateTime.makeUnsafe(time)), time);
  }
  return [...periods].map(([key, timestampMs]) => ({ key, timestampMs }));
}
