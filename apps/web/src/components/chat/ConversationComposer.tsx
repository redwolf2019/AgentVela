import { resolveComposerDispatchMode } from "@t3tools/client-runtime/state/composer-dispatch";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { ChatComposer, type ChatComposerProps } from "./ChatComposer";
import { QuickRepliesButton } from "./QuickReplies";
import type { useComposerSend } from "./useComposerSend";

export type { ChatComposerHandle } from "./ChatComposer";

type Props = Omit<ChatComposerProps, "onSend"> & {
  onSend: ReturnType<typeof useComposerSend>["onSend"];
};

export function ConversationComposer(props: Props) {
  const gt = useGT();
  const busy =
    props.isSendBusy ||
    props.editingQueuedAttachments !== null ||
    props.pendingApprovals.length > 0 ||
    props.pendingUserInputs.length > 0;
  const reason =
    props.sendDisabledReason ??
    (props.environmentUnavailable !== null
      ? gt("Not connected")
      : busy
        ? gt("Sending is unavailable right now.")
        : null);
  const send = async (text: string) => {
    const mode = resolveComposerDispatchMode({
      running: props.phase === "running" || props.phase === "connecting",
      activeTurnDefault: props.settings.followUpBehavior,
      canSteer: props.canSteer,
      alternateModifier: false,
    });
    return (await props.onSend(undefined, mode, "foreground", undefined, undefined, text)) === true;
  };
  return (
    <>
      {props.routeKind === "server" && (
        <QuickRepliesButton
          key={scopedThreadKey(props.routeThreadRef)}
          environmentId={props.environmentId}
          disabledReason={reason}
          send={send}
        />
      )}
      <ChatComposer {...props} />
    </>
  );
}
