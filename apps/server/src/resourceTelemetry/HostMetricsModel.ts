import type { HostMetricsSnapshot } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const Counter = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const Identifier = Schema.String.check(Schema.isMaxLength(4096));
export const NativeHostMetrics = Schema.Struct({
  version: Schema.Literal(1),
  sampledAt: Counter,
  bootTime: Counter,
  disks: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        id: Identifier,
        mountPoints: Schema.Array(Identifier).check(Schema.isMaxLength(256)),
        totalBytes: Counter,
        availableBytes: Counter,
        busyMillis: Schema.NullOr(Counter),
      }),
    ).check(Schema.isMaxLength(256)),
  ),
  network: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        id: Identifier,
        receivedBytes: Counter,
        transmittedBytes: Counter,
      }),
    ).check(Schema.isMaxLength(128)),
  ),
});
export type NativeHostMetrics = typeof NativeHostMetrics.Type;

function networkRate(
  current: NativeHostMetrics,
  previous: NativeHostMetrics | null,
  elapsed: number,
) {
  if (!current.network?.length || !previous?.network || elapsed <= 0) return null;
  const before = new Map(previous.network.map((network) => [network.id, network]));
  if (before.size !== current.network.length) return null;
  let received = 0;
  let transmitted = 0;
  for (const network of current.network) {
    const old = before.get(network.id);
    if (
      !old ||
      network.receivedBytes < old.receivedBytes ||
      network.transmittedBytes < old.transmittedBytes
    )
      return null;
    received += network.receivedBytes - old.receivedBytes;
    transmitted += network.transmittedBytes - old.transmittedBytes;
  }
  return {
    receivedBytesPerSecond: Math.round((received * 1000) / elapsed),
    transmittedBytesPerSecond: Math.round((transmitted * 1000) / elapsed),
  };
}

export function hostMetrics(
  current: NativeHostMetrics | null,
  previous: NativeHostMetrics | null,
  host: Pick<HostMetricsSnapshot, "hostname" | "platform">,
): HostMetricsSnapshot {
  const gap = current && previous ? current.sampledAt - previous.sampledAt : 0;
  const elapsed = current?.bootTime === previous?.bootTime && gap >= 200 && gap <= 10_000 ? gap : 0;
  const network = current ? networkRate(current, previous, elapsed) : null;
  const before = new Map(previous?.disks?.map((disk) => [disk.id, disk]) ?? []);
  const disks =
    current?.disks?.map((disk) => {
      const old = before.get(disk.id)?.busyMillis;
      const busyRatio =
        elapsed > 0 && old != null && disk.busyMillis !== null && disk.busyMillis >= old
          ? Math.min(1, (disk.busyMillis - old) / elapsed)
          : null;
      return {
        id: disk.id,
        mountPoints: disk.mountPoints,
        totalBytes: disk.totalBytes > 0 ? disk.totalBytes : null,
        availableBytes: disk.totalBytes > 0 ? Math.min(disk.totalBytes, disk.availableBytes) : null,
        busyRatio,
        busyStatus:
          busyRatio !== null
            ? ("ready" as const)
            : disk.busyMillis === null
              ? ("unavailable" as const)
              : ("sampling" as const),
      };
    }) ?? null;
  return {
    ...host,
    projectDiskId: null,
    disks,
    network,
    networkStatus: network ? "ready" : current?.network?.length ? "sampling" : "unavailable",
    collectorStatus: current ? "ready" : "unavailable",
  };
}

export function diskForPath(metrics: HostMetricsSnapshot, cwd: string): string | null {
  const normalize = (path: string) =>
    metrics.platform === "win32" ? path.replaceAll("\\", "/").toLowerCase() : path;
  const path = normalize(cwd);
  let longest = -1;
  let id: string | null = null;
  for (const disk of metrics.disks ?? []) {
    for (const point of disk.mountPoints) {
      const mount = normalize(point).replace(/\/$/, "");
      if ((path === mount || path.startsWith(`${mount}/`)) && mount.length > longest) {
        longest = mount.length;
        id = disk.id;
      }
    }
  }
  return id;
}
