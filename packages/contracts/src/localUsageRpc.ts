import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { LocalUsageChunk, LocalUsageError, LocalUsageScanInput } from "./localUsage.ts";
import { LocalUsagePriceChunk } from "./localUsagePrices.ts";

import { DailyUsage } from "./dailyUsage.ts";

export const LOCAL_USAGE_METHODS = {
  daily: "server.dailyUsage",
  scan: "server.scanLocalUsage",
  prices: "server.localUsagePrices",
} as const;
const Error = Schema.Union([LocalUsageError, EnvironmentAuthorizationError]);
export const LocalUsageRpcGroup = RpcGroup.make(
  Rpc.make(LOCAL_USAGE_METHODS.daily, {
    payload: Schema.Struct({}),
    success: DailyUsage,
    error: Error,
    stream: true,
  }),
  Rpc.make(LOCAL_USAGE_METHODS.scan, {
    payload: LocalUsageScanInput,
    success: LocalUsageChunk,
    error: Error,
    stream: true,
  }),
  Rpc.make(LOCAL_USAGE_METHODS.prices, {
    payload: Schema.Struct({ refresh: Schema.Boolean }),
    success: LocalUsagePriceChunk,
    error: Error,
    stream: true,
  }),
);
