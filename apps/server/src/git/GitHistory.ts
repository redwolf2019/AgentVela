import {
  GitHistoryError,
  GitHistoryRepository,
  GitHistoryLog,
  GitHistoryDetail,
  type GitHistoryTarget,
  type GitHistoryLogInput,
  type GitHistoryDetailInput,
  type GitHistoryDiffInput,
  type GitHistoryDiff,
  type GitHistoryFetchInput,
  type GitHistoryFetchResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { HISTORY_FORMAT, parseHistoryCommits, parseHistoryFiles } from "./gitHistoryParsing.ts";

export class GitHistory extends Context.Service<
  GitHistory,
  {
    readonly repository: (
      input: GitHistoryTarget,
    ) => Effect.Effect<GitHistoryRepository, GitHistoryError>;
    readonly log: (input: GitHistoryLogInput) => Effect.Effect<GitHistoryLog, GitHistoryError>;
    readonly detail: (
      input: GitHistoryDetailInput,
    ) => Effect.Effect<GitHistoryDetail, GitHistoryError>;
    readonly diff: (input: GitHistoryDiffInput) => Effect.Effect<GitHistoryDiff, GitHistoryError>;
    readonly fetch: (
      input: GitHistoryFetchInput,
    ) => Effect.Effect<GitHistoryFetchResult, GitHistoryError>;
  }
>()("t3/git/GitHistory") {}

const invalidOutput = (cause?: unknown) => GitHistoryError.fromCause("invalidOutput", cause);
const parseCommits = (stdout: string) =>
  Effect.try({ try: () => parseHistoryCommits(stdout), catch: invalidOutput });
const decodeRepository = Schema.decodeUnknownEffect(GitHistoryRepository);
const decodeLog = Schema.decodeUnknownEffect(GitHistoryLog);
const decodeDetail = Schema.decodeUnknownEffect(GitHistoryDetail);
const PATCH_OPTIONS = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "-M",
];

const run = Effect.fn("GitHistory.run")(
  (cwd: string, args: readonly string[], allowNonZeroExit = false, stdin?: string) =>
    Effect.flatMap(GitVcsDriver.GitVcsDriver, (git) =>
      git
        .execute({
          operation: "GitHistory",
          cwd,
          args,
          allowNonZeroExit,
          ...(stdin === undefined ? {} : { stdin }),
          timeoutMs: 30_000,
          maxOutputBytes: 1024 * 1024,
          appendTruncationMarker: false,
          env: { GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
        })
        .pipe(Effect.mapError((cause) => GitHistoryError.fromCause("git", cause))),
    ),
);
const read = Effect.fn("GitHistory.read")(function* (
  cwd: string,
  args: readonly string[],
  stdin?: string,
) {
  const result = yield* run(cwd, args, false, stdin);
  if (result.stdoutTruncated) return yield* new GitHistoryError({ reason: "outputLimit" });
  return result.stdout;
});
const resolve = Effect.fn("GitHistory.resolve")(function* (cwd: string, revision: string) {
  const result = yield* run(
    cwd,
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`],
    true,
  );
  if (result.exitCode !== 0) return yield* new GitHistoryError({ reason: "invalidRevision" });
  return result.stdout.trim();
});
const remotes = Effect.fn("GitHistory.remotes")(function* (cwd: string) {
  return (yield* read(cwd, ["remote"])).split("\n").filter(Boolean);
});
const repository = Effect.fn("GitHistory.repository")(function* ({ cwd }: GitHistoryTarget) {
  const root = (yield* read(cwd, ["rev-parse", "--show-toplevel"])).trim();
  const headResult = yield* run(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], true);
  if (headResult.exitCode !== 0 && headResult.exitCode !== 1)
    return yield* new GitHistoryError({ reason: "git" });
  const branch = yield* run(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"], true);
  if (branch.exitCode !== 0 && branch.exitCode !== 1)
    return yield* new GitHistoryError({ reason: "git" });
  const lines = (yield* read(cwd, [
    "for-each-ref",
    "--count=2001",
    "--format=%(refname)%00%(objecttype)%00%(objectname)%00%(*objectname)%00%(*objecttype)",
    "refs/heads",
    "refs/remotes",
    "refs/tags",
  ]))
    .trimEnd()
    .split("\n")
    .filter(Boolean);
  const refs = lines.slice(0, 2000).flatMap((line) => {
    const [name, type, sha, peeled, peeledType] = line.split("\0");
    if (type !== "commit" && peeledType !== "commit") return [];
    return [
      {
        name,
        sha: type === "commit" ? sha : peeled,
        kind: name?.startsWith("refs/heads/")
          ? "local"
          : name?.startsWith("refs/remotes/")
            ? "remote"
            : "tag",
      },
    ];
  });
  return yield* decodeRepository({
    root,
    head: headResult.exitCode === 0 ? headResult.stdout.trim() : null,
    branch: branch.exitCode === 0 ? branch.stdout.trim() : null,
    shallow: (yield* read(cwd, ["rev-parse", "--is-shallow-repository"])).trim() === "true",
    refs,
    remotes: yield* remotes(cwd),
    truncated: lines.length > 2000,
  }).pipe(Effect.mapError(invalidOutput));
});
const log = Effect.fn("GitHistory.log")(function* (input: GitHistoryLogInput) {
  if (input.tips.length === 0) return { commits: [], nextOffset: null };
  const args = [
    "log",
    "--stdin",
    "--topo-order",
    "--full-history",
    "--no-show-signature",
    "--encoding=UTF-8",
    "-z",
    `--format=${HISTORY_FORMAT}`,
    "--max-count=101",
    `--skip=${input.offset}`,
    "--fixed-strings",
    "--regexp-ignore-case",
  ];
  if (input.query) args.push(`--grep=${input.query}`);
  if (input.author) args.push(`--author=${input.author}`);
  if (input.since !== undefined) args.push(`--since-as-filter=@${input.since}`);
  if (input.until !== undefined) args.push(`--until=@${input.until}`);
  args.push("--");
  if (input.path) args.push(`:(top,literal)${input.path}`);
  const parsed = yield* parseCommits(
    yield* read(input.cwd, args, `${[...new Set(input.tips)].join("\n")}\n`),
  );
  const shallow =
    (yield* read(input.cwd, ["rev-parse", "--is-shallow-repository"])).trim() === "true";
  const commits = shallow
    ? yield* Effect.forEach(
        parsed,
        (commit) =>
          commit.parents.length > 0
            ? Effect.succeed(commit)
            : originalParents(input.cwd, commit.sha).pipe(
                Effect.map((parents) => ({ ...commit, parents })),
              ),
        { concurrency: 2 },
      )
    : parsed;
  return yield* decodeLog({
    commits: commits.slice(0, 100),
    nextOffset: commits.length > 100 ? input.offset + 100 : null,
  }).pipe(Effect.mapError(invalidOutput));
});
const originalParents = Effect.fn("GitHistory.originalParents")(function* (
  cwd: string,
  sha: string,
) {
  const raw = yield* read(cwd, ["cat-file", "commit", sha]);
  const headers = raw.slice(0, raw.indexOf("\n\n"));
  return headers
    .split("\n")
    .filter((line) => line.startsWith("parent "))
    .map((line) => line.slice(7));
});
const comparison = Effect.fn("GitHistory.comparison")(function* (input: GitHistoryDetailInput) {
  const sha = yield* resolve(input.cwd, input.revision);
  const commits = yield* parseCommits(
    yield* read(input.cwd, [
      "show",
      "--no-patch",
      "--no-show-signature",
      "--encoding=UTF-8",
      "-z",
      `--format=${HISTORY_FORMAT}`,
      sha,
      "--",
    ]),
  );
  const commit = commits[0];
  if (!commit) return yield* invalidOutput();
  const parents = yield* originalParents(input.cwd, sha);
  const original = { ...commit, parents };
  if (input.parent && !parents.includes(input.parent))
    return yield* new GitHistoryError({ reason: "invalidParent" });
  return { commit: original, parent: input.parent ?? parents[0] ?? null };
});
const changes = Effect.fn("GitHistory.changes")(function* (
  cwd: string,
  sha: string,
  parent: string | null,
) {
  const args = parent
    ? ["diff", ...PATCH_OPTIONS, "--name-status", "-z", parent, sha, "--"]
    : ["diff-tree", "--root", "--no-commit-id", "-r", "-M", "--name-status", "-z", sha, "--"];
  const result = yield* run(cwd, args);
  const files = yield* Effect.try({
    try: () => parseHistoryFiles(result.stdout, result.stdoutTruncated),
    catch: invalidOutput,
  });
  return { files: files.slice(0, 5000), truncated: result.stdoutTruncated || files.length > 5000 };
});
const detail = Effect.fn("GitHistory.detail")(function* (input: GitHistoryDetailInput) {
  const { commit, parent } = yield* comparison(input);
  const message = yield* read(input.cwd, [
    "show",
    "--no-patch",
    "--no-show-signature",
    "--encoding=UTF-8",
    "--format=%B",
    commit.sha,
    "--",
  ]);
  const parentPresent =
    parent === null ||
    (yield* run(input.cwd, ["cat-file", "-e", `${parent}^{commit}`], true)).exitCode === 0;
  const files = parentPresent
    ? yield* changes(input.cwd, commit.sha, parent)
    : { files: [], truncated: false };
  return yield* decodeDetail({
    commit,
    parent,
    message,
    comparisonUnavailable: !parentPresent,
    ...files,
  }).pipe(Effect.mapError(invalidOutput));
});
const diff = Effect.fn("GitHistory.diff")(function* (input: GitHistoryDiffInput) {
  const { commit, parent } = yield* comparison(input);
  const { files } = yield* changes(input.cwd, commit.sha, parent);
  const file = files.find((candidate) => candidate.path === input.path);
  if (!file) return yield* new GitHistoryError({ reason: "invalidPath" });
  const args = parent
    ? ["diff", ...PATCH_OPTIONS, parent, commit.sha, "--"]
    : ["diff-tree", "--root", "--no-commit-id", "-r", "-p", ...PATCH_OPTIONS, commit.sha, "--"];
  args.push(`:(top,literal)${file.path}`);
  if (file.oldPath) args.push(`:(top,literal)${file.oldPath}`);
  const result = yield* run(input.cwd, args);
  return { patch: result.stdout, truncated: result.stdoutTruncated };
});
const fetch = Effect.fn("GitHistory.fetch")(function* (input: GitHistoryFetchInput) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const available = yield* remotes(input.cwd);
  if (input.remote !== undefined && !available.includes(input.remote))
    return yield* new GitHistoryError({ reason: "invalidRemote" });
  const selected = input.remote === undefined ? available : [input.remote];
  return yield* Effect.forEach(
    selected,
    (remote) =>
      git
        .execute({
          operation: "GitHistory.fetch",
          cwd: input.cwd,
          args: [
            "fetch",
            "--no-tags",
            "--refmap=",
            "--no-prune",
            "--no-prune-tags",
            "--no-recurse-submodules",
            "--no-auto-maintenance",
            "--",
            remote,
            `+refs/heads/*:refs/remotes/${remote}/*`,
          ],
          timeoutMs: 60_000,
          maxOutputBytes: 8192,
          env: { GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
        })
        .pipe(
          Effect.as({ remote, error: null as string | null }),
          Effect.catchTags({
            GitCommandError: (cause) =>
              Effect.succeed({
                remote,
                error:
                  cause.reason ??
                  "Fetch failed. Check the server's Git credentials and connection.",
              }),
          }),
        ),
    { concurrency: 1 },
  );
});

const make = Effect.gen(function* () {
  const context = yield* Effect.context<GitVcsDriver.GitVcsDriver>();
  return GitHistory.of({
    repository: Effect.fn("GitHistory.repository")((input) =>
      repository(input).pipe(Effect.provide(context)),
    ),
    log: Effect.fn("GitHistory.log")((input) => log(input).pipe(Effect.provide(context))),
    detail: Effect.fn("GitHistory.detail")((input) => detail(input).pipe(Effect.provide(context))),
    diff: Effect.fn("GitHistory.diff")((input) => diff(input).pipe(Effect.provide(context))),
    fetch: Effect.fn("GitHistory.fetch")((input) => fetch(input).pipe(Effect.provide(context))),
  });
});
export const layer = Layer.effect(GitHistory, make);
