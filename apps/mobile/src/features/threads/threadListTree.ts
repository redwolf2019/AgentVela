import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  groupThreadsByEnvironment,
  groupThreadsByProject,
} from "@t3tools/client-runtime/state/thread-tree";
import type { EnvironmentId, EnvironmentMachineKind, ProjectId } from "@t3tools/contracts";

import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import type { HomeProjectScope } from "../home/homeThreadList";
import {
  threadListV2ListItemsAreEqual,
  type ThreadListV2ListItem,
  type ThreadListV2ThreadListItem,
} from "./threadListV2";

export interface ThreadListTreeEnvironmentItem {
  readonly type: "v2-tree-environment";
  readonly key: string;
  readonly toggleKey: string;
  readonly label: string;
  readonly connectionState: EnvironmentConnectionPhase;
  readonly machine: EnvironmentMachineKind | undefined;
  readonly count: number;
  readonly expanded: boolean;
}

export interface ThreadListTreeFolderItem {
  readonly type: "v2-tree-folder";
  readonly key: string;
  readonly toggleKey: string;
  readonly title: string;
  readonly project: EnvironmentProject;
  readonly count: number;
  readonly expanded: boolean;
}

type ThreadListTreeThreadItem = ThreadListV2ThreadListItem & { readonly underEnvironment?: true };

export type ThreadListTreeListItem =
  | Exclude<ThreadListV2ListItem, ThreadListV2ThreadListItem>
  | ThreadListTreeThreadItem
  | ThreadListTreeEnvironmentItem
  | ThreadListTreeFolderItem;

export function threadListTreeItemsAreEqual(
  previous: ThreadListTreeListItem,
  item: ThreadListTreeListItem,
): boolean {
  switch (item.type) {
    case "v2-tree-environment":
      return (
        previous.type === item.type &&
        previous.key === item.key &&
        previous.label === item.label &&
        previous.connectionState === item.connectionState &&
        previous.machine === item.machine &&
        previous.count === item.count &&
        previous.expanded === item.expanded
      );
    case "v2-tree-folder":
      return (
        previous.type === item.type &&
        previous.key === item.key &&
        previous.toggleKey === item.toggleKey &&
        previous.title === item.title &&
        previous.project === item.project &&
        previous.count === item.count &&
        previous.expanded === item.expanded
      );
    case "v2-thread":
      return (
        previous.type === item.type &&
        previous.underEnvironment === item.underEnvironment &&
        threadListV2ListItemsAreEqual(previous, item)
      );
    default:
      return (
        previous.type !== "v2-tree-environment" &&
        previous.type !== "v2-tree-folder" &&
        threadListV2ListItemsAreEqual(previous, item)
      );
  }
}

type TreeThread = {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly entry: ThreadListV2ThreadListItem;
};
type TreeGroup = {
  readonly scope: HomeProjectScope;
  readonly memberProjectRefs: HomeProjectScope["projectRefs"];
};

const ENVIRONMENT_KEY_PREFIX = "environment:";
const FOLDER_KEY_PREFIX = "folder:";

function isActiveRow(entry: ThreadListV2ListItem): entry is ThreadListV2ThreadListItem {
  return entry.type === "v2-thread" && entry.item.variant === "card" && !entry.item.pinned;
}

function threadKey({ item: { thread } }: ThreadListV2ThreadListItem) {
  return scopedThreadKey(thread.environmentId, thread.id);
}

/** Folders follow the list's order: a group sits where its first thread does. */
function groupsByFirstThread(scopes: ReadonlyArray<HomeProjectScope>, threads: TreeThread[]) {
  const scopeByProject = new Map(
    scopes.flatMap((scope) =>
      scope.projectRefs.map(
        (ref) => [scopedProjectKey(ref.environmentId, ref.projectId), scope] as const,
      ),
    ),
  );
  const groups = new Map<string, TreeGroup>();
  for (const thread of threads) {
    const scope = scopeByProject.get(scopedProjectKey(thread.environmentId, thread.projectId));
    if (scope && !groups.has(scope.key)) {
      groups.set(scope.key, { scope, memberProjectRefs: scope.projectRefs });
    }
  }
  return [...groups.values()];
}

interface FolderInput {
  readonly key: string;
  readonly toggleKey: string;
  readonly expanded: boolean;
  readonly scope: HomeProjectScope;
  readonly environmentId: EnvironmentId | null;
  readonly threads: ReadonlyArray<TreeThread>;
}

function folderRows(folder: FolderInput, selectedThreadKey: string | null) {
  const { scope, environmentId } = folder;
  const header: ThreadListTreeFolderItem = {
    type: "v2-tree-folder",
    key: `v2-tree-folder:${folder.key}`,
    toggleKey: folder.toggleKey,
    title: scope.title,
    project:
      scope.projects.find((project) => project.environmentId === environmentId) ??
      scope.representative,
    count: folder.threads.length,
    expanded: folder.expanded,
  };
  const rows = folder.threads.flatMap(({ entry }): ThreadListTreeThreadItem[] =>
    folder.expanded || threadKey(entry) === selectedThreadKey
      ? [environmentId === null ? entry : { ...entry, underEnvironment: true }]
      : [],
  );
  return [header, ...rows];
}

function withTrailingDividers(items: ThreadListTreeListItem[]): ThreadListTreeListItem[] {
  return items.map((entry, index) => {
    if (entry.type !== "v2-thread" && entry.type !== "v2-pending") return entry;
    const next = items[index + 1];
    const showTrailingDivider =
      next?.type === "v2-thread" || (next?.type === "v2-pending" && !next.showPendingDivider);
    return showTrailingDivider === entry.showTrailingDivider
      ? entry
      : { ...entry, showTrailingDivider };
  });
}

/**
 * Active rows move into project folders, under environment headers when two or more are
 * listed. A closed folder keeps only the open thread; a closed environment keeps only the
 * folder holding it, and that folder's toggle opens the environment.
 */
export function buildThreadListTreeItems(input: {
  readonly items: ReadonlyArray<ThreadListV2ListItem>;
  readonly environments: ReadonlyArray<WorkspaceEnvironment>;
  readonly machineByEnvironmentId: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly selectedThreadKey: string | null;
  readonly keepEmptyEnvironments: boolean;
}): ThreadListTreeListItem[] {
  const shelfStart = input.items.findIndex(
    (entry) => entry.type !== "v2-thread" && entry.type !== "v2-pending",
  );
  const head = shelfStart === -1 ? input.items : input.items.slice(0, shelfStart);
  const tail = shelfStart === -1 ? [] : input.items.slice(shelfStart);
  const threads = head.filter(isActiveRow).map((entry) => ({
    environmentId: entry.item.thread.environmentId,
    projectId: entry.item.thread.projectId,
    entry,
  }));
  const groups = groupsByFirstThread(input.scopes, threads);
  const tree = groupThreadsByEnvironment({
    environments: input.environments,
    primaryEnvironmentId: null,
    groups,
    threads,
    keepEmpty: () => false,
    keepEmptyEnvironments: input.keepEmptyEnvironments,
  });
  const folders =
    tree.length < 2 ? flatFolders(groups, threads, input) : environmentFolders(tree, input);
  return withTrailingDividers([
    ...head.filter((entry) => !isActiveRow(entry)),
    ...folders,
    ...tail,
  ]);
}

function flatFolders(
  groups: TreeGroup[],
  threads: TreeThread[],
  input: Parameters<typeof buildThreadListTreeItems>[0],
) {
  return groupThreadsByProject(groups, threads, () => false).flatMap(({ group, threads }) => {
    const toggleKey = `${FOLDER_KEY_PREFIX}${group.scope.key}`;
    return folderRows(
      {
        key: group.scope.key,
        toggleKey,
        expanded: !input.collapsedKeys.has(toggleKey),
        scope: group.scope,
        environmentId: null,
        threads,
      },
      input.selectedThreadKey,
    );
  });
}

function environmentFolders(
  tree: ReturnType<typeof groupThreadsByEnvironment<WorkspaceEnvironment, TreeGroup, TreeThread>>,
  input: Parameters<typeof buildThreadListTreeItems>[0],
) {
  return tree.flatMap(({ environment, folders }) => {
    const { environmentId } = environment;
    const environmentKey = `${ENVIRONMENT_KEY_PREFIX}${environmentId}`;
    const expanded = !input.collapsedKeys.has(environmentKey);
    const header: ThreadListTreeEnvironmentItem = {
      type: "v2-tree-environment",
      key: `v2-tree-environment:${environmentId}`,
      toggleKey: environmentKey,
      label: environment.environmentLabel,
      connectionState: environment.connectionState,
      machine: input.machineByEnvironmentId.get(environmentId),
      count: folders.reduce((count, folder) => count + folder.threads.length, 0),
      expanded,
    };
    const rows = folders.flatMap(({ group, threads }) => {
      const key = `${environmentId}|${group.scope.key}`;
      const folderKey = `${FOLDER_KEY_PREFIX}${key}`;
      const holdsSelected = threads.some(
        ({ entry }) => threadKey(entry) === input.selectedThreadKey,
      );
      if (!expanded && !holdsSelected) return [];
      return folderRows(
        {
          key,
          toggleKey: expanded ? folderKey : environmentKey,
          expanded: expanded && !input.collapsedKeys.has(folderKey),
          scope: group.scope,
          environmentId,
          threads,
        },
        input.selectedThreadKey,
      );
    });
    return [header, ...rows];
  });
}
