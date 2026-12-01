import { useStableCallback } from "../../hooks/useStableCallback";
import { useAtomValue } from "@effect/atom-react";
import {
  type QuickReplyPanel,
  openQuickReplyPanel,
  quickReplyFailure,
} from "@t3tools/client-runtime/state/quick-replies";
import { QUICK_REPLY_LENGTH, type EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { BookmarkPlusIcon, MessagesSquareIcon, MoreHorizontalIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { quickReplies } from "~/state/quickReplies";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

interface Props {
  environmentId: EnvironmentId;
  disabledReason: string | null;
  send(text: string): Promise<boolean>;
}

export function SaveQuickReply({
  environmentId,
  text,
}: {
  environmentId: EnvironmentId;
  text: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const canWrite = useAtomValue(quickReplies.permissionAtom(environmentId));
  const label = gt("Save as quick reply");
  return canWrite && text.trim() ? (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      aria-label={label}
      title={label}
      onClick={async () => {
        if (text.length > QUICK_REPLY_LENGTH) {
          toastManager.add({
            type: "error",
            title: gt("This message is too long to save as a quick reply."),
          });
          return;
        }
        try {
          await quickReplies.change(environmentId, { _tag: "add", text });
          toastManager.add({ type: "success", title: gt("Quick reply saved") });
        } catch (error) {
          toastManager.add({
            type: "error",
            title: quickReplyFailure(error, m),
          });
        }
      }}
    >
      <BookmarkPlusIcon />
    </Button>
  ) : null;
}

export function QuickRepliesButton(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <div className="absolute end-2 bottom-full z-20 mb-1">
      <Button
        type="button"
        size="icon-sm-pill"
        variant="outline"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={gt("Quick replies")}
        title={gt("Quick replies")}
        onClick={() => setOpen(true)}
      >
        <MessagesSquareIcon />
      </Button>
      {open && <ReplyDialog {...props} close={() => setOpen(false)} />}
    </div>
  );
}

function ReplyDialog(props: Props & { close(): void }) {
  const gt = useGT(),
    m = useMessages();
  const canWrite = useAtomValue(quickReplies.permissionAtom(props.environmentId));
  const [panel] = useState(() => openQuickReplyPanel(quickReplies, props.environmentId, m));
  const view = useSyncExternalStore(panel.subscribe, panel.snapshot);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{gt("Quick replies")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3">
            {view.description(m) && (
              <p className="line-clamp-3 whitespace-pre-wrap text-sm">{view.description(m)}</p>
            )}
            {view.code && <output className="select-all font-mono">{view.code}</output>}
            <ReplyRows {...props} panel={panel} view={view} canWrite={canWrite} />
            <ReplyForm panel={panel} view={view} />
            <div role="status" className="text-sm">
              {view.busy ? gt("Loading…") : view.notice}
            </div>
            <div className="flex flex-wrap gap-2">
              {view.controls(m, canWrite).map((c) => (
                <Button
                  key={c.label}
                  size="sm"
                  variant="outline"
                  disabled={view.busy || c.disabled}
                  onClick={c.activate}
                >
                  {c.label}
                </Button>
              ))}
            </div>
          </div>
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}

type PanelProps = { panel: QuickReplyPanel; view: ReturnType<QuickReplyPanel["snapshot"]> };
function ReplyRows(props: Props & PanelProps & { close(): void; canWrite: boolean }) {
  const { panel, view, canWrite } = props;
  const m = useMessages();
  const gt = useGT();
  const deliver = useStableCallback(
    async (text: string) => !props.disabledReason && props.send(text),
  );
  return (
    <>
      {view.page === "list" && (
        <>
          <p className="text-xs text-muted-foreground">{props.disabledReason}</p>
          {view.list?.replies.map((reply) => (
            <div key={reply.id} className="flex items-center gap-1">
              <button
                type="button"
                disabled={view.busy || !!props.disabledReason}
                className="min-w-0 flex-1 truncate rounded-md px-2 py-2 text-start hover:bg-muted disabled:opacity-60"
                onClick={() => void panel.send(reply, deliver, props.close, m)}
              >
                {reply.text}
              </button>
              {canWrite && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt("Reply options")}
                  disabled={view.busy}
                  onClick={() => panel.options(reply)}
                >
                  <MoreHorizontalIcon />
                </Button>
              )}
            </div>
          ))}
        </>
      )}
    </>
  );
}
function ReplyForm({ panel, view }: PanelProps) {
  const gt = useGT();
  const field = view.page === "edit" ? gt("Reply text") : gt("Pairing code");
  return (
    <>
      {view.page === "devices" &&
        view.list?.devices.map((d) => (
          <div key={d.id} className="flex items-center justify-between gap-2">
            <span>
              {d.id.slice(0, 8)} {d.current && gt("This device")}
            </span>
            {!d.current && (
              <Button
                size="sm"
                variant="outline"
                disabled={view.busy}
                onClick={() => panel.unlink(d.id)}
              >
                {gt("Remove device")}
              </Button>
            )}
          </div>
        ))}
      {["edit", "request", "confirm"].includes(view.page) && (
        <label className="grid gap-1 text-sm">
          {field}
          <Textarea
            value={view.text}
            disabled={view.busy}
            rows={view.page === "edit" ? 4 : 1}
            maxLength={view.page === "edit" ? QUICK_REPLY_LENGTH : 32}
            onChange={(e) => panel.input(e.target.value)}
          />
        </label>
      )}
    </>
  );
}
