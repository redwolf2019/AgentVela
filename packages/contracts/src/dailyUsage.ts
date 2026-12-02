import * as Schema from "effect/Schema";

const Tokens = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const Name = Schema.NonEmptyString.check(Schema.isMaxLength(256));
const Cost = Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)));
const tokenFields = {
  inputTokens: Tokens,
  outputTokens: Tokens,
  cacheCreationTokens: Tokens,
  cacheReadTokens: Tokens,
};
const Model = Schema.Struct({
  ...tokenFields,
  modelName: Name,
  cost: Cost,
  missingPricing: Schema.optional(Schema.Boolean),
});
const Agent = Schema.Struct({
  ...tokenFields,
  agent: Name,
  totalTokens: Tokens,
  totalCost: Cost,
  modelBreakdowns: Schema.Array(Model).check(Schema.isMaxLength(256)),
});
export const DailyUsage = Schema.Struct({
  period: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  totalTokens: Tokens,
  totalCost: Cost,
  agents: Schema.Array(Agent).check(Schema.isMaxLength(64)),
});
export type DailyUsage = typeof DailyUsage.Type;
