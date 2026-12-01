import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ProcessRunner from "../processRunner.ts";
import type { NativeHostMetrics } from "./HostMetricsModel.ts";
import { readBtrfsMounts } from "./LinuxBtrfsStorage.ts";

type Disk = NonNullable<NativeHostMetrics["disks"]>[number];
const Bytes = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const MacDiskInfo = Schema.Struct({
  BusProtocol: Schema.String,
  FilesystemType: Schema.optionalKey(Schema.String),
  APFSContainerReference: Schema.optionalKey(Schema.String),
  APFSContainerSize: Schema.optionalKey(Bytes),
  APFSContainerFree: Schema.optionalKey(Bytes),
  CoreStorageLogicalVolumeUUID: Schema.optionalKey(Schema.String),
});
const decodeMacDiskInfo = Schema.decodeUnknownEffect(Schema.fromJsonString(MacDiskInfo));
type Storage = { id: string; totalBytes: number; availableBytes: number };

const macDiskInfo = Effect.fn("HostDiskStorage.macDiskInfo")(function* (disk: Disk) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const plist = yield* runner.run({
    command: "/usr/sbin/diskutil",
    args: ["info", "-plist", disk.device],
    timeout: "1 second",
    maxOutputBytes: 256 * 1024,
    outputMode: "error",
  });
  if (plist.code !== 0) return null;
  const json = yield* runner.run({
    command: "/usr/bin/plutil",
    args: ["-convert", "json", "-o", "-", "-"],
    stdin: plist.stdout,
    timeout: "1 second",
    maxOutputBytes: 256 * 1024,
    outputMode: "error",
  });
  if (json.code !== 0) return null;
  return yield* decodeMacDiskInfo(json.stdout);
});

const macStorage = Effect.fn("HostDiskStorage.macStorage")(function* (disk: Disk) {
  const result = yield* macDiskInfo(disk).pipe(Effect.option);
  const info = Option.getOrNull(result);
  if (info?.BusProtocol === "Disk Image") return { disk: null, storage: null };
  let storage: Storage | null = null;
  if (
    info?.APFSContainerReference &&
    info.APFSContainerSize &&
    info.APFSContainerFree !== undefined
  ) {
    storage = {
      id: info.APFSContainerReference,
      totalBytes: info.APFSContainerSize,
      availableBytes: info.APFSContainerFree,
    };
  } else if (
    info &&
    !info.CoreStorageLogicalVolumeUUID &&
    ["hfs", "exfat", "msdos"].includes(info.FilesystemType ?? "")
  ) {
    storage = disk;
  }
  return { disk, storage };
});

function totalStorage(items: readonly { disk: Disk | null; storage: Storage | null }[]) {
  const capacities = new Map<string, Storage>();
  for (const { disk, storage } of items) {
    if (!disk) continue;
    if (
      !storage ||
      disk.totalBytes <= 0 ||
      disk.availableBytes > disk.totalBytes ||
      storage.availableBytes > storage.totalBytes
    )
      return null;
    const previous = capacities.get(storage.id);
    if (previous && previous.totalBytes !== storage.totalBytes) return null;
    capacities.set(
      storage.id,
      previous
        ? {
            ...storage,
            availableBytes: Math.min(previous.availableBytes, storage.availableBytes),
          }
        : storage,
    );
  }
  if (!capacities.size) return null;
  let totalBytes = 0;
  let availableBytes = 0;
  for (const capacity of capacities.values()) {
    totalBytes += capacity.totalBytes;
    availableBytes += capacity.availableBytes;
  }
  return Number.isSafeInteger(totalBytes) && Number.isSafeInteger(availableBytes)
    ? { totalBytes, availableBytes }
    : null;
}

export const readDiskStorage = Effect.fn("HostDiskStorage.read")(function* (
  disks: NativeHostMetrics["disks"],
  platform: string,
) {
  if (!disks) return { disks: null, diskTotal: null };
  if (platform !== "darwin") {
    const mounts =
      platform === "linux" && disks.some((disk) => !disk.canAggregate && disk.totalBytes > 0)
        ? yield* readBtrfsMounts().pipe(Effect.orElseSucceed(() => undefined))
        : undefined;
    const items = disks.map((disk) => {
      if (disk.canAggregate || !mounts) return { disk, storage: disk.canAggregate ? disk : null };
      const ids = new Set(disk.mountPoints.map((mount) => mounts.get(mount)));
      ids.delete(undefined);
      const [uuid] = ids;
      const storage = ids.size === 1 && uuid ? { ...disk, id: `btrfs:${uuid}` } : null;
      return { disk, storage };
    });
    return { disks, diskTotal: totalStorage(items) };
  }
  const items: { disk: Disk | null; storage: Storage | null }[] = disks.map((disk) => ({
    disk,
    storage: null,
  }));
  yield* Effect.forEach(
    disks,
    (disk, index) =>
      Effect.gen(function* () {
        items[index] = yield* macStorage(disk);
      }),
    { concurrency: 2 },
  ).pipe(
    Effect.timeout("2 seconds"),
    Effect.orElseSucceed(() => undefined),
  );
  return {
    disks: items.flatMap(({ disk }) => (disk ? [disk] : [])),
    diskTotal: totalStorage(items),
  };
});
