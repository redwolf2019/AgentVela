import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  NonNegativeInt,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const ServerProviderSubscriptionUsageSource = Schema.Literals(["manual", "session"]);
export type ServerProviderSubscriptionUsageSource =
  typeof ServerProviderSubscriptionUsageSource.Type;

export const ServerProviderSubscriptionUsageWindow = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: Schema.Literals(["session", "weekly", "monthly", "other"]),
  label: TrimmedNonEmptyString,
  usedPercent: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  resetsAt: Schema.optional(IsoDateTime),
  windowDurationMins: Schema.optional(NonNegativeInt),
  status: Schema.optional(Schema.Literals(["normal", "warning", "critical"])),
});
export type ServerProviderSubscriptionUsageWindow =
  typeof ServerProviderSubscriptionUsageWindow.Type;

export const ServerProviderSubscriptionUsageExtra = Schema.Struct({
  label: TrimmedNonEmptyString,
  detail: Schema.optional(TrimmedNonEmptyString),
  usedPercent: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
});
export type ServerProviderSubscriptionUsageExtra = typeof ServerProviderSubscriptionUsageExtra.Type;

export const ServerProviderSubscriptionUsageUnavailable = Schema.Struct({
  reason: Schema.Literals(["unsupported", "unauthenticated", "rateLimited", "probeFailed"]),
  message: Schema.optional(TrimmedNonEmptyString),
});
export type ServerProviderSubscriptionUsageUnavailable =
  typeof ServerProviderSubscriptionUsageUnavailable.Type;

const SubscriptionUsageExternalUrl = TrimmedNonEmptyString.check(
  Schema.isMaxLength(2_048),
  Schema.isPattern(/^https?:\/\/./i),
);

export const ServerProviderSubscriptionUsage = Schema.Struct({
  checkedAt: IsoDateTime,
  source: ServerProviderSubscriptionUsageSource,
  plan: Schema.optional(TrimmedNonEmptyString),
  windows: ForwardCompatibleArray(ServerProviderSubscriptionUsageWindow),
  extra: Schema.optional(ServerProviderSubscriptionUsageExtra),
  cooldownUntil: Schema.optional(IsoDateTime),
  externalUrl: Schema.optional(SubscriptionUsageExternalUrl),
  unavailable: Schema.optional(ServerProviderSubscriptionUsageUnavailable),
});
export type ServerProviderSubscriptionUsage = typeof ServerProviderSubscriptionUsage.Type;

export const ServerQueryProviderUsageInput = Schema.Struct({
  instanceId: ProviderInstanceId,
});
export type ServerQueryProviderUsageInput = typeof ServerQueryProviderUsageInput.Type;

export const ServerQueryProviderUsageResult = Schema.Struct({
  instanceId: ProviderInstanceId,
  usage: ServerProviderSubscriptionUsage,
  cached: Schema.Boolean,
});
export type ServerQueryProviderUsageResult = typeof ServerQueryProviderUsageResult.Type;

export class ServerQueryProviderUsageError extends Schema.TaggedError<ServerQueryProviderUsageError>()(
  "ServerQueryProviderUsageError",
  {
    instanceId: ProviderInstanceId,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}
