import * as Schema from "effect/Schema";
import { NonNegativeInt } from "./baseSchemas.ts";

const Utilization = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
const BoundedPath = Schema.String.check(Schema.isMaxLength(4096));

export const HostResourcesInput = Schema.Struct({
  metrics: Schema.optionalKey(Schema.Struct({ cwd: Schema.NullOr(BoundedPath) })),
});
export type HostResourcesInput = typeof HostResourcesInput.Type;

export const HostDiskMetrics = Schema.Struct({
  id: BoundedPath,
  mountPoints: Schema.Array(BoundedPath).check(Schema.isMaxLength(256)),
  totalBytes: Schema.NullOr(NonNegativeInt),
  availableBytes: Schema.NullOr(NonNegativeInt),
  busyRatio: Schema.NullOr(Utilization),
  busyStatus: Schema.Literals(["ready", "sampling", "unavailable"]),
});
export type HostDiskMetrics = typeof HostDiskMetrics.Type;

export const HostMetricsSnapshot = Schema.Struct({
  hostname: Schema.String.check(Schema.isMaxLength(256)),
  platform: Schema.String.check(Schema.isMaxLength(32)),
  projectDiskId: Schema.NullOr(BoundedPath),
  disks: Schema.NullOr(Schema.Array(HostDiskMetrics).check(Schema.isMaxLength(256))),
  network: Schema.NullOr(
    Schema.Struct({
      receivedBytesPerSecond: NonNegativeInt,
      transmittedBytesPerSecond: NonNegativeInt,
    }),
  ),
  networkStatus: Schema.Literals(["ready", "sampling", "unavailable"]),
  collectorStatus: Schema.Literals(["ready", "unavailable"]),
});
export type HostMetricsSnapshot = typeof HostMetricsSnapshot.Type;

export const HostResourcesSnapshot = Schema.Struct({
  sampledAt: NonNegativeInt,
  cpuUtilization: Schema.NullOr(Utilization),
  cpuCount: NonNegativeInt,
  availableMemoryBytes: NonNegativeInt,
  totalMemoryBytes: NonNegativeInt,
  metrics: Schema.optionalKey(HostMetricsSnapshot),
});
export type HostResourcesSnapshot = typeof HostResourcesSnapshot.Type;
