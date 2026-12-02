import {
  threadChangedRepositories,
  threadGitRepositories,
} from "@t3tools/client-runtime/state/thread-repositories";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { HistoryIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useQuietThreadProjection, useQuietThreadShell } from "~/state/entities";
import { filesystemEnvironment, useFilesystemReadAccess } from "~/state/filesystem";
import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";
import { useThreadRepositoryPins } from "~/threadRepositoryPinsStore";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { openGitHistoryWindow, type HistoryTarget } from "./windows";

function useHistoryRepositories(
  threadRef: ScopedThreadRef,
  project: EnvironmentProject,
  isServerThread: boolean,
) {
  const shell = useQuietThreadShell(isServerThread ? threadRef : null);
  const structure = useQuietThreadProjection(isServerThread ? threadRef : null);
  const pinned = useThreadRepositoryPins(threadRef);
  const { canReadFiles } = useFilesystemReadAccess(threadRef.environmentId);
  const cwd = shell?.worktreePath ?? project.workspaceRoot;
  const { taskFolder, folders } = useRepositoryFolders(
    threadRef,
    project,
    shell?.worktreePath ?? null,
    canReadFiles,
  );
  const status = useEnvironmentQuery(
    canReadFiles
      ? vcsEnvironment.status({
          environmentId: threadRef.environmentId,
          input: { cwd, includeRemote: false },
        })
      : null,
  );
  const repositories = threadGitRepositories({
    changed: structure ? threadChangedRepositories(structure.projection) : [],
    taskFolder: taskFolder.data?.taskFolder ?? null,
    folders: folders.data?.folders ?? null,
    threadCwd: cwd,
  });
  const candidates = [
    ...(status.data?.isRepo && taskFolder.data?.taskFolder?.projectIsWorktree !== false
      ? [{ cwd, name: project.title }]
      : []),
    ...repositories,
    ...pinned
      .filter(() => taskFolder.data?.taskFolder == null)
      .map((item) => ({ cwd: item.repositoryPath, name: item.name })),
  ];
  const targets = repositoryWindowTargets(threadRef.environmentId, candidates);
  return {
    targets: canReadFiles ? targets : [],
    pending: taskFolder.isPending || folders.isPending,
    error: taskFolder.error ?? folders.error,
  };
}

interface GitHistoryButtonProps {
  threadRef: ScopedThreadRef;
  project: EnvironmentProject;
  isServerThread: boolean;
}

export function GitHistoryButton({ threadRef, project, isServerThread }: GitHistoryButtonProps) {
  const gt = useGT();
  const { targets, pending, error } = useHistoryRepositories(threadRef, project, isServerThread);
  const open = (target: HistoryTarget) => {
    if (!openGitHistoryWindow(target))
      toastManager.add({ type: "error", title: gt("Could not open the Git history window.") });
  };
  if (targets.length === 0) return null;
  if (targets.length === 1)
    return (
      <ThreadDetailsControl
        part="meta"
        className="ms-auto"
        disabled={pending || error !== null}
        aria-label={error ?? gt("Open Git history in a separate window")}
        onClick={() => {
          if (targets[0]) open(targets[0]);
        }}
      >
        <HistoryIcon size={15} aria-hidden />
        {gt("Git history")}
      </ThreadDetailsControl>
    );
  return (
    <Menu>
      <MenuTrigger
        render={<ThreadDetailsControl part="meta" className="ms-auto" />}
        disabled={pending || error !== null}
        aria-label={error ?? gt("Git history")}
      >
        <HistoryIcon size={15} aria-hidden />
        {gt("Git history")}
      </MenuTrigger>
      <MenuPopup align="end">
        {targets.map((target) => (
          <MenuItem key={target.cwd} onClick={() => open(target)}>
            <MenuItemLabel>{target.name}</MenuItemLabel>
            <span className="max-w-60 truncate text-xs text-muted-foreground">{target.cwd}</span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function useRepositoryFolders(
  threadRef: ScopedThreadRef,
  project: EnvironmentProject,
  worktreePath: string | null,
  canReadFiles: boolean,
) {
  const taskFolder = useEnvironmentQuery(
    canReadFiles && worktreePath
      ? filesystemEnvironment.taskFolder({
          environmentId: threadRef.environmentId,
          input: { worktreePath: worktreePath },
        })
      : null,
  );
  const folders = useEnvironmentQuery(
    canReadFiles && !worktreePath && (project.trackedFolders?.length ?? 0) > 0
      ? filesystemEnvironment.listFolders({
          environmentId: threadRef.environmentId,
          input: { projectId: project.id },
        })
      : null,
  );
  return { taskFolder, folders };
}

function repositoryWindowTargets(
  environmentId: HistoryTarget["environmentId"],
  candidates: readonly Pick<HistoryTarget, "cwd" | "name">[],
) {
  return [
    ...new Map(
      candidates.map((item) => [
        item.cwd,
        { cwd: item.cwd, name: item.name, environmentId: environmentId },
      ]),
    ).values(),
  ];
}
