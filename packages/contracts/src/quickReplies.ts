import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";

export const QUICK_REPLY_LIMIT = 64;
export const QUICK_REPLY_LENGTH = 4096;
const Body = Schema.NonEmptyString.check(
  Schema.isMaxLength(QUICK_REPLY_LENGTH),
  Schema.isPattern(/\S/),
);
const Id = Schema.String.check(Schema.isUUID());
const Code = Schema.String.check(Schema.isPattern(/^[A-F0-9]{16}$/));
const Reply = Schema.Struct({ id: Id, text: Body, revision: Id });
const Member = Schema.Struct({ id: Id, current: Schema.Boolean });

export const QuickReplyList = Schema.Struct({
  replies: Schema.Array(Reply).check(Schema.isMaxLength(QUICK_REPLY_LIMIT)),
  devices: Schema.Array(Member).check(Schema.isMaxLength(16)),
});
export type QuickReplyList = typeof QuickReplyList.Type;

const Action = Schema.Union([
  Schema.TaggedStruct("add", { text: Body }),
  Schema.TaggedStruct("edit", { id: Id, revision: Id, text: Body }),
  Schema.TaggedStruct("delete", { id: Id, revision: Id }),
  Schema.TaggedStruct("invite", {}),
  Schema.TaggedStruct("request", { code: Code }),
  Schema.TaggedStruct("confirm", { code: Code }),
  Schema.TaggedStruct("remove", { id: Id }),
]);
export type QuickReplyAction = typeof Action.Type;
export class QuickReplyError extends Schema.TaggedError<QuickReplyError>()("QuickReplyError", {
  reason: Schema.Literals(["duplicate", "limit", "changed", "code", "shared", "storage"]),
}) {
  override get message() {
    return {
      duplicate: "Already in the quick replies list.",
      limit: "The quick replies list or device limit has been reached.",
      changed: "The list has changed. Reopen it and try again.",
      code: "The pairing code is invalid or expired.",
      shared: "This device already belongs to a shared list.",
      storage: "Could not access quick replies.",
    }[this.reason];
  }
}

const error = Schema.Union([QuickReplyError, EnvironmentAuthorizationError]);
export const QuickRepliesRpcGroup = RpcGroup.make(
  Rpc.make("quickReplies.list", {
    payload: Schema.Struct({ deviceKey: Id }),
    success: QuickReplyList,
    error,
  }),
  Rpc.make("quickReplies.change", {
    payload: Schema.Struct({ deviceKey: Id, action: Action }),
    success: Schema.Struct({ code: Schema.NullOr(Code) }),
    error,
  }),
);
