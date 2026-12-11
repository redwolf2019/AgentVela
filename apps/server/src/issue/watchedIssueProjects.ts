import * as Effect from "effect/Effect";
import {
  IssueOperationError,
  IssueTrackerKind,
  IssueUnavailableError,
  ProjectId,
  type IssueError,
  type IssueHostScopesInput,
  type IssueHostScopesResult,
  type IssueListInput,
  type IssueTrackerAccountId,
  type OrchestrationProjectShell,
  type ServerSettings,
} from "@t3tools/contracts";
import type { IssueTrackerError } from "@t3tools/source-control-core/server/IssueTracker";
import {
  parseGitRemoteHost,
  readSourceControlHostSettings,
} from "@t3tools/source-control-core/shared/definition";
import {
  gitLabAuthorityOf,
  normalizeGitLabHostKey,
  settings as gitLabSettingsSchema,
} from "@t3tools/source-control-gitlab/shared/definition";

import type * as IssueTrackerRegistry from "./IssueTrackerRegistry.ts";

const GITLAB_TRACKER = IssueTrackerKind.make("gitlab");
const WATCHED_PROJECT_EPOCH = "1970-01-01T00:00:00.000Z";

export interface ProjectTrackerCandidate {
  readonly project?: OrchestrationProjectShell;
  readonly tracker: IssueTrackerKind;
  readonly host: string;
  readonly scope: string;
  readonly accountId: IssueTrackerAccountId | null;
}

export interface WatchedProjectCandidate extends ProjectTrackerCandidate {
  readonly project: OrchestrationProjectShell;
}

/** A tracker may fail with no detail; the wire errors carry a non-empty one. */
export function trackerDetail(error: IssueTrackerError): string {
  return error.detail.trim() || "The issue tracker request failed.";
}

export function isTrackerUnusable(error: IssueTrackerError): boolean {
  return error.reason === "missing-tool" || error.reason === "unauthenticated";
}

export function toIssueError(operation: string): (error: IssueTrackerError) => IssueError {
  return (error) =>
    isTrackerUnusable(error)
      ? new IssueUnavailableError({
          reason: error.reason === "missing-tool" ? "tool-missing" : "unauthenticated",
          tracker: error.tracker,
          cause: error,
        })
      : new IssueOperationError({
          operation,
          detail: trackerDetail(error),
          ...(error.reason === "not-found" || error.reason === "rate-limited"
            ? { reason: error.reason }
            : {}),
          ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
          cause: error,
        });
}

export function isNotFound(error: IssueError): boolean {
  return error._tag === "IssueOperationError" && error.reason === "not-found";
}

export function readOnly(operation: string): IssueOperationError {
  return new IssueOperationError({
    operation,
    reason: "read-only",
    detail:
      "This issue belongs to a repository outside the selected project and cannot be changed from here.",
  });
}

export function unsupported(operation: string, what: string): IssueOperationError {
  return new IssueOperationError({ operation, detail: `This tracker does not support ${what}.` });
}

/** Lower case, so a scope keeps its cursor whichever project's spelling is read. Clients group by the leading host. */
export function listCursorKey(project: ProjectTrackerCandidate): string {
  const scope = project.scope.toLowerCase();
  return project.accountId === null
    ? `${project.host} ${scope}`
    : `${project.host} ${project.accountId}/${scope}`;
}

export function viewerKey(project: ProjectTrackerCandidate): string {
  return project.accountId === null ? project.host : `${project.host} ${project.accountId}`;
}

function watchedProjectId(host: string, projectPath: string): ProjectId {
  const authority = gitLabAuthorityOf(host);
  const scope = projectPath
    .trim()
    .replace(/^\/+|\/+$/gu, "")
    .toLowerCase();
  return ProjectId.make(`watched:gitlab:${authority}:${scope}`);
}

export function resolveWatchedGitLabProjects(input: {
  readonly settings: ServerSettings;
  readonly serverCwd: string;
  readonly localCandidates: ReadonlyArray<ProjectTrackerCandidate>;
  readonly filter: {
    readonly projectId?: IssueListInput["projectId"];
    readonly excludeProjectIds?: IssueListInput["excludeProjectIds"];
  };
}): ReadonlyArray<WatchedProjectCandidate> {
  const gitlabSettings = readSourceControlHostSettings(
    gitLabSettingsSchema,
    input.settings.sourceControlHosts["gitlab"],
  );
  const localKeys = new Set<string>();
  for (const candidate of input.localCandidates) {
    if (candidate.tracker !== GITLAB_TRACKER) continue;
    const scope = candidate.scope.toLowerCase();
    localKeys.add(`${gitLabAuthorityOf(candidate.host)}\0${scope}`);
    const remoteUrl = candidate.project?.repositoryIdentity?.locator?.remoteUrl;
    const remoteHost = remoteUrl ? parseGitRemoteHost(remoteUrl)?.host : undefined;
    if (remoteHost) {
      localKeys.add(`${gitLabAuthorityOf(remoteHost)}\0${scope}`);
    }
  }
  const seenWatched = new Set<string>();
  const resolved: Array<WatchedProjectCandidate> = [];

  for (const [rawHost, projectPaths] of Object.entries(gitlabSettings.watchedIssueProjects)) {
    const normalizedKey = normalizeGitLabHostKey(rawHost);
    const authority = gitLabAuthorityOf(rawHost);
    if (!authority) continue;
    if (
      gitlabSettings.hosts[normalizedKey]?.enabled === false ||
      gitlabSettings.hosts[authority]?.enabled === false
    ) {
      continue;
    }

    for (const rawProject of projectPaths) {
      const scope = rawProject.trim().replace(/^\/+|\/+$/gu, "");
      if (!scope) continue;
      const id = watchedProjectId(authority, scope);
      if (input.filter.excludeProjectIds?.includes(id)) continue;
      if (input.filter.projectId !== undefined && input.filter.projectId !== id) continue;
      const dedupeKey = `${authority}\0${scope.toLowerCase()}`;
      if (
        (input.filter.projectId === undefined && localKeys.has(dedupeKey)) ||
        seenWatched.has(dedupeKey)
      ) {
        continue;
      }
      seenWatched.add(dedupeKey);
      resolved.push({
        project: {
          id,
          title: scope,
          workspaceRoot: input.serverCwd,
          defaultModelSelection: null,
          scripts: [],
          createdAt: WATCHED_PROJECT_EPOCH,
          updatedAt: WATCHED_PROJECT_EPOCH,
        },
        tracker: GITLAB_TRACKER,
        host: authority,
        scope,
        accountId: null,
      });
    }
  }

  return resolved;
}

export const listHostScopesForTracker = Effect.fn("IssueService.listHostScopes")(function* (
  registry: IssueTrackerRegistry.IssueTrackerRegistry["Service"],
  serverCwd: string,
  input: IssueHostScopesInput,
): Effect.fn.Return<IssueHostScopesResult, IssueError> {
  const api = yield* registry.get(input.tracker);
  if (api === null) {
    return yield* new IssueUnavailableError({
      reason: "tracker-unsupported",
      tracker: input.tracker,
    });
  }
  if (api.listScopes === undefined) return { scopes: [] };
  const scopes = yield* api
    .listScopes({
      cwd: serverCwd,
      host: input.host,
      ...(input.query === undefined ? {} : { query: input.query }),
    })
    .pipe(Effect.mapError(toIssueError("listHostScopes")));
  return { scopes };
});
