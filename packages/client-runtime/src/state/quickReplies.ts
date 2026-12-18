import { QuickReplyPanel } from "./quickReplyPanel.ts";
import type { MFunctionType } from "gt-i18n/types";
import { type EnvironmentId, type QuickReplyAction, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

export function createQuickReplies<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  registry: AtomRegistry.AtomRegistry,
  deviceKeyFor: (id: EnvironmentId) => Promise<string>,
) {
  const read = createEnvironmentRpcCommand(runtime, {
    label: "quick-replies:list",
    tag: "quickReplies.list",
  });
  const update = createEnvironmentRpcCommand(runtime, {
    label: "quick-replies:change",
    tag: "quickReplies.change",
  });
  return {
    permissionAtom: update.permissionAtom,
    async list(environmentId: EnvironmentId, signal?: AbortSignal) {
      const deviceKey = await deviceKeyFor(environmentId);
      return Effect.runPromise(
        read
          .run(registry, { environmentId, input: { deviceKey } })
          .pipe(Effect.timeout("10 seconds")),
        { signal },
      );
    },
    async change(environmentId: EnvironmentId, action: QuickReplyAction, signal?: AbortSignal) {
      const deviceKey = await deviceKeyFor(environmentId);
      return Effect.runPromise(
        update
          .run(registry, { environmentId, input: { deviceKey, action } })
          .pipe(Effect.timeout("10 seconds")),
        { signal },
      );
    },
  };
}

export { QuickReplyPanel, quickReplyFailure } from "./quickReplyPanel.ts";
export {
  QUICK_REPLY_BUTTON_MARGIN,
  QUICK_REPLY_DRAG_SLOP,
  QuickReplyFloatingPosition,
  clampQuickReplyFloatingPoint,
  resolveQuickReplyFloatingPoint,
  toQuickReplyFloatingPosition,
} from "./quickReplyFloating.ts";

export function makeQuickReplyRequestGuard(
  registry: AtomRegistry.AtomRegistry,
  details: Pick<ReturnType<typeof createEnvironmentThreadDetailAtoms>, "pendingRequestsAtom">,
) {
  return (environmentId: EnvironmentId, threadId: ThreadId) => {
    const pending = registry.get(details.pendingRequestsAtom({ environmentId, threadId }));
    return Boolean(pending?.approvals.length || pending?.userInputs.length);
  };
}

export function openQuickReplyPanel(
  api: Pick<ReturnType<typeof createQuickReplies>, "list" | "change">,
  environmentId: EnvironmentId,
  resolve: MFunctionType,
) {
  return new QuickReplyPanel(
    {
      list: (signal) => api.list(environmentId, signal),
      change: (action, signal) => api.change(environmentId, action, signal),
    },
    resolve,
  );
}
