import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProviderSubscriptionUsage,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  canQueryProviderSubscriptionUsage,
  formatSubscriptionUsagePercent,
  formatSubscriptionUsageResetTime,
  resolveExternalUsageUrl,
  subscribeSubscriptionUsageCooldown,
  subscriptionUsageCooldownRemainingSeconds,
  subscriptionUsageTone,
} from "./subscriptionUsage.ts";

describe("subscriptionUsage helpers", () => {
  it("checks eligibility based on enabled and server capability flag", () => {
    expect(
      canQueryProviderSubscriptionUsage({
        enabled: true,
        supportsSubscriptionUsageQuery: true,
      }),
    ).toBe(true);
    expect(
      canQueryProviderSubscriptionUsage({
        enabled: false,
        supportsSubscriptionUsageQuery: true,
      }),
    ).toBe(false);
    expect(
      canQueryProviderSubscriptionUsage({
        enabled: true,
      }),
    ).toBe(false);
  });

  it("computes remaining cooldown seconds and unsubscribes at zero", () => {
    const usage: Pick<ServerProviderSubscriptionUsage, "cooldownUntil"> = {
      cooldownUntil: "2026-11-29T12:00:10.000Z",
    };
    const t0 = Date.parse("2026-11-29T12:00:00.000Z");
    expect(subscriptionUsageCooldownRemainingSeconds(usage, t0)).toBe(10);
    expect(subscriptionUsageCooldownRemainingSeconds(usage, t0 + 9_500)).toBe(1);
    expect(subscriptionUsageCooldownRemainingSeconds(usage, t0 + 10_000)).toBe(0);
    expect(subscriptionUsageCooldownRemainingSeconds(undefined, t0)).toBe(0);
    expect(subscriptionUsageCooldownRemainingSeconds({ cooldownUntil: "invalid" }, t0)).toBe(0);

    let now = t0;
    let tickCallback: (() => void) | undefined;
    let unsubscribed = false;
    let calls = 0;
    const stop = subscribeSubscriptionUsageCooldown(
      usage.cooldownUntil,
      {
        getSnapshot: () => now,
        subscribe: (cb) => {
          tickCallback = cb;
          return () => {
            unsubscribed = true;
          };
        },
      },
      () => {
        calls += 1;
      },
    );
    expect(tickCallback).toBeDefined();
    now = t0 + 5_000;
    tickCallback?.();
    expect(calls).toBe(1);
    expect(unsubscribed).toBe(false);
    now = t0 + 10_000;
    tickCallback?.();
    expect(calls).toBe(2);
    expect(unsubscribed).toBe(true);
    stop();
  });

  it("clamps and rounds percentages without premature 100%", () => {
    expect(formatSubscriptionUsagePercent(-5)).toBe(0);
    expect(formatSubscriptionUsagePercent(Number.NaN)).toBe(0);
    expect(formatSubscriptionUsagePercent(42.4)).toBe(42);
    expect(formatSubscriptionUsagePercent(99.6)).toBe(99);
    expect(formatSubscriptionUsagePercent(100)).toBe(100);
    expect(formatSubscriptionUsagePercent(120)).toBe(100);
  });

  it("assigns warning and error thresholds", () => {
    expect(subscriptionUsageTone(79.9)).toBeNull();
    expect(subscriptionUsageTone(80)).toBe("warning");
    expect(subscriptionUsageTone(89.9)).toBe("warning");
    expect(subscriptionUsageTone(90)).toBe("error");
    expect(subscriptionUsageTone(100)).toBe("error");
    expect(subscriptionUsageTone(10, "critical")).toBe("error");
    expect(subscriptionUsageTone(10, "warning")).toBe("warning");
    expect(subscriptionUsageTone(50, "normal")).toBeNull();
    expect(subscriptionUsageTone(85, "normal")).toBe("warning");
    expect(subscriptionUsageTone(95, "normal")).toBe("error");
  });

  it("validates external usage URLs strictly as http/https", () => {
    expect(resolveExternalUsageUrl({ externalUrl: "https://claude.ai/settings/usage" })).toBe(
      "https://claude.ai/settings/usage",
    );
    expect(resolveExternalUsageUrl({ externalUrl: "javascript:alert(1)" })).toBeNull();
    expect(resolveExternalUsageUrl({ externalUrl: "file:///etc/passwd" })).toBeNull();
    expect(resolveExternalUsageUrl(undefined)).toBeNull();
  });

  it("formats reset timestamps into localized non-empty strings or null on invalid input", () => {
    const nowMs = Date.parse("2026-11-29T10:00:00.000Z");
    expect(formatSubscriptionUsageResetTime("invalid", "en-US", nowMs)).toBeNull();
    expect(formatSubscriptionUsageResetTime("1970-01-01T00:00:00.000Z", "en-US", nowMs)).toBeNull();
    const formattedToday = formatSubscriptionUsageResetTime(
      "2026-11-29T10:30:00.000Z",
      "en-US",
      nowMs,
    );
    const formattedWeek = formatSubscriptionUsageResetTime(
      "2026-12-01T10:00:00.000Z",
      "en-US",
      nowMs,
    );
    expect(formattedToday).toBeTypeOf("string");
    expect(formattedToday!.length).toBeGreaterThan(0);
    expect(formattedWeek).toBeTypeOf("string");
    expect(formattedWeek!.length).toBeGreaterThan(0);
  });

  it("matches ServerProvider contract shape", () => {
    const provider = {
      driver: ProviderDriverKind.make("codex"),
      instanceId: ProviderInstanceId.make("codex"),
      enabled: true,
      supportsSubscriptionUsageQuery: true,
    };
    expect(canQueryProviderSubscriptionUsage(provider)).toBe(true);
  });
});
