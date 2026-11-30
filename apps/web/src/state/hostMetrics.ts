import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { request } from "@t3tools/client-runtime/rpc";
import { WS_METHODS, type HostResourcesInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { connectionAtomRuntime } from "../connection/runtime";

export const hostMetricsQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:host-metrics",
  idleTtlMs: 0,
  staleTimeMs: 0,
  refreshIntervalMs: 2_000,
  execute: (input: HostResourcesInput) =>
    request(WS_METHODS.serverGetHostResources, input).pipe(Effect.timeout("5 seconds")),
});
