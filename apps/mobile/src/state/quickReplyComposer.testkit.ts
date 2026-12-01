import { expect, it } from "vite-plus/test";
import type { DraftComposerImageAttachment } from "../lib/composerImages";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { useThreadComposerState } from "./use-thread-composer-state";

interface Fixture {
  grantedEnvironments: Set<string>;
  draft: { text: string; attachments: DraftComposerImageAttachment[] };
  pendingRequests: PendingThreadRequests;
  enqueue: () => Promise<void>;
  clearDraft: () => void;
}
export function quickReplyComposerCases(
  state: Fixture,
  mount: () => ReturnType<typeof useThreadComposerState>,
) {
  it("keeps pending attachments and the draft when sending a saved reply twice", async () => {
    state.grantedEnvironments.add("secondary");
    state.pendingRequests = { approvals: [], userInputs: [] };
    const attachment = { id: "pending" } as DraftComposerImageAttachment;
    state.draft.attachments = [attachment];
    const composer = mount();
    for (const text of [" Test\nfirst ", "/clear"]) {
      expect(await composer.onSendMessage(undefined, undefined, undefined, text)).toBe("message");
      expect(state.enqueue).toHaveBeenLastCalledWith(
        expect.objectContaining({ text, attachments: [], restoreToDraft: false }),
      );
    }
    expect(state.clearDraft).not.toHaveBeenCalled();
    expect(state.draft.text).toBe("Keep my draft");
    expect(state.draft.attachments).toEqual([attachment]);
  });
  it("keeps a connected read-only task's draft instead of queueing it with another environment's grant", async () => {
    const composer = mount();
    expect(await composer.onSendMessage()).toBeNull();
    expect(await composer.onSendMessage(undefined, undefined, undefined, "Saved")).toBeNull();
    expect(state.enqueue).not.toHaveBeenCalled();
    expect(state.clearDraft).not.toHaveBeenCalled();
    composer.onChangeDraftMessage("Edited locally");
    expect(state.draft.text).toBe("Edited locally");
  });

  it("rechecks pending approvals before queueing a saved reply", async () => {
    state.grantedEnvironments.add("secondary");
    expect(await mount().onSendMessage(undefined, undefined, undefined, "Saved")).toBeNull();
    expect(state.enqueue).not.toHaveBeenCalled();
    expect(state.clearDraft).not.toHaveBeenCalled();
  });
}
