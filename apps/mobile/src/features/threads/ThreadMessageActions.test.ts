import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { collapsedPlanPreviewMarkdown } from "@t3tools/shared/proposedPlanText";
import { describe, expect, it } from "vite-plus/test";

import { buildOpeningAssistantCitation } from "./threadMessageActions.logic";

describe("ThreadMessageActions helpers", () => {
  it("builds an opening citation selector bounded to 160 characters", () => {
    const citation = buildOpeningAssistantCitation({
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("msg-1"),
      text: `  First sentence.\n\nSecond paragraph with ${"word ".repeat(50)}end.`,
    });
    expect(citation).not.toBeNull();
    expect(citation?.text.length).toBeLessThanOrEqual(160);
    expect(citation?.start).toBe(0);
    expect(citation?.end).toBe(citation?.text.length);
    expect(citation?.messageId).toBe(MessageId.make("msg-1"));
    expect(
      buildOpeningAssistantCitation({
        environmentId: EnvironmentId.make("env-1"),
        threadId: ThreadId.make("thread-1"),
        messageId: MessageId.make("msg-1"),
        text: "   \n  ",
      }),
    ).toBeNull();
  });

  it("closes open code fences when collapsing long plan markdown", () => {
    const plan = [
      "# Implementation Plan",
      "",
      "```ts",
      ...Array.from({ length: 15 }, (_, index) => `const line${index} = ${index};`),
      "```",
    ].join("\n");
    const preview = collapsedPlanPreviewMarkdown(plan, 6);
    expect(preview).toContain("```ts");
    expect(preview).toContain("\n```\n\n...");
  });
});
