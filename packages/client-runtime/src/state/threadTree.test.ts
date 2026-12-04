import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { groupThreadsByEnvironment, groupThreadsByProject } from "./threadTree.ts";

const localEnvironmentId = EnvironmentId.make("environment-local");

describe("groupThreadsByEnvironment", () => {
  const box = EnvironmentId.make("environment-box");
  const attic = EnvironmentId.make("environment-attic");
  const retired = EnvironmentId.make("environment-retired");
  const environments = [
    { environmentId: box, environmentLabel: "box", isEnabled: true },
    { environmentId: retired, environmentLabel: "retired", isEnabled: false },
    { environmentId: attic, environmentLabel: "attic", isEnabled: true },
    { environmentId: localEnvironmentId, environmentLabel: "This Mac", isEnabled: true },
  ];
  const app = {
    projectKey: "app",
    memberProjectRefs: [
      { environmentId: localEnvironmentId, projectId: "app-local" },
      { environmentId: box, projectId: "app-box" },
      { environmentId: retired, projectId: "app-retired" },
    ],
  };
  const docs = {
    projectKey: "docs",
    memberProjectRefs: [{ environmentId: localEnvironmentId, projectId: "docs-local" }],
  };
  const threads = [
    { id: "box-1", environmentId: box, projectId: "app-box" },
    { id: "local-1", environmentId: localEnvironmentId, projectId: "app-local" },
    { id: "retired-1", environmentId: retired, projectId: "app-retired" },
  ];
  const summarize = (options: {
    keepEmpty: (group: typeof app) => boolean;
    keepEmptyEnvironments: boolean;
  }) =>
    groupThreadsByEnvironment({
      environments,
      primaryEnvironmentId: localEnvironmentId,
      groups: [app, docs],
      threads,
      ...options,
    }).map(({ environment, folders }) => ({
      environment: environment.environmentLabel,
      folders: folders.map((folder) => ({
        projectKey: folder.group.projectKey,
        threads: folder.threads.map((thread) => thread.id),
      })),
    }));

  it("orders enabled environments and splits a group's threads by environment", () => {
    expect(summarize({ keepEmpty: () => true, keepEmptyEnvironments: true })).toEqual([
      {
        environment: "This Mac",
        folders: [
          { projectKey: "app", threads: ["local-1"] },
          { projectKey: "docs", threads: [] },
        ],
      },
      { environment: "attic", folders: [] },
      { environment: "box", folders: [{ projectKey: "app", threads: ["box-1"] }] },
    ]);
  });

  it("drops environments left without folders unless asked to keep them", () => {
    expect(summarize({ keepEmpty: () => false, keepEmptyEnvironments: false })).toEqual([
      { environment: "This Mac", folders: [{ projectKey: "app", threads: ["local-1"] }] },
      { environment: "box", folders: [{ projectKey: "app", threads: ["box-1"] }] },
    ]);
  });
});

describe("groupThreadsByProject", () => {
  it("puts each thread in its project's folder and drops empty projects unless kept", () => {
    const remoteEnvironmentId = EnvironmentId.make("environment-remote");
    const t3code = ProjectId.make("t3code");
    const t3codeRemote = ProjectId.make("t3code-remote");
    const fleet = ProjectId.make("fleet");
    const thread = (id: string, environmentId: EnvironmentId, projectId: ProjectId) => ({
      id,
      environmentId,
      projectId,
    });
    const groups = [
      {
        projectKey: "t3code",
        memberProjectRefs: [
          { environmentId: localEnvironmentId, projectId: t3code },
          { environmentId: remoteEnvironmentId, projectId: t3codeRemote },
        ],
      },
      {
        projectKey: "fleet",
        memberProjectRefs: [{ environmentId: localEnvironmentId, projectId: fleet }],
      },
      {
        projectKey: "notes",
        memberProjectRefs: [
          { environmentId: localEnvironmentId, projectId: ProjectId.make("notes") },
        ],
      },
    ];

    const threads = [
      thread("a", localEnvironmentId, t3code),
      thread("orphan", localEnvironmentId, ProjectId.make("deleted")),
      thread("b", remoteEnvironmentId, t3codeRemote),
    ];
    const summarize = (keepEmpty: (group: (typeof groups)[number]) => boolean) =>
      groupThreadsByProject(groups, threads, keepEmpty).map((folder) => ({
        projectKey: folder.group.projectKey,
        threads: folder.threads.map((entry) => entry.id),
      }));

    expect(summarize(() => true)).toEqual([
      { projectKey: "t3code", threads: ["a", "b"] },
      { projectKey: "fleet", threads: [] },
      { projectKey: "notes", threads: [] },
    ]);
    expect(summarize(() => false)).toEqual([{ projectKey: "t3code", threads: ["a", "b"] }]);
    expect(summarize((group) => group.projectKey === "fleet")).toEqual([
      { projectKey: "t3code", threads: ["a", "b"] },
      { projectKey: "fleet", threads: [] },
    ]);
  });
});
