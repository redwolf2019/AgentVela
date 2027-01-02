import { DesktopOpenRemoteEditorInputSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { openRemoteEditor as launchRemoteEditor } from "../../electron/openRemoteEditor.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const openRemoteEditor = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.OPEN_REMOTE_EDITOR_CHANNEL,
  payload: DesktopOpenRemoteEditorInputSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.openRemoteEditor")(function* (input) {
    return yield* launchRemoteEditor(input);
  }),
});
