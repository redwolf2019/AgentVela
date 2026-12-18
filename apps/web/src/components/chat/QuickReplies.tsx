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
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { quickReplies } from "~/state/quickReplies";
import { useChatCanvas } from "./ChatCanvasContext";
import {
  QUICK_REPLIES_POSITION_KEY,
  StoredQuickReplyPosition,
  createQuickReplyDrag,
  quickReplyFloatingStyle,
} from "./quickReplyDrag";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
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

function quickReplyContainerClass(hasPosition: boolean, hasHost: boolean): string {
  return cn(
    "z-30 touch-none [-webkit-app-region:no-drag] [&_button]:cursor-grab [&_button:active]:cursor-grabbing",
    !hasPosition
      ? "absolute end-2 bottom-full mb-1"
      : hasHost
        ? "pointer-events-auto absolute"
        : "fixed",
  );
}

function QuickReplyTriggerPopover(
  props: Props & { open: boolean; onOpenChange(open: boolean): void },
) {
  const gt = useGT();
  return (
    <Popover modal={false} open={props.open} onOpenChange={props.onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="icon-sm-pill"
            variant="outline"
            aria-label={gt("Quick replies")}
            title={gt("Quick replies")}
          />
        }
      >
        <MessagesSquareIcon />
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" width="md">
        <PopoverTitle>{gt("Quick replies")}</PopoverTitle>
        {props.open && <ReplyContent {...props} close={() => props.onOpenChange(false)} />}
      </PopoverPopup>
    </Popover>
  );
}

export function QuickRepliesButton(props: Props) {
  const host = useChatCanvas()?.element ?? null;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useLocalStorage(
    QUICK_REPLIES_POSITION_KEY,
    null,
    StoredQuickReplyPosition,
  );
  const [drag] = useState(createQuickReplyDrag);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tears down active window drag listeners and body cursor styles if the button unmounts mid-drag
  useEffect(() => () => drag.cancel(), [drag]);

  const buttonNode = (
    <div
      ref={boxRef}
      style={position ? quickReplyFloatingStyle(position) : undefined}
      onPointerDown={(event) => {
        if (!boxRef.current) return;
        drag.begin(event, boxRef.current, {
          host,
          onDragStart: () => setOpen(false),
          onCommit: setPosition,
        });
      }}
      onKeyDownCapture={(event) => {
        if (event.key === "Enter" || event.key === " ") drag.clearSuppressedClick();
      }}
      onClickCapture={(event) => {
        if (
          event.target instanceof Node &&
          event.currentTarget.contains(event.target) &&
          drag.consumeSuppressedClick()
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      className={quickReplyContainerClass(position !== null, host !== null)}
    >
      <QuickReplyTriggerPopover {...props} open={open} onOpenChange={setOpen} />
    </div>
  );

  return position !== null && host !== null ? createPortal(buttonNode, host) : buttonNode;
}

function ReplyContent(props: Props & { close(): void }) {
  const gt = useGT(),
    m = useMessages();
  const canWrite = useAtomValue(quickReplies.permissionAtom(props.environmentId));
  const [panel] = useState(() => openQuickReplyPanel(quickReplies, props.environmentId, m));
  const view = useSyncExternalStore(panel.subscribe, panel.snapshot);

  return (
    <div className="mt-3 grid gap-3">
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
          {props.disabledReason && (
            <p className="text-xs text-muted-foreground">{props.disabledReason}</p>
          )}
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
