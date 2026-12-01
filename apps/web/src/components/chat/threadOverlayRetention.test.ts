import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { guestShareDialogThreadAtom, openGuestShareDialog } from "./guestShareDialogState";
import { retainThreadOverlaysForThread } from "./threadOverlayRetention";

it("closes the guest share dialog when the route leaves its thread", () => {
  appAtomRegistry.reset();
  const threadA = {
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("thread"),
  };
  const threadB = { ...threadA, threadId: ThreadId.make("other-thread") };
  openGuestShareDialog(threadA);

  retainThreadOverlaysForThread(scopedThreadKey(threadA));
  expect(appAtomRegistry.get(guestShareDialogThreadAtom)).toEqual(threadA);

  retainThreadOverlaysForThread(scopedThreadKey(threadB));
  expect(appAtomRegistry.get(guestShareDialogThreadAtom)).toBeNull();
  appAtomRegistry.reset();
});
