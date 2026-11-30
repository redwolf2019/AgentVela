import { expect, it } from "vite-plus/test";
import { enumerateUsagePeriods, usagePeriodKey } from "./localUsageTime.ts";

it("keeps the hour shortened by a half-hour daylight saving transition", () => {
  const zone = "Australia/Lord_Howe";
  const range = {
    since: Date.parse("2026-10-03T15:15:00Z"),
    until: Date.parse("2026-10-03T17:15:00Z"),
  };
  const actual = usagePeriodKey(zone, true)(Date.parse("2026-10-03T15:40:00Z"));
  expect(enumerateUsagePeriods(range, zone, true).map((period) => period.key)).toContain(actual);
});
