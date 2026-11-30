import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { EnvironmentAuthorizationError } from "./auth.ts";

const Text = Schema.String.check(Schema.isMaxLength(4096));
const Sha = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/));
const Revision = Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{7,64}$/));
const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000_000 }));
const Timestamp = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 253402300799 }));
const RelativePath = Text.check(
  Schema.makeFilter(
    (path) =>
      !path.includes("\0") &&
      !path.startsWith("/") &&
      !/^[A-Za-z]:/.test(path) &&
      !path.replaceAll("\\", "/").split("/").includes(".."),
  ),
);
export const GitHistoryTarget = Schema.Struct({
  cwd: Schema.NonEmptyString.check(Schema.isMaxLength(4096)),
});
export type GitHistoryTarget = typeof GitHistoryTarget.Type;
export const GitHistoryRef = Schema.Struct({
  name: Text,
  sha: Sha,
  kind: Schema.Literals(["local", "remote", "tag"]),
});
export const GitHistoryRepository = Schema.Struct({
  root: Text,
  head: Schema.NullOr(Sha),
  branch: Schema.NullOr(Text),
  shallow: Schema.Boolean,
  refs: Schema.Array(GitHistoryRef).check(Schema.isMaxLength(2000)),
  remotes: Schema.Array(Text).check(Schema.isMaxLength(100)),
  truncated: Schema.Boolean,
});
export type GitHistoryRepository = typeof GitHistoryRepository.Type;
export const GitHistoryLogInput = Schema.Struct({
  ...GitHistoryTarget.fields,
  tips: Schema.Array(Sha).check(Schema.isMaxLength(2001)),
  offset: Count,
  query: Schema.optional(Text),
  author: Schema.optional(Text),
  since: Schema.optional(Timestamp),
  until: Schema.optional(Timestamp),
  path: Schema.optional(RelativePath),
}).check(
  Schema.makeFilter(
    (input) => input.since === undefined || input.until === undefined || input.since <= input.until,
  ),
);
export type GitHistoryLogInput = typeof GitHistoryLogInput.Type;
export const GitHistoryCommit = Schema.Struct({
  sha: Sha,
  parents: Schema.Array(Sha),
  author: Text,
  authorEmail: Text,
  authoredAt: Text,
  committer: Text,
  committerEmail: Text,
  committedAt: Text,
  subject: Schema.String,
});
export type GitHistoryCommit = typeof GitHistoryCommit.Type;
export const GitHistoryLog = Schema.Struct({
  commits: Schema.Array(GitHistoryCommit).check(Schema.isMaxLength(100)),
  nextOffset: Schema.NullOr(Count),
});
export type GitHistoryLog = typeof GitHistoryLog.Type;
export const GitHistoryDetailInput = Schema.Struct({
  ...GitHistoryTarget.fields,
  revision: Revision,
  parent: Schema.optional(Sha),
});
export type GitHistoryDetailInput = typeof GitHistoryDetailInput.Type;
export const GitHistoryFile = Schema.Struct({
  path: Text,
  oldPath: Schema.NullOr(Text),
  status: Text,
});
export type GitHistoryFile = typeof GitHistoryFile.Type;
export const GitHistoryDetail = Schema.Struct({
  commit: GitHistoryCommit,
  message: Schema.String,
  parent: Schema.NullOr(Sha),
  comparisonUnavailable: Schema.Boolean,
  files: Schema.Array(GitHistoryFile).check(Schema.isMaxLength(5000)),
  truncated: Schema.Boolean,
});
export type GitHistoryDetail = typeof GitHistoryDetail.Type;
export const GitHistoryDiffInput = Schema.Struct({
  ...GitHistoryDetailInput.fields,
  path: RelativePath,
});
export type GitHistoryDiffInput = typeof GitHistoryDiffInput.Type;
export const GitHistoryDiff = Schema.Struct({ patch: Schema.String, truncated: Schema.Boolean });
export type GitHistoryDiff = typeof GitHistoryDiff.Type;
export const GitHistoryFetchInput = Schema.Struct({
  ...GitHistoryTarget.fields,
  remote: Schema.optional(Text),
});
export type GitHistoryFetchInput = typeof GitHistoryFetchInput.Type;
export const GitHistoryFetchResult = Schema.Array(
  Schema.Struct({ remote: Text, error: Schema.NullOr(Text) }),
);
export type GitHistoryFetchResult = typeof GitHistoryFetchResult.Type;
export class GitHistoryError extends Schema.TaggedError<GitHistoryError>()("GitHistoryError", {
  reason: Schema.Literals([
    "git",
    "invalidRevision",
    "invalidParent",
    "invalidPath",
    "invalidRemote",
    "outputLimit",
    "invalidOutput",
  ]),
}) {
  static fromCause(reason: GitHistoryError["reason"], cause: unknown) {
    return Object.defineProperty(new GitHistoryError({ reason }), "cause", { value: cause });
  }
  override get message() {
    return {
      git: "Git could not read this repository. Check its path, permissions and connection, then retry.",
      invalidRevision: "The commit is missing or ambiguous. Refresh the history and try again.",
      invalidParent: "The comparison commit is not a parent of this commit.",
      invalidPath: "The file is not part of this commit's changes.",
      invalidRemote: "The selected remote no longer exists. Refresh the repository.",
      outputLimit: "The Git result exceeds the preview limit. Narrow the filters and retry.",
      invalidOutput: "Git returned an unreadable history result.",
    }[this.reason];
  }
}
export const GIT_HISTORY_METHODS = {
  repository: "git.history.repository",
  log: "git.history.log",
  detail: "git.history.detail",
  diff: "git.history.diff",
  fetch: "git.history.fetch",
} as const;
const Error = Schema.Union([GitHistoryError, EnvironmentAuthorizationError]);
export const GitHistoryRpcGroup = RpcGroup.make(
  Rpc.make(GIT_HISTORY_METHODS.repository, {
    payload: GitHistoryTarget,
    success: GitHistoryRepository,
    error: Error,
  }),
  Rpc.make(GIT_HISTORY_METHODS.log, {
    payload: GitHistoryLogInput,
    success: GitHistoryLog,
    error: Error,
  }),
  Rpc.make(GIT_HISTORY_METHODS.detail, {
    payload: GitHistoryDetailInput,
    success: GitHistoryDetail,
    error: Error,
  }),
  Rpc.make(GIT_HISTORY_METHODS.diff, {
    payload: GitHistoryDiffInput,
    success: GitHistoryDiff,
    error: Error,
  }),
  Rpc.make(GIT_HISTORY_METHODS.fetch, {
    payload: GitHistoryFetchInput,
    success: GitHistoryFetchResult,
    error: Error,
  }),
);
