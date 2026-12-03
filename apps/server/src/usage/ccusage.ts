import { DailyUsage, LocalUsageError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { usagePeriodKey } from "@t3tools/shared/localUsageTime";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ProcessRunner } from "../processRunner.ts";
import { antigravityUsageRoots } from "./localUsageSources.ts";

const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      daily: Schema.Array(DailyUsage).check(Schema.isMaxLength(30)),
    }),
  ),
);
const invalid = () => new LocalUsageError({ detail: "Invalid ccusage daily report." });

function usageDates(today: string) {
  const end = DateTime.makeUnsafe(today);
  return Array.from({ length: 30 }, (_, i) =>
    DateTime.formatIsoDateUtc(DateTime.subtract(end, { days: 29 - i })),
  );
}

export function completeUsageDays(rows: readonly DailyUsage[], dates: readonly string[]) {
  const byDay = new Map(rows.map((row) => [row.period, row]));
  if (byDay.size !== rows.length) return Effect.fail(invalid());
  const days = dates.map((period) => {
    const row = byDay.get(period);
    byDay.delete(period);
    return row ?? { period, totalTokens: 0, totalCost: 0, agents: [] };
  });
  return byDay.size ? Effect.fail(invalid()) : Effect.succeed(days);
}

const ccusageEnvironment = Effect.fn("LocalUsage.ccusageEnvironment")(function* (stateDir: string) {
  const path = yield* Path.Path;
  const roots = [
    ...antigravityUsageRoots(
      yield* HostProcess.Environment,
      yield* HostProcess.HomeDirectory,
      path,
    ),
    path.join(stateDir, "providers", "antigravity"),
  ];
  // ccusage splits ANTIGRAVITY_DATA_DIR on commas and drops its own default roots when it is set.
  if (!roots.some((root) => root.includes(","))) {
    return { DO_NOT_TRACK: "1", ANTIGRAVITY_DATA_DIR: roots.join(",") };
  }
  yield* Effect.logWarning(
    "Usage reports omit Antigravity sessions started in AgentVela because a data path contains a comma.",
  );
  return { DO_NOT_TRACK: "1" };
});

export const makeDailyUsage = Effect.fn("LocalUsage.makeDailyUsage")(function* (stateDir: string) {
  const runner = yield* ProcessRunner;
  const env = yield* ccusageEnvironment(stateDir);
  const lock = yield* Semaphore.make(1);
  const read = Effect.gen(function* () {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const dates = usageDates(usagePeriodKey(zone, false)(yield* Clock.currentTimeMillis));
    const output = yield* runner
      .run({
        command: "npx",
        args: [
          "--yes",
          "ccusage@latest",
          "--since",
          dates[0]!,
          "--until",
          dates[29]!,
          "--by-agent",
          "--json",
          "--timezone",
          zone,
        ],
        cwd: stateDir,
        env,
        timeout: "2 minutes",
        maxOutputBytes: 4 * 1024 * 1024,
      })
      .pipe(Effect.mapError(() => new LocalUsageError({ detail: "Could not run ccusage." })));
    if (output.code !== 0 || output.stdoutInvalidUtf8) {
      return yield* new LocalUsageError({ detail: "ccusage did not return a daily report." });
    }
    const report = yield* decode(output.stdout).pipe(Effect.mapError(invalid));
    return yield* completeUsageDays(report.daily, dates);
  });
  return Stream.unwrap(
    lock
      .withPermits(1)(read)
      .pipe(Effect.map((days) => Stream.fromIterable(days).pipe(Stream.rechunk(1)))),
  );
});
