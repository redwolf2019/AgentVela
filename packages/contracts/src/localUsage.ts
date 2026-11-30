import * as Schema from "effect/Schema";

const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const Name = Schema.NonEmptyString.check(Schema.isMaxLength(256));

export const LocalUsageTokens = Schema.Struct({
  uncachedInputTokens: Count,
  cachedInputTokens: Count,
  cacheCreationTokens: Count,
  outputTokens: Count,
  reasoningTokens: Count,
});
export type LocalUsageTokens = typeof LocalUsageTokens.Type;

export const LocalUsageRecord = Schema.Struct({
  id: Schema.NullOr(Name),
  aliases: Schema.optional(Schema.Array(Name).check(Schema.isMaxLength(8))),
  timestampMs: Schema.NullOr(Count),
  model: Name,
  rateModel: Schema.optional(Name),
  totals: LocalUsageTokens,
  speed: Schema.Literals(["standard", "fast", "ultrafast"]),
  cacheCreation1hTokens: Schema.optional(Count),
  modelCalls: Schema.optional(Count),
});
export type LocalUsageRecord = typeof LocalUsageRecord.Type;

export const LocalUsageSource = Schema.Struct({
  id: Name,
  provider: Name,
  instanceIds: Schema.Array(Name).check(Schema.isMaxLength(256)),
  status: Schema.Literals(["ok", "missing", "partial", "failed", "unsupported"]),
  unreadableFiles: Count,
  malformedRecords: Count,
  uncertainRecords: Count,
});
export type LocalUsageSource = typeof LocalUsageSource.Type;

export const LocalUsageScanInput = Schema.Struct({
  since: Count,
  until: Count,
}).check(Schema.makeFilter((input) => input.since <= input.until));
export type LocalUsageScanInput = typeof LocalUsageScanInput.Type;

export const LocalUsageChunk = Schema.Union([
  Schema.TaggedStruct("records", {
    sourceId: Name,
    records: Schema.Array(LocalUsageRecord).check(Schema.isMaxLength(128)),
  }),
  Schema.TaggedStruct("source", { source: LocalUsageSource }),
  Schema.TaggedStruct("complete", { readAt: Count }),
]);
export type LocalUsageChunk = typeof LocalUsageChunk.Type;

export class LocalUsageError extends Schema.TaggedError<LocalUsageError>()("LocalUsageError", {
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}
