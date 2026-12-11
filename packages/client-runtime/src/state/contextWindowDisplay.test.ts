import {
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  TurnItemId,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurnTokenUsage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveContextWindowDisplay, deriveLatestContextWindowSnapshot } from "./contextWindow.ts";
import { contextWindowCopy } from "./contextWindowCopy.ts";
import { v2MessageRow, v2Now, v2Projection } from "./orchestrationV2TestFixtures.ts";

const providerThreadId = ProviderThreadId.make("context-provider");
const reportedAt = "2026-06-20T00:00:00.000Z";
const compactedAt = DateTime.makeUnsafe("2026-06-20T00:01:00.000Z");
const compaction = {
  ...v2MessageRow("context", 1),
  item: {
    ...v2MessageRow("context", 1).item,
    id: TurnItemId.make("context-compaction"),
    providerThreadId,
    type: "compaction" as const,
    driver: null,
    status: "completed" as const,
    completedAt: compactedAt,
    updatedAt: compactedAt,
  },
};

const selection = v2Projection.thread.modelSelection;
const usage = {
  usedTokens: 42_000,
  maxTokens: 100_000,
  modelSelection: selection,
  updatedAt: reportedAt,
};
const providerThread: OrchestrationV2ProviderThread = {
  id: providerThreadId,
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: selection.instanceId,
  providerSessionId: null,
  appThreadId: v2Projection.thread.id,
  ownerNodeId: null,
  nativeThreadRef: null,
  nativeConversationHeadRef: null,
  status: "idle",
  firstRunOrdinal: null,
  lastRunOrdinal: null,
  handoffIds: [],
  forkedFrom: null,
  pendingBackgroundTasks: [],
  contextUsage: null,
  nativeMetadata: null,
  goal: null,
  createdAt: v2Now,
  updatedAt: v2Now,
};

function projectionWithUsage(tokenUsage: OrchestrationV2ProviderTurnTokenUsage = usage) {
  return {
    ...v2Projection,
    thread: { ...v2Projection.thread, activeProviderThreadId: providerThreadId },
    providerThreads: [providerThread],
    providerTurns: [
      {
        id: ProviderTurnId.make("context-turn"),
        providerThreadId,
        nodeId: NodeId.make("context-node"),
        runAttemptId: null,
        nativeTurnRef: null,
        ordinal: 1,
        status: "completed" as const,
        startedAt: v2Now,
        completedAt: v2Now,
        tokenUsage,
      },
    ],
  };
}

describe("composer context display", () => {
  it("uses the same current-window report for turn and ACP telemetry", () => {
    const projection = projectionWithUsage();
    const acpProjection = {
      ...projection,
      providerTurns: [],
      providerThreads: [{ ...providerThread, contextUsage: usage }],
    };
    for (const input of [projection, acpProjection]) {
      const display = deriveContextWindowDisplay(input);
      expect(display).toMatchObject({ status: "ready", usage: { usedPercentage: 42 } });
      expect(contextWindowCopy(display, "en")).toEqual({
        label: "Context 42%",
        detail: "42,000 / 100,000 tokens",
      });
    }
  });

  it("distinguishes missing telemetry, a real zero, and an unknown window size", () => {
    expect(deriveContextWindowDisplay(null).status).toBe("unavailable");
    expect(deriveContextWindowDisplay(v2Projection).status).toBe("unavailable");
    const { modelSelection: _, ...legacyUsage } = usage;
    expect(deriveContextWindowDisplay(projectionWithUsage(legacyUsage)).status).toBe("unavailable");
    expect(
      deriveContextWindowDisplay(projectionWithUsage({ ...usage, usedTokens: 0 })),
    ).toMatchObject({ status: "ready", usage: { usedPercentage: 0 } });
    const unknownLimit = deriveContextWindowDisplay(
      projectionWithUsage({ ...usage, maxTokens: null }),
    );
    expect(contextWindowCopy(unknownLimit, "en")).toEqual({
      label: "Context: 42K tokens",
      detail: "42,000 tokens used. Window limit unavailable.",
    });
  });

  it("waits for the selected model's report and never borrows another instance's usage", () => {
    const next = { ...selection, model: "next-model" };
    expect(deriveContextWindowDisplay(projectionWithUsage(), next).status).toBe("updating");
    expect(
      deriveContextWindowDisplay(projectionWithUsage({ ...usage, modelSelection: next }), next)
        .status,
    ).toBe("ready");
    expect(
      deriveContextWindowDisplay(projectionWithUsage(), {
        ...selection,
        instanceId: ProviderInstanceId.make("another-account"),
      }).status,
    ).toBe("updating");
    expect(
      deriveContextWindowDisplay({
        ...projectionWithUsage(),
        thread: v2Projection.thread,
      }).status,
    ).toBe("unavailable");
  });

  it("invalidates a report when the same model's window option changes", () => {
    const next = { ...selection, options: [{ id: "contextWindow", value: "1m" }] };
    expect(deriveContextWindowDisplay(projectionWithUsage(), next).status).toBe("updating");
    expect(
      deriveContextWindowDisplay(
        projectionWithUsage({
          ...usage,
          modelSelection: next,
          maxTokens: 1_000_000,
        }),
        next,
      ),
    ).toMatchObject({ status: "ready", usage: { usedPercentage: 4.2 } });
  });

  it("accepts the same model with Web and mobile fast-mode defaults", () => {
    const webSelection = { ...selection, options: [{ id: "fastMode", value: false }] };
    expect(deriveContextWindowDisplay(projectionWithUsage(), webSelection).status).toBe("ready");
  });

  it("waits through compaction until a post-compaction count or report arrives", () => {
    const projection = { ...projectionWithUsage(), visibleTurnItems: [compaction] };
    expect(deriveContextWindowDisplay(projection).status).toBe("updating");
    expect(
      deriveContextWindowDisplay({
        ...projection,
        visibleTurnItems: [{ ...compaction, item: { ...compaction.item, status: "running" } }],
      }).status,
    ).toBe("updating");
    expect(
      deriveContextWindowDisplay({
        ...projection,
        visibleTurnItems: [{ ...compaction, item: { ...compaction.item, afterTokenCount: 500 } }],
      }),
    ).toMatchObject({ status: "ready", usage: { usedTokens: 500 } });
    expect(
      deriveContextWindowDisplay({
        ...projectionWithUsage({
          ...usage,
          usedTokens: 600,
          updatedAt: "2026-06-20T00:02:00.000Z",
        }),
        visibleTurnItems: [compaction],
      }),
    ).toMatchObject({ status: "ready", usage: { usedTokens: 600 } });
  });

  it("ignores a retired conversation's compaction and usage", () => {
    const projection = projectionWithUsage();
    expect(
      deriveContextWindowDisplay({
        ...projection,
        providerThreads: [
          { ...providerThread, id: ProviderThreadId.make("retired") },
          providerThread,
        ],
        visibleTurnItems: [
          {
            ...compaction,
            item: { ...compaction.item, providerThreadId: ProviderThreadId.make("retired") },
          },
        ],
      }),
    ).toMatchObject({ status: "ready", usage: { usedTokens: 42_000 } });
  });

  it("drops a rewound turn's context usage and falls back to the last kept turn", () => {
    const keptRunId = RunId.make("kept-run");
    const rewoundRunId = RunId.make("rewound-run");
    const keptAttemptId = RunAttemptId.make("kept-attempt");
    const rewoundAttemptId = RunAttemptId.make("rewound-attempt");
    const base = projectionWithUsage();
    const keptTurn = {
      ...base.providerTurns[0]!,
      id: ProviderTurnId.make("kept-turn"),
      runAttemptId: keptAttemptId,
      ordinal: 1,
      tokenUsage: { ...usage, usedTokens: 15_000, updatedAt: "2026-06-20T00:00:00.000Z" },
    };
    const rewoundTurn = {
      ...base.providerTurns[0]!,
      id: ProviderTurnId.make("rewound-turn"),
      runAttemptId: rewoundAttemptId,
      ordinal: 2,
      tokenUsage: { ...usage, usedTokens: 84_000, updatedAt: "2026-06-20T00:01:00.000Z" },
    };
    const makeRun = (id: RunId, ordinal: number, status: "completed" | "rolled_back") => ({
      id,
      threadId: v2Projection.thread.id,
      ordinal,
      providerInstanceId: selection.instanceId,
      modelSelection: selection,
      providerThreadId,
      userMessageId: MessageId.make(`msg-${ordinal}`),
      rootNodeId: NodeId.make(`node-${ordinal}`),
      activeAttemptId: null,
      status,
      requestedAt: v2Now,
      startedAt: v2Now,
      completedAt: v2Now,
      checkpointId: null,
      contextHandoffId: null,
    });
    const makeAttempt = (id: RunAttemptId, runId: RunId, providerTurnId: ProviderTurnId) => ({
      id,
      runId,
      attemptOrdinal: 1,
      rootNodeId: NodeId.make(`attempt-node-${id}`),
      providerInstanceId: selection.instanceId,
      providerThreadId,
      providerTurnId,
      reason: "initial" as const,
      status: "completed" as const,
      startedAt: v2Now,
      completedAt: v2Now,
      error: null,
    });

    expect(
      deriveContextWindowDisplay({
        ...base,
        runs: [makeRun(keptRunId, 1, "completed"), makeRun(rewoundRunId, 2, "rolled_back")],
        attempts: [
          makeAttempt(keptAttemptId, keptRunId, keptTurn.id),
          makeAttempt(rewoundAttemptId, rewoundRunId, rewoundTurn.id),
        ],
        providerTurns: [keptTurn, rewoundTurn],
      }),
    ).toMatchObject({ status: "ready", usage: { usedTokens: 15_000 } });

    expect(
      deriveContextWindowDisplay({
        ...base,
        runs: [makeRun(rewoundRunId, 1, "rolled_back")],
        attempts: [makeAttempt(rewoundAttemptId, rewoundRunId, rewoundTurn.id)],
        providerTurns: [rewoundTurn],
      }),
    ).toEqual({ status: "unavailable", usage: null });
  });
});

describe("context report freshness", () => {
  it("does not refresh an ACP usage report when thread metadata changes", () => {
    const providerThread = {
      id: providerThreadId,
      contextUsage: { usedTokens: 80_000, maxTokens: 100_000, updatedAt: reportedAt },
      updatedAt: DateTime.makeUnsafe("2026-06-20T00:02:00.000Z"),
    };
    expect(deriveLatestContextWindowSnapshot([compaction], null, providerThread)).toBeNull();
    expect(deriveLatestContextWindowSnapshot([], null, providerThread)?.updatedAt).toBe(reportedAt);
  });

  it("treats a zero window limit as unknown", () => {
    const usage = { usedTokens: 50, maxTokens: 0, updatedAt: DateTime.formatIso(v2Now) };
    expect(deriveLatestContextWindowSnapshot([], usage)).toMatchObject({
      usedTokens: 50,
      maxTokens: null,
      usedPercentage: null,
      remainingTokens: null,
    });
    expect(
      deriveLatestContextWindowSnapshot(
        [{ ...compaction, item: { ...compaction.item, afterTokenCount: 500 } }],
        usage,
      ),
    ).toMatchObject({ usedTokens: 500, maxTokens: null, remainingTokens: null });
  });
});
