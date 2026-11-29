import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { IssueTrackerScope } from "@t3tools/contracts";
import { decodeJsonResult } from "@t3tools/shared/schemaJson";
import type {
  IssueTrackerApi,
  IssueTrackerError,
} from "@t3tools/source-control-core/server/IssueTracker";

import { decodeProjectLabelsJson, decodeProjectMembersJson, PAGE_SIZE } from "./gitLabIssueJson.ts";

const SCOPES_PAGE_SIZE = 50;

const RawProjectScopeSchema = Schema.Struct({
  path_with_namespace: Schema.String,
  name_with_namespace: Schema.optional(Schema.NullOr(Schema.String)),
});

const decodeUnknownList = decodeJsonResult(Schema.Array(Schema.Unknown));
const decodeProjectScope = Schema.decodeUnknownExit(RawProjectScopeSchema);

function trimmed(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return text.length > 0 ? text : null;
}

function decodeProjectScopesJson(raw: string) {
  return Result.map(decodeUnknownList(raw), (rows): ReadonlyArray<IssueTrackerScope> =>
    rows.flatMap((entry) => {
      const parsed = decodeProjectScope(entry);
      if (Exit.isFailure(parsed)) return [];
      const key = trimmed(parsed.value.path_with_namespace);
      return key === null ? [] : [{ key, name: trimmed(parsed.value.name_with_namespace) ?? key }];
    }),
  );
}

function projectScopesPath(query?: string): string {
  const params = new URLSearchParams([
    ["membership", "true"],
    ["simple", "true"],
    ["archived", "false"],
    ["order_by", "last_activity_at"],
    ["per_page", String(SCOPES_PAGE_SIZE)],
  ]);
  const needle = query?.trim() ?? "";
  if (needle.length > 0) params.set("search", needle);
  return `projects?${params.toString()}`;
}

export type GitLabIssueReadFn = <A>(input: {
  readonly cwd: string;
  readonly host: string;
  readonly operation: string;
  readonly path: string;
  readonly method?: string;
  readonly body?: unknown;
  readonly includeHeaders?: boolean;
  readonly decode: (raw: string) => Result.Result<A, unknown>;
}) => Effect.Effect<A, IssueTrackerError>;

export function listGitLabScopes(
  read: GitLabIssueReadFn,
): NonNullable<IssueTrackerApi["listScopes"]> {
  return (input) =>
    read({
      cwd: input.cwd,
      host: input.host,
      operation: "listScopes",
      path: projectScopesPath(input.query),
      decode: decodeProjectScopesJson,
    });
}

export function listGitLabCandidates(
  read: GitLabIssueReadFn,
  paged: (path: string, page: number) => string,
): NonNullable<IssueTrackerApi["listCandidates"]> {
  return (input) => {
    const project = encodeURIComponent(input.scope.trim());
    return Effect.all(
      [
        read({
          cwd: input.cwd,
          host: input.host,
          operation: "listCandidates",
          path: paged(`projects/${project}/labels`, 1),
          decode: decodeProjectLabelsJson,
        }),
        read({
          cwd: input.cwd,
          host: input.host,
          operation: "listCandidates",
          path: paged(`projects/${project}/members/all`, 1),
          decode: decodeProjectMembersJson,
        }),
      ],
      { concurrency: 2 },
    ).pipe(
      Effect.map(([labels, assignees]) => ({
        labels,
        assignees,
        truncated: labels.length >= PAGE_SIZE || assignees.length >= PAGE_SIZE,
      })),
    );
  };
}
