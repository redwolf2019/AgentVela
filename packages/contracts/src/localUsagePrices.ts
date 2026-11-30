import * as Schema from "effect/Schema";

const Price = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
export const LocalUsageTokenRates = Schema.Struct({
  inputCostPerToken: Price,
  outputCostPerToken: Price,
  cacheReadCostPerToken: Schema.NullOr(Price),
  cacheCreationCostPerToken: Schema.NullOr(Price),
  cacheCreation1hCostPerToken: Schema.NullOr(Price),
});
export type LocalUsageTokenRates = typeof LocalUsageTokenRates.Type;

const SpeedRates = Schema.Struct({
  ...LocalUsageTokenRates.fields,
  fast: Schema.NullOr(LocalUsageTokenRates),
  ultrafast: Schema.NullOr(LocalUsageTokenRates),
});

export const LocalUsageModelRate = Schema.Struct({
  ...SpeedRates.fields,
  contextTiers: Schema.Array(Schema.Struct({ thresholdTokens: Price, rate: SpeedRates })).check(
    Schema.isMaxLength(32),
  ),
});
export type LocalUsageModelRate = typeof LocalUsageModelRate.Type;

export const LocalUsagePriceChunk = Schema.Union([
  Schema.TaggedStruct("rates", {
    rates: Schema.Array(
      Schema.Tuple([Schema.String.check(Schema.isMaxLength(256)), LocalUsageModelRate]),
    ).check(Schema.isMaxLength(64)),
  }),
  Schema.TaggedStruct("complete", {
    fetchedAt: Schema.NullOr(Schema.Finite),
    stale: Schema.Boolean,
    unavailable: Schema.Boolean,
  }),
]);
export type LocalUsagePriceChunk = typeof LocalUsagePriceChunk.Type;
