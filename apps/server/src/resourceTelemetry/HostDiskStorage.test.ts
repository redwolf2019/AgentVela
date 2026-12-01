import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { ExitCode } from "effect/process/ChildProcessSpawner";
import * as ProcessRunner from "../processRunner.ts";
import { readDiskStorage } from "./HostDiskStorage.ts";

const disk = {
  id: "root",
  mountPoints: ["/"],
  totalBytes: 1000,
  availableBytes: 400,
  device: "/dev/disk3s1s1",
  canAggregate: true,
};
const output = (stdout: string) => ({
  stdout,
  stderr: "",
  code: ExitCode(0),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});
const macLayer = (info: Record<string, unknown>) =>
  Layer.succeed(ProcessRunner.ProcessRunner, {
    run: (input) =>
      Effect.succeed(
        output(
          input.command === "/usr/sbin/diskutil"
            ? input.args[2]!
            : JSON.stringify(info[input.stdin!]),
        ),
      ),
  });

it.effect("sums independent storage once and refuses incomplete or unsafe totals", () =>
  Effect.gen(function* () {
    const data = { ...disk, id: "data", totalBytes: 2000, availableBytes: 1000 };
    expect((yield* readDiskStorage([disk, data, disk], "linux")).diskTotal).toEqual({
      totalBytes: 3000,
      availableBytes: 1400,
    });
    for (const disks of [
      null,
      [],
      [disk, { ...data, totalBytes: 0 }],
      [disk, { ...data, availableBytes: 3000 }],
      [disk, { ...disk, totalBytes: 2000 }],
      [disk, { ...data, totalBytes: Number.MAX_SAFE_INTEGER }],
    ])
      expect((yield* readDiskStorage(disks, "linux")).diskTotal).toBeNull();
  }).pipe(
    Effect.provideService(ProcessRunner.ProcessRunner, {
      run: () => Effect.die("Independent storage must not need a metadata probe"),
    }),
  ),
);

const root = { ...disk, id: "42", device: "0:42", canAggregate: false };
const log = { ...root, id: "43", device: "0:43", mountPoints: ["/var/log"] };
const boot = { ...disk, id: "2049", device: "8:1", mountPoints: ["/boot"], totalBytes: 500 };
const drive = {
  kname: "nvme0n1",
  pkname: null,
  type: "disk",
  fstype: null,
  uuid: null,
  mountpoints: [null],
};
const partition = {
  ...drive,
  kname: "nvme0n1p2",
  pkname: drive.kname,
  type: "part",
  fstype: "crypto_LUKS",
};
const crypt = {
  kname: "dm-0",
  pkname: partition.kname,
  type: "crypt",
  fstype: "btrfs",
  uuid: "root-fs",
  mountpoints: ["/var/log", "/"],
};

const linuxStorage = (blockdevices: readonly unknown[], disks = [root, log, boot]) =>
  readDiskStorage(disks, "linux").pipe(
    Effect.provideService(ProcessRunner.ProcessRunner, {
      run: (input) => {
        expect(input.command).toBe("lsblk");
        return Effect.succeed(output(JSON.stringify({ blockdevices })));
      },
    }),
  );

it.effect("counts a LUKS-backed Btrfs filesystem once alongside the boot partition", () =>
  Effect.gen(function* () {
    const result = yield* linuxStorage([drive, partition, crypt]);
    expect(result.diskTotal).toEqual({ totalBytes: 1500, availableBytes: 800 });
    expect(result.disks).toEqual([root, log, boot]);
    const aliases = [{ ...root, mountPoints: ["/", "/var/log"] }, boot];
    expect((yield* linuxStorage([drive, partition, crypt], aliases)).diskTotal).toEqual(
      result.diskTotal,
    );
  }),
);

it.effect("keeps capacities per mount when Btrfs ownership is ambiguous", () =>
  Effect.gen(function* () {
    for (const devices of [
      [partition, crypt],
      [drive, { ...partition, type: "lvm" }, crypt],
      [drive, partition, crypt, { ...crypt, kname: "dm-1" }],
      [drive, partition, crypt, { ...drive, kname: "sdb", fstype: "ext4", mountpoints: ["/"] }],
      [drive, partition, { ...crypt, mountpoints: ["/"] }],
      [drive, partition, { ...crypt, uuid: null }],
    ]) {
      const result = yield* linuxStorage(devices);
      expect(result.diskTotal).toBeNull();
      expect(result.disks).toEqual([root, log, boot]);
    }
  }),
);

it.effect("keeps the mount list when lsblk times out or returns invalid metadata", () =>
  Effect.gen(function* () {
    const timeout = new ProcessRunner.ProcessTimeoutError({
      command: "lsblk",
      argumentCount: 4,
      timeoutMs: 1000,
    });
    for (const outputOrError of [Effect.fail(timeout), Effect.succeed(output("{}"))]) {
      const result = yield* readDiskStorage([root, boot], "linux").pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, { run: () => outputOrError }),
      );
      expect(result.diskTotal).toBeNull();
      expect(result.disks).toEqual([root, boot]);
    }
  }),
);

it.effect(
  "counts a shared APFS container once, excludes disk images and keeps volume capacities",
  () => {
    const data = {
      ...disk,
      id: "data",
      device: "/dev/disk3s5",
      mountPoints: ["/System/Volumes/Data"],
    };
    const image = { ...disk, id: "image", device: "/dev/disk7s1", mountPoints: ["/Volumes/Image"] };
    const info = {
      BusProtocol: "Apple Fabric",
      APFSContainerReference: "disk3",
      APFSContainerSize: 1000,
      APFSContainerFree: 400,
    };
    return Effect.gen(function* () {
      const result = yield* readDiskStorage([disk, data, image], "darwin");
      expect(result.disks).toEqual([disk, data]);
      expect(result.diskTotal).toEqual({ totalBytes: 1000, availableBytes: 390 });
    }).pipe(
      Effect.provide(
        macLayer({
          [disk.device]: info,
          [data.device]: { ...info, APFSContainerFree: 390 },
          [image.device]: { BusProtocol: "Disk Image" },
        }),
      ),
    );
  },
);

it.effect("keeps local paths when storage metadata is missing, invalid or fails", () =>
  Effect.gen(function* () {
    for (const info of [
      {},
      { BusProtocol: "USB", FilesystemType: "zfs" },
      {
        BusProtocol: "USB",
        APFSContainerReference: "disk3",
        APFSContainerSize: 1000,
        APFSContainerFree: 2000,
      },
      { BusProtocol: "USB", APFSContainerReference: "disk3", APFSContainerSize: -1 },
    ]) {
      const result = yield* readDiskStorage([disk], "darwin").pipe(
        Effect.provide(macLayer({ [disk.device]: info })),
      );
      expect(result.disks).toEqual([disk]);
      expect(result.diskTotal).toBeNull();
    }
    const failed = yield* readDiskStorage([disk], "darwin").pipe(
      Effect.provideService(ProcessRunner.ProcessRunner, {
        run: () =>
          Effect.fail(
            new ProcessRunner.ProcessTimeoutError({
              command: "/usr/sbin/diskutil",
              argumentCount: 3,
              timeoutMs: 1000,
            }),
          ),
      }),
    );
    expect(failed.disks).toEqual([disk]);
    expect(failed.diskTotal).toBeNull();
  }),
);

it.effect(
  "keeps completed image filtering and cancels pending queries when the budget expires",
  () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      let cancelled = 0;
      const image = { ...disk, id: "image" };
      const slow = { ...disk, id: "slow", device: "/dev/slow" };
      const queued = { ...disk, id: "queued", device: "/dev/queued" };
      const fiber = yield* readDiskStorage([image, slow, queued], "darwin").pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, {
          run: (input) => {
            if (input.command === "/usr/bin/plutil")
              return Effect.succeed(output(JSON.stringify({ BusProtocol: "Disk Image" })));
            if (input.args[2] === image.device) return Effect.succeed(output("image plist"));
            return (
              input.args[2] === queued.device ? Deferred.succeed(started, undefined) : Effect.void
            ).pipe(
              Effect.andThen(Effect.never),
              Effect.ensuring(
                Effect.sync(() => {
                  cancelled++;
                }),
              ),
            );
          },
        }),
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      yield* TestClock.adjust("2 seconds");
      const result = yield* Fiber.join(fiber);
      expect(result.disks).toEqual([slow, queued]);
      expect(result.diskTotal).toBeNull();
      expect(cancelled).toBe(2);
    }),
);
