import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { groupThreadsByProject } from "@t3tools/client-runtime/state/thread-tree";
import { useState } from "react";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { resolveProjectExpanded, useUiStateStore } from "../../uiStateStore";
import { routeThreadOnly, sidebarFolderExpansionKeys } from "../Sidebar.logic";

const FOLDER_PREVIEW_COUNT = 6;
const NO_THREADS: readonly EnvironmentThreadShell[] = [];

export interface SidebarProjectFolder {
  readonly group: SidebarProjectSnapshot;
  readonly collapsed: boolean;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly hiddenThreads: readonly EnvironmentThreadShell[];
  readonly canShowLess: boolean;
}

// A closed folder previews nothing; either way the open thread stays listed.
function presentSidebarProjectFolder(
  folder: {
    readonly group: SidebarProjectSnapshot;
    readonly threads: readonly EnvironmentThreadShell[];
  },
  state: {
    readonly collapsed: boolean;
    readonly showAll: boolean;
    readonly routeRowThreadKey: string | null;
  },
): SidebarProjectFolder {
  const { collapsed, routeRowThreadKey } = state;
  const showAll = !collapsed && state.showAll;
  const previewCount = collapsed ? 0 : FOLDER_PREVIEW_COUNT;
  const tail = folder.threads.slice(previewCount);
  const hidden = tail.filter(
    (thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) !== routeRowThreadKey,
  );
  const listsAll = showAll || hidden.length === 0;
  return {
    group: folder.group,
    collapsed,
    threads: listsAll
      ? folder.threads
      : [...folder.threads.slice(0, previewCount), ...routeThreadOnly(tail, routeRowThreadKey)],
    hiddenThreads: listsAll ? NO_THREADS : hidden,
    canShowLess: showAll && hidden.length > 0,
  };
}

export function useSidebarProjectFolders(input: {
  readonly folderGroups: readonly SidebarProjectSnapshot[] | null;
  readonly activeThreads: readonly EnvironmentThreadShell[];
  readonly keepEmpty: (group: SidebarProjectSnapshot) => boolean;
  readonly routeRowThreadKey: string | null;
}) {
  const { folderGroups, activeThreads, keepEmpty, routeRowThreadKey } = input;
  // Shared with the old per-project sidebar, so folders keep their open state.
  const projectExpandedById = useUiStateStore((store) => store.projectExpandedById);
  const setProjectExpanded = useUiStateStore((store) => store.setProjectExpanded);
  const [showAllFolderKeys, setShowAllFolderKeys] = useState<ReadonlySet<string>>(() => new Set());
  const projectFolders =
    folderGroups === null
      ? null
      : groupThreadsByProject(folderGroups, activeThreads, keepEmpty).map((folder) =>
          presentSidebarProjectFolder(folder, {
            collapsed: !resolveProjectExpanded(
              projectExpandedById,
              sidebarFolderExpansionKeys(folder.group),
            ),
            showAll: showAllFolderKeys.has(folder.group.projectKey),
            routeRowThreadKey,
          }),
        );
  return {
    projectFolders,
    toggleProjectFolder: (group: SidebarProjectSnapshot) => {
      const keys = sidebarFolderExpansionKeys(group);
      setProjectExpanded(keys, !resolveProjectExpanded(projectExpandedById, keys));
    },
    toggleProjectFolderShowAll: (projectKey: string) =>
      setShowAllFolderKeys((current) => {
        const next = new Set(current);
        if (!next.delete(projectKey)) next.add(projectKey);
        return next;
      }),
  };
}
