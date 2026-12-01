import type { HostMetricsSnapshot } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isAbsolutePath, isNetworkPath } from "@t3tools/shared/path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as ProcessRunner from "../processRunner.ts";
import * as ResourceMonitorBinary from "./ResourceMonitorBinary.ts";
import { NativeHostMetrics, hostMetrics, diskForPath } from "./HostMetricsModel.ts";
import { readDiskStorage } from "./HostDiskStorage.ts";

export class HostMetrics extends Context.Service<
  HostMetrics,
  {
    readonly read: Effect.Effect<HostMetricsSnapshot>;
    readonly forDirectory: (
      metrics: HostMetricsSnapshot,
      cwd: string | null,
    ) => Effect.Effect<HostMetricsSnapshot>;
  }
>()("t3/resourceTelemetry/HostMetrics") {}

class HostMetricsCollectionFailed extends Schema.TaggedError<HostMetricsCollectionFailed>()(
  "HostMetricsCollectionFailed",
  {
    cause: Schema.Defect(),
  },
) {}

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(NativeHostMetrics));

const windowsDirectoryIsDirect = Effect.fn("HostMetrics.windowsDirectoryIsDirect")(function* (
  fs: FileSystem.FileSystem,
  cwd: string,
) {
  const [drive, ...segments] = cwd.replaceAll("\\", "/").split("/");
  if (
    !drive ||
    !/^[a-zA-Z]:$/.test(drive) ||
    segments.some((part) => part === "." || part === "..")
  )
    return false;
  let current = `${drive}\\`;
  for (const segment of ["", ...segments.filter(Boolean)]) {
    if (segment) current = `${current.replace(/\\$/, "")}\\${segment}`;
    const info = yield* fs.lstat(current);
    if (info.type !== "Directory") return false;
  }
  return true;
});

const makeDirectoryReader = Effect.fn("HostMetrics.makeDirectoryReader")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  return Effect.fn("HostMetrics.forDirectory")(function* (
    metrics: HostMetricsSnapshot,
    cwd: string | null,
  ) {
    if (!cwd || !isAbsolutePath(cwd) || cwd.includes("\0") || isNetworkPath(cwd)) return metrics;
    let id = diskForPath(metrics, cwd);
    const disk = metrics.disks?.find((disk) => disk.id === id);
    if (disk && disk.totalBytes !== null) {
      if (platform === "win32") {
        const direct = yield* windowsDirectoryIsDirect(fs, cwd).pipe(
          Effect.timeout("1 second"),
          Effect.option,
        );
        if (!Option.getOrElse(direct, () => false)) id = null;
      } else {
        const stat = yield* fs.stat(cwd).pipe(Effect.timeout("1 second"), Effect.option);
        id =
          Option.isSome(stat) && stat.value.type === "Directory"
            ? (metrics.disks?.find((disk) => disk.id === stat.value.dev.toString())?.id ?? null)
            : null;
      }
    }
    return { ...metrics, projectDiskId: id };
  });
});

export const make = Effect.fn("HostMetrics.make")(function* () {
  const binary = yield* ResourceMonitorBinary.ResourceMonitorBinary;
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const host = { hostname: yield* HostProcess.Hostname, platform };
  const lock = yield* Semaphore.make(1);
  let previous: NativeHostMetrics | null = null;

  const collect = Effect.fn("HostMetrics.collect")(function* () {
    const output = yield* runner.run({
      command: yield* binary.resolve,
      args: ["--host-metrics"],
      timeout: "2 seconds",
      maxOutputBytes: 256 * 1024,
      outputMode: "error",
    });
    if (output.code !== 0) return yield* new HostMetricsCollectionFailed({ cause: output.code });
    return yield* decode(output.stdout);
  });
  const read = Effect.fn("HostMetrics.read")(function* () {
    const result = yield* Effect.result(collect());
    const current = Result.isSuccess(result) ? result.success : null;
    const storage = current
      ? yield* readDiskStorage(current.disks, platform).pipe(
          Effect.provideService(ProcessRunner.ProcessRunner, runner),
        )
      : { disks: null, diskTotal: null };
    const metrics = hostMetrics(
      current ? { ...current, disks: storage.disks } : null,
      previous,
      host,
      storage.diskTotal,
    );
    previous = current;
    return metrics;
  });
  const forDirectory = yield* makeDirectoryReader();
  return HostMetrics.of({ read: read().pipe(lock.withPermits(1)), forDirectory });
});

export const layer = Layer.effect(HostMetrics, make()).pipe(
  Layer.provide(ResourceMonitorBinary.layer),
  Layer.provide(ProcessRunner.layer),
);
