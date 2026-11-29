import type { EnvironmentIssueEntry, HeldIssuePage } from "@t3tools/client-runtime/issue-list";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  SourceControlProviderKind,
  type ServerConfig,
} from "@t3tools/contracts";
import { normalizeGitRemoteUrl } from "@t3tools/shared/git";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { describe, expect, it } from "vite-plus/test";

import {
  buildIssueHostOptions,
  buildIssueProjectOptions,
  decodeIssueProjectOptionId,
  encodeIssueProjectOptionId,
  shouldShowIssueHost,
  watchedGitLabProjectId,
} from "./issueListOptions";
import { issueViewMatches } from "./issueSavedViews";

const envId = "env-1" as EnvironmentId;
const env2Id = "env-2" as EnvironmentId;

function makeProject(
  id: string,
  title: string,
  remoteUrl: string,
  provider: string,
  displayName = title,
): EnvironmentProject {
  return {
    environmentId: envId,
    id: id as ProjectId,
    title,
    workspaceRoot: `/repo/${id}`,
    repositoryIdentity: {
      canonicalKey: normalizeGitRemoteUrl(remoteUrl),
      locator: { source: "git-remote", remoteName: "origin", remoteUrl },
      provider: SourceControlProviderKind.make(provider),
      displayName,
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  } satisfies EnvironmentProject;
}

describe("issueListOptions", () => {
  it("builds host options from local projects, watched GitLab settings, and selected host", () => {
    const config = {
      settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
        sourceControlHosts: {
          gitlab: {
            watchedIssueProjects: { "http://git.internal:8080": ["team/app"] },
          },
        },
      }),
    } as unknown as ServerConfig;

    const options = buildIssueHostOptions({
      projects: [makeProject("p1", "Web", "https://github.com/acme/web.git", "github")],
      configs: new Map([[envId, config]]),
      held: new Map(),
      selectedHost: "git.stale.example",
      allLabel: "All platforms",
    });

    expect(options).toEqual([
      { id: "", host: null, label: "All platforms" },
      { id: "git.internal:8080", host: "git.internal:8080", label: "GitLab (git.internal:8080)" },
      { id: "git.stale.example", host: "git.stale.example", label: "git.stale.example" },
      { id: "github.com", host: "github.com", label: "GitHub" },
    ]);
  });

  it("deduplicates watched GitLab projects against local clones and safely handles colon IDs", () => {
    const config = {
      settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
        sourceControlHosts: {
          gitlab: {
            watchedIssueProjects: {
              "http://git.internal:8080": ["team/local-repo", "team/remote-only"],
            },
          },
        },
      }),
    } as unknown as ServerConfig;
    const localGitLab = makeProject(
      "local-gl",
      "local-repo",
      "http://git.internal:8080/team/local-repo.git",
      "gitlab",
      "team/local-repo",
    );
    const localGitHub = makeProject(
      "local-gh",
      "web",
      "https://github.com/acme/web.git",
      "github",
      "acme/web",
    );

    const allProjects = buildIssueProjectOptions({
      projects: [localGitLab, localGitHub],
      configs: new Map([[envId, config]]),
      held: new Map(),
      environmentLabels: new Map([[envId, "Mac"]]),
      selectedHost: null,
      selectedProjectId: null,
      selectedEnvironmentId: null,
      allLabel: "All projects",
    });
    expect(allProjects.map((p) => p.label)).toEqual([
      "All projects",
      "local-repo",
      "team/remote-only",
      "web",
    ]);

    const watchedId = watchedGitLabProjectId("git.internal:8080", "team/remote-only");
    expect(watchedId).toBe("watched:gitlab:git.internal:8080:team/remote-only");
    const encoded = encodeIssueProjectOptionId(env2Id, watchedId);
    expect(decodeIssueProjectOptionId(encoded)).toEqual({
      environmentId: env2Id,
      projectId: watchedId,
    });

    const filteredByHost = buildIssueProjectOptions({
      projects: [localGitLab, localGitHub],
      configs: new Map([[envId, config]]),
      held: new Map(),
      environmentLabels: new Map([[envId, "Mac"]]),
      selectedHost: "git.internal:8080",
      selectedProjectId: null,
      selectedEnvironmentId: null,
      allLabel: "All projects",
    });
    expect(filteredByHost.map((p) => p.label)).toEqual([
      "All projects",
      "local-repo",
      "team/remote-only",
    ]);
  });

  it("shows hosts only for self-hosted/non-default or multi-host issue lists", () => {
    const githubHeld = new Map([
      [
        envId,
        {
          answer: {
            trackers: [
              {
                tracker: "github" as IssueTrackerKind,
                host: "github.com",
                projectCount: 1,
                capabilities: null,
                configured: true,
                detail: null,
              },
            ],
            entries: [],
            nextCursors: {},
            errors: [],
          },
        } as unknown as HeldIssuePage,
      ],
    ]);
    expect(shouldShowIssueHost([], githubHeld)).toBe(false);

    const selfHostedRow = { host: "git.internal:8080" } as unknown as EnvironmentIssueEntry;
    expect(shouldShowIssueHost([selfHostedRow], githubHeld)).toBe(true);
  });

  it("keeps backward compatibility in issueViewMatches for views without host/projectId", () => {
    const legacy = {
      query: "",
      state: "open" as const,
      involvement: "all" as const,
      sort: "updated" as const,
      labels: [],
      assignee: null,
    };
    expect(
      issueViewMatches(legacy, {
        ...legacy,
        host: null,
        projectId: null,
        projectEnvironmentId: null,
      }),
    ).toBe(true);
    expect(
      issueViewMatches(legacy, {
        ...legacy,
        host: "gitlab.com",
        projectId: null,
        projectEnvironmentId: null,
      }),
    ).toBe(false);
  });
});
