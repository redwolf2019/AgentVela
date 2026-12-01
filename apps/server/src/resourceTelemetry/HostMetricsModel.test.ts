import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { NativeHostMetrics, diskForPath, hostMetrics } from "./HostMetricsModel.ts";

const host = { hostname: "host", platform: "linux" };
const sample = (sampledAt: number): NativeHostMetrics => ({
  version: 2,
  sampledAt,
  bootTime: 10,
  disks: [
    {
      id: "disk",
      mountPoints: ["/"],
      totalBytes: 1000,
      availableBytes: 400,
      device: "",
      canAggregate: true,
    },
  ],
  network: [{ id: "eth0", receivedBytes: sampledAt * 3, transmittedBytes: sampledAt }],
});

it("uses counter deltas and does not pretend the first sample is idle", () => {
  const first = hostMetrics(sample(1000), null, host);
  expect(first.network).toBeNull();
  const next = hostMetrics(sample(3000), sample(1000), host);
  expect(next.network).toEqual({ receivedBytesPerSecond: 3000, transmittedBytesPerSecond: 1000 });
});

it("restarts baselines on reset, reboot, long pauses and interface changes", () => {
  for (const current of [
    sample(500),
    sample(1000),
    sample(20_000),
    { ...sample(3000), bootTime: 20 },
    { ...sample(3000), network: [{ id: "eth1", receivedBytes: 9000, transmittedBytes: 3000 }] },
    { ...sample(3000), network: [{ id: "eth0", receivedBytes: 0, transmittedBytes: 0 }] },
  ])
    expect(hostMetrics(current, sample(1000), host).network).toBeNull();
});

it("distinguishes missing collectors and unavailable disk capacity from zero", () => {
  expect(hostMetrics(null, sample(1000), host).collectorStatus).toBe("unavailable");
  const current = sample(3000);
  for (const capacity of [
    { totalBytes: 0, availableBytes: 0 },
    { totalBytes: 100, availableBytes: 101 },
  ]) {
    const snapshot = hostMetrics(
      {
        ...current,
        network: null,
        disks: [{ ...current.disks![0]!, ...capacity }],
      },
      sample(1000),
      host,
    );
    expect(snapshot.networkStatus).toBe("unavailable");
    expect(snapshot.disks?.[0]).toMatchObject({
      totalBytes: null,
      availableBytes: null,
    });
  }
  expect(hostMetrics(sample(3000), sample(3000 - 200), host).networkStatus).toBe("ready");
});

it("matches mount boundaries and Windows paths without choosing a neighbouring prefix", () => {
  const snapshot = hostMetrics(sample(1000), null, host);
  const metrics = {
    ...snapshot,
    disks: [
      ...snapshot.disks!,
      { ...snapshot.disks![0]!, id: "data", mountPoints: ["/work", "/alias"] },
    ],
  };
  expect(diskForPath(metrics, "/workspace/repo")).toBe("disk");
  expect(diskForPath(metrics, "/work/repo")).toBe("data");
  expect(diskForPath(metrics, "/alias/repo")).toBe("data");
  const windows = {
    ...metrics,
    platform: "win32",
    disks: [{ ...metrics.disks![0]!, mountPoints: ["C:\\"] }],
  };
  expect(diskForPath(windows, "c:\\work\\repo")).toBe("disk");
  expect(diskForPath(windows, "D:\\repo")).toBeNull();
});

it("rejects invalid native counters and unbounded lists", () => {
  const decode = Schema.decodeUnknownSync(NativeHostMetrics);
  expect(() =>
    decode({
      ...sample(1000),
      network: [{ id: "eth0", receivedBytes: -1, transmittedBytes: 2 }],
    }),
  ).toThrow();
  expect(() =>
    decode({
      ...sample(1000),
      network: Array.from({ length: 129 }, () => sample(1000).network![0]),
    }),
  ).toThrow();
});
