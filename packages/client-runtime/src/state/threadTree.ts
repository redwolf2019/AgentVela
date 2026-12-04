import type { EnvironmentId } from "@t3tools/contracts";

type ProjectRefsGroup = {
  readonly memberProjectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: string;
  }>;
};
type ProjectThread = { readonly environmentId: EnvironmentId; readonly projectId: string };

/**
 * Folders follow `groups` order and threads keep their input order. A project with
 * no threads gets a folder only when `keepEmpty` says so. A thread whose project is
 * in no group has no folder and is left out.
 */
export function groupThreadsByProject<
  TGroup extends ProjectRefsGroup,
  TThread extends ProjectThread,
>(
  groups: readonly TGroup[],
  threads: readonly TThread[],
  keepEmpty: (group: TGroup) => boolean,
): Array<{ group: TGroup; threads: TThread[] }> {
  const folders = groups.map((group) => ({ group, threads: [] as TThread[] }));
  const folderByProject = new Map<string, (typeof folders)[number]>();
  for (const folder of folders) {
    for (const ref of folder.group.memberProjectRefs) {
      folderByProject.set(`${ref.environmentId}:${ref.projectId}`, folder);
    }
  }
  for (const thread of threads) {
    folderByProject.get(`${thread.environmentId}:${thread.projectId}`)?.threads.push(thread);
  }
  return folders.filter((folder) => folder.threads.length > 0 || keepEmpty(folder.group));
}

/**
 * Enabled environments, the primary first and the rest by label, each holding the
 * folders of its own projects. A group spanning environments gets a folder under
 * each one, holding only that environment's threads. An environment with no folder
 * stays only when `keepEmptyEnvironments` is set.
 */
export function groupThreadsByEnvironment<
  TEnvironment extends {
    readonly environmentId: EnvironmentId;
    readonly environmentLabel: string;
    readonly isEnabled: boolean;
  },
  TGroup extends ProjectRefsGroup,
  TThread extends ProjectThread,
>(input: {
  readonly environments: readonly TEnvironment[];
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly groups: readonly TGroup[];
  readonly threads: readonly TThread[];
  readonly keepEmpty: (group: TGroup) => boolean;
  readonly keepEmptyEnvironments: boolean;
}): Array<{ environment: TEnvironment; folders: Array<{ group: TGroup; threads: TThread[] }> }> {
  const isPrimary = (environment: TEnvironment) =>
    environment.environmentId === input.primaryEnvironmentId ? 0 : 1;
  return input.environments
    .filter((environment) => environment.isEnabled)
    .sort(
      (left, right) =>
        isPrimary(left) - isPrimary(right) ||
        left.environmentLabel.localeCompare(right.environmentLabel) ||
        left.environmentId.localeCompare(right.environmentId),
    )
    .flatMap((environment) => {
      const { environmentId } = environment;
      const folders = groupThreadsByProject(
        input.groups.filter((group) =>
          group.memberProjectRefs.some((ref) => ref.environmentId === environmentId),
        ),
        input.threads.filter((thread) => thread.environmentId === environmentId),
        input.keepEmpty,
      );
      return folders.length > 0 || input.keepEmptyEnvironments ? [{ environment, folders }] : [];
    });
}
