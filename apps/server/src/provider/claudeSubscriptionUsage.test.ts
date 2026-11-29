import * as NodeServices from "@effect/platform-node/NodeServices";
import { ClaudeSettings } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { describe, expect, it } from "@effect/vitest";

import {
  CLAUDE_USAGE_URL,
  classifyClaudeAccountEligibility,
  claudeRateLimitEventToSubscriptionUsage,
  claudeUsageResponseToSubscriptionUsage,
  isThirdPartyClaudeEnvironment,
  queryClaudeSubscriptionUsage,
} from "./claudeSubscriptionUsage.ts";

const checkedAt = "2026-11-29T12:00:00.000Z";
const decodeClaudeSettings = Schema.decodeSync(ClaudeSettings);

describe("claudeSubscriptionUsage", () => {
  it("converts get_usage response windows (0-100 scale, ISO resets_at) and extra usage", () => {
    const usage = claudeUsageResponseToSubscriptionUsage({
      response: {
        subscription_type: "max",
        rate_limits_available: true,
        rate_limits: {
          five_hour: { utilization: 42.5, resets_at: "2026-11-29T15:00:00Z" },
          seven_day: { utilization: 71, resets_at: "2026-12-03T00:00:00Z" },
          seven_day_sonnet: { utilization: 18, resets_at: null },
          extra_usage: {
            is_enabled: true,
            used_credits: 12.5,
            monthly_limit: 50,
            utilization: 25,
            currency: "USD",
          },
        },
      },
      fallbackPlan: "pro",
      checkedAt,
    });

    expect(usage).toEqual({
      checkedAt,
      source: "manual",
      plan: "max",
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session (5h)",
          windowDurationMins: 300,
          usedPercent: 42.5,
          resetsAt: "2026-11-29T15:00:00.000Z",
        },
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          windowDurationMins: 10_080,
          usedPercent: 71,
          resetsAt: "2026-12-03T00:00:00.000Z",
        },
        {
          id: "seven_day_sonnet",
          kind: "weekly",
          label: "Weekly · Sonnet",
          windowDurationMins: 10_080,
          usedPercent: 18,
        },
      ],
      extra: {
        label: "Extra usage",
        detail: "12.5 / 50 USD",
        usedPercent: 25,
      },
      externalUrl: CLAUDE_USAGE_URL,
    });

    const epochSentinelUsage = claudeUsageResponseToSubscriptionUsage({
      response: {
        subscription_type: "pro",
        rate_limits_available: true,
        rate_limits: { five_hour: { utilization: 0, resets_at: "1970-01-01T00:00:00Z" } },
      },
      checkedAt,
    });
    expect(epochSentinelUsage.windows[0]?.resetsAt).toBeUndefined();
  });

  it("scales passive rate_limit_event utilization (0-1) by 100 and resetsAt seconds to ISO ms", () => {
    const usage = claudeRateLimitEventToSubscriptionUsage(
      {
        status: "allowed_warning",
        rateLimitType: "five_hour",
        utilization: 0.845,
        resetsAt: 1_764_417_600,
      },
      checkedAt,
    );

    expect(usage).toEqual({
      checkedAt,
      source: "session",
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session (5h)",
          windowDurationMins: 300,
          usedPercent: 84.5,
          resetsAt: "2025-11-29T12:00:00.000Z",
          status: "warning",
        },
      ],
      externalUrl: CLAUDE_USAGE_URL,
    });

    expect(
      claudeRateLimitEventToSubscriptionUsage(
        {
          status: "rejected",
          rateLimitType: "overage",
          utilization: 1,
        },
        checkedAt,
      ),
    ).toBeUndefined();
  });

  it("rejects Bedrock, Vertex, Foundry, third-party API providers, and pure API key accounts", () => {
    expect(isThirdPartyClaudeEnvironment({ CLAUDE_CODE_USE_BEDROCK: "1" })).toBe(true);
    expect(isThirdPartyClaudeEnvironment({ CLAUDE_CODE_USE_VERTEX: "true" })).toBe(true);
    expect(isThirdPartyClaudeEnvironment({ CLAUDE_CODE_USE_FOUNDRY: "yes" })).toBe(true);
    expect(isThirdPartyClaudeEnvironment({ CLAUDE_CODE_USE_BEDROCK: "0" })).toBe(false);

    expect(
      classifyClaudeAccountEligibility({ apiProvider: "bedrock", apiKeySource: "none" }, checkedAt)
        ?.unavailable?.reason,
    ).toBe("unsupported");

    expect(
      classifyClaudeAccountEligibility(
        { apiProvider: "firstParty", apiKeySource: "ANTHROPIC_API_KEY" },
        checkedAt,
      )?.unavailable?.reason,
    ).toBe("unsupported");

    expect(
      classifyClaudeAccountEligibility(
        { apiProvider: "firstParty", tokenSource: "none", apiKeySource: "none" },
        checkedAt,
      )?.unavailable?.reason,
    ).toBe("unauthenticated");

    expect(
      classifyClaudeAccountEligibility(
        { apiProvider: "firstParty", subscriptionType: "pro", tokenSource: "claude.ai" },
        checkedAt,
      ),
    ).toBeUndefined();
  });
});

it.layer(NodeServices.layer)("queryClaudeSubscriptionUsage", (it) => {
  it.effect("rejects custom ANTHROPIC_BASE_URL and Bedrock without spawning Claude SDK", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let spawns = 0;
        const mockSpawner = ChildProcessSpawner.make(() => {
          spawns += 1;
          return Effect.die("spawner should not be called");
        });
        const fs = yield* FileSystem.FileSystem;
        const emptyHome = yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-usage-" });

        const [customEndpointUsage, bedrockUsage] = yield* Effect.all([
          queryClaudeSubscriptionUsage({
            claudeSettings: decodeClaudeSettings({ enabled: true, homePath: emptyHome }),
            environment: { ANTHROPIC_BASE_URL: "https://proxy.example.com" },
            cwd: emptyHome,
          }),
          queryClaudeSubscriptionUsage({
            claudeSettings: decodeClaudeSettings({ enabled: true, homePath: emptyHome }),
            environment: { CLAUDE_CODE_USE_BEDROCK: "1" },
            cwd: emptyHome,
          }),
        ]).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, mockSpawner));

        expect(spawns).toBe(0);
        expect(customEndpointUsage.unavailable?.reason).toBe("unsupported");
        expect(bedrockUsage.unavailable?.reason).toBe("unsupported");
      }),
    ),
  );

  it.effect("classifies a missing Claude binary as probeFailed", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const emptyHome = yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-missing-" });
        const usage = yield* queryClaudeSubscriptionUsage({
          claudeSettings: decodeClaudeSettings({
            enabled: true,
            homePath: emptyHome,
            binaryPath: "/nonexistent/t3-claude-usage-binary",
          }),
          cwd: emptyHome,
        });

        expect(usage.unavailable?.reason).toBe("probeFailed");
      }),
    ),
  );
});
