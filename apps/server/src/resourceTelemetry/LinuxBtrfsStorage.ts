import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ProcessRunner from "../processRunner.ts";

const BlockDevice = Schema.Struct({
  kname: Schema.String,
  pkname: Schema.NullOr(Schema.String),
  type: Schema.String,
  fstype: Schema.NullOr(Schema.String),
  uuid: Schema.NullOr(Schema.String),
  mountpoints: Schema.Array(Schema.NullOr(Schema.String)),
});
const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ blockdevices: Schema.Array(BlockDevice) })),
);

function btrfsMounts(devices: readonly (typeof BlockDevice.Type)[]) {
  const byName = new Map(devices.map((device) => [device.kname, device]));
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  const mounts = new Map<string, string | null>();
  for (const device of devices) {
    for (const mount of device.mountpoints) {
      if (mount)
        mounts.set(mount, !mounts.has(mount) && device.fstype === "btrfs" ? device.uuid : null);
    }
    if (device.fstype !== "btrfs" || !device.uuid) continue;
    const parent = device.pkname ? byName.get(device.pkname) : undefined;
    const base = device.type === "crypt" && parent?.fstype === "crypto_LUKS" ? parent : device;
    const drive = base.type === "part" && base.pkname ? byName.get(base.pkname) : base;
    if (drive?.type !== "disk" || drive.pkname !== null || seen.has(device.uuid)) {
      ambiguous.add(device.uuid);
    }
    seen.add(device.uuid);
  }
  for (const [mount, uuid] of mounts) {
    if (uuid && ambiguous.has(uuid)) mounts.set(mount, null);
  }
  return mounts;
}

export const readBtrfsMounts = Effect.fn("HostDiskStorage.readBtrfsMounts")(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const result = yield* runner.run({
    command: "lsblk",
    args: ["--json", "--list", "--output", "KNAME,PKNAME,TYPE,FSTYPE,UUID,MOUNTPOINTS"],
    timeout: "1 second",
    maxOutputBytes: 256 * 1024,
    outputMode: "error",
  });
  if (result.code !== 0) return undefined;
  return btrfsMounts((yield* decode(result.stdout)).blockdevices);
});
