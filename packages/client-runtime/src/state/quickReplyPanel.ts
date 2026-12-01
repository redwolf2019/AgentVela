import {
  QuickReplyError,
  QUICK_REPLY_LENGTH,
  type QuickReplyAction,
  type QuickReplyList,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
type QuickReplyPage =
  | "list"
  | "actions"
  | "edit"
  | "delete"
  | "devices"
  | "request"
  | "confirm"
  | "remove";

const isQuickReplyError = Schema.is(QuickReplyError);
export function quickReplyFailure(error: unknown, m: MFunctionType): string {
  if (isQuickReplyError(error)) {
    switch (error.reason) {
      case "duplicate":
        return m(msg("Already in the quick replies list."));
      case "limit":
        return m(msg("The reply or device limit has been reached."));
      case "changed":
        return m(msg("This reply has changed. Choose it again."));
      case "code":
        return m(msg("The pairing code is invalid or expired."));
      case "shared":
        return m(msg("This device already belongs to a shared list."));
    }
  }
  return m(msg("Could not access quick replies. Try again."));
}

type Reply = QuickReplyList["replies"][number];
interface PanelApi {
  list(signal: AbortSignal): Promise<QuickReplyList>;
  change(action: QuickReplyAction, signal: AbortSignal): Promise<{ readonly code: string | null }>;
}
interface Control {
  label: string;
  activate(): void;
  disabled?: boolean;
}
export class QuickReplyPanel {
  page: QuickReplyPage = "list";
  list: QuickReplyList | null = null;
  selected: Reply | null = null;
  device = "";
  text = "";
  notice = "";
  code = "";
  private codeFromInvite = false;
  busy = false;
  private active: AbortController | null = null;
  private view = this.makeView();
  private makeView() {
    return {
      page: this.page,
      list: this.list,
      text: this.text,
      notice: this.notice,
      code: this.code,
      busy: this.busy,
      controls: (m: MFunctionType, writable: boolean) => this.controls(m, writable),
      description: (m: MFunctionType) => this.description(m),
    };
  }
  private listeners = new Set<() => void>();
  private readonly api: PanelApi;
  private readonly resolve: MFunctionType;
  constructor(api: PanelApi, resolve: MFunctionType) {
    this.api = api;
    this.resolve = resolve;
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    if (this.listeners.size === 1) void this.refresh();
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0) this.close();
    };
  };
  snapshot = () => this.view;
  private notify() {
    this.view = this.makeView();
    for (const fn of this.listeners) fn();
  }
  close() {
    this.active?.abort();
    this.active = null;
    this.busy = false;
  }
  go(page: QuickReplyPage, text = "") {
    this.page = page;
    this.text = text;
    this.notice = "";
    this.code = "";
    this.notify();
  }
  input(text: string) {
    this.text = text;
    this.notify();
  }
  options(reply: Reply) {
    this.selected = reply;
    this.go("actions");
  }
  unlink(id: string) {
    this.device = id;
    this.go("remove");
  }
  private async run(work: (signal: AbortSignal) => Promise<void>) {
    if (this.busy) return;
    const controller = new AbortController();
    this.active = controller;
    this.busy = true;
    this.notice = "";
    this.notify();
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) this.notice = quickReplyFailure(error, this.resolve);
    } finally {
      if (this.active === controller) {
        this.busy = false;
        this.active = null;
        this.notify();
      }
    }
  }
  refresh = () =>
    this.run(async (signal) => {
      const list = await this.api.list(signal);
      if (!signal.aborted) this.list = list;
    });
  send(
    reply: Reply,
    deliver: (text: string) => Promise<boolean>,
    done: () => void,
    m: MFunctionType,
  ) {
    return this.run(async (signal) => {
      const list = await this.api.list(signal);
      if (signal.aborted) return;
      this.list = list;
      if (!list.replies.some((r) => r.id === reply.id && r.revision === reply.revision)) {
        this.notice = m(msg("This reply has changed. Choose it again."));
        return;
      }
      if (await deliver(reply.text)) {
        if (!signal.aborted) done();
      } else this.notice = m(msg("Sending is unavailable right now."));
    });
  }
  private change(action: QuickReplyAction, page: QuickReplyPage) {
    return this.run(async (signal) => {
      const result = await this.api.change(action, signal);
      if (signal.aborted) return;
      this.go(page);
      this.code = result.code ?? "";
      this.codeFromInvite = action._tag === "invite";
      const list = await this.api.list(signal);
      if (!signal.aborted) this.list = list;
    });
  }
  private pairingControls(m: MFunctionType): Control[] {
    const code = this.text.replace(/[\s-]/g, "").toUpperCase();
    const invalid = !/^[A-F0-9]{16}$/.test(code);
    switch (this.page) {
      case "request":
        return [
          {
            label: m(msg("Request to merge lists")),
            disabled: invalid,
            activate: () => void this.change({ _tag: "request", code }, "devices"),
          },
        ];
      case "confirm":
        return [
          {
            label: m(msg("Confirm and merge lists")),
            disabled: invalid,
            activate: () => void this.change({ _tag: "confirm", code }, "devices"),
          },
        ];
      case "remove":
        return [
          {
            label: m(msg("Remove device")),
            activate: () => void this.change({ _tag: "remove", id: this.device }, "devices"),
          },
        ];
      default:
        return [
          {
            label: m(msg("Invite a device")),
            activate: () => void this.change({ _tag: "invite" }, "devices"),
          },
          { label: m(msg("Join existing list")), activate: () => this.go("request") },
          { label: m(msg("Confirm a device")), activate: () => this.go("confirm") },
        ];
    }
  }
  private controls(m: MFunctionType, writable: boolean): Control[] {
    const actions = writable ? this.actions(m) : [];
    if (this.page !== "list")
      actions.push({
        label: m(msg("Back")),
        activate: () => {
          this.go("list");
          void this.refresh();
        },
      });
    if (this.page === "list" || this.page === "devices")
      actions.push({ label: m(msg("Refresh")), activate: () => void this.refresh() });
    return actions;
  }
  private addReply = () => {
    this.selected = null;
    this.go("edit");
  };
  private actions(m: MFunctionType): Control[] {
    const reply = this.selected;
    switch (this.page) {
      case "list":
        return [
          { label: m(msg("Add reply")), activate: this.addReply },
          { label: m(msg("Linked devices")), activate: () => this.go("devices") },
        ];
      case "actions":
        return reply
          ? [
              { label: m(msg("Edit")), activate: () => this.go("edit", reply.text) },
              { label: m(msg("Delete")), activate: () => this.go("delete") },
            ]
          : [];
      case "edit":
        return [
          {
            label: m(msg("Save")),
            disabled: !this.text.trim() || this.text.length > QUICK_REPLY_LENGTH,
            activate: () =>
              void this.change(
                reply
                  ? { _tag: "edit", id: reply.id, revision: reply.revision, text: this.text }
                  : { _tag: "add", text: this.text },
                "list",
              ),
          },
        ];
      case "delete":
        return reply
          ? [
              {
                label: m(msg("Delete reply")),
                activate: () =>
                  void this.change(
                    { _tag: "delete", id: reply.id, revision: reply.revision },
                    "list",
                  ),
              },
            ]
          : [];
      default:
        return this.pairingControls(m);
    }
  }
  description(m: MFunctionType): string {
    if (this.code)
      return this.codeFromInvite
        ? m(
            msg(
              "On the joining device, choose Join existing list and enter this code within five minutes.",
            ),
          )
        : m(
            msg(
              "On the inviting device, choose Confirm a device and enter this code within five minutes.",
            ),
          );
    switch (this.page) {
      case "list":
        return this.list?.replies.length === 0
          ? m(msg("Add a reply or save one from a user message."))
          : "";
      case "actions":
        return this.selected?.text ?? "";
      case "delete":
        return m(msg("Delete this saved reply?"));
      case "remove":
        return m(
          msg("Remove device {device} from this list?", { device: this.device.slice(0, 8) }),
        );
      case "request":
        return m(
          msg(
            "Enter the invitation code from the other device. Your saved replies will be merged when that device confirms.",
          ),
        );
      case "confirm":
        return m(
          msg(
            "Check the code on the joining device before confirming. Both devices will share all saved replies.",
          ),
        );
      default:
        return "";
    }
  }
}
