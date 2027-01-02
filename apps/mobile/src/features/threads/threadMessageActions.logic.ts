import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
  type EnvironmentId,
  type MessageId,
  type ThreadId,
} from "@t3tools/contracts";
import { createAssistantTextSelector } from "@t3tools/shared/assistantCitations";

export function buildOpeningAssistantCitation(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly text: string;
}): AssistantCitation | null {
  const normalized = input.text.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  const maxOpening = Math.min(normalized.length, Math.min(160, ASSISTANT_CITATION_MAX_TEXT_LENGTH));
  const snippet = normalized.slice(0, maxOpening).trim();
  if (!snippet) return null;
  const selector = createAssistantTextSelector(normalized, 0, snippet.length);
  if (!selector) return null;
  return {
    version: 1,
    environmentId: input.environmentId,
    threadId: input.threadId,
    messageId: input.messageId,
    ...selector,
    text: snippet,
  };
}
