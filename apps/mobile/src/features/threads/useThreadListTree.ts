import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { useWorkspaceEnvironments } from "../../state/workspace";
import type { HomeProjectScope } from "../home/homeThreadList";
import { buildThreadListTreeItems, type ThreadListTreeListItem } from "./threadListTree";
import type { ThreadListV2ListItem } from "./threadListV2";

const NO_KEYS: readonly string[] = [];

/** A search lists matches by relevance, so it keeps the flat list. */
export function useThreadListTree(input: {
  readonly items: ReadonlyArray<ThreadListV2ListItem>;
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly environmentId: EnvironmentId | null;
  readonly projectFiltered: boolean;
  readonly searchQuery: string;
  readonly selectedThreadKey: string | null;
}) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const loaded = AsyncResult.isSuccess(preferences) ? preferences.value : null;
  const enabled = loaded?.threadListTreeEnabled === true && input.searchQuery.trim().length === 0;
  const collapsedKeys = loaded?.collapsedProjectGroups ?? NO_KEYS;
  const environments = useWorkspaceEnvironments();
  const { machineByEnvironmentId } = useAtomValue(threadListEnvironmentsAtom);
  const items = useMemo(
    (): ReadonlyArray<ThreadListTreeListItem> =>
      enabled
        ? buildThreadListTreeItems({
            items: input.items,
            environments: environments.filter(
              (environment) =>
                input.environmentId === null || environment.environmentId === input.environmentId,
            ),
            machineByEnvironmentId,
            scopes: input.scopes,
            collapsedKeys: new Set(collapsedKeys),
            selectedThreadKey: input.selectedThreadKey,
            keepEmptyEnvironments: !input.projectFiltered,
          })
        : input.items,
    [
      enabled,
      input.items,
      environments,
      input.environmentId,
      machineByEnvironmentId,
      input.scopes,
      collapsedKeys,
      input.selectedThreadKey,
      input.projectFiltered,
    ],
  );
  return items;
}

export function useToggleThreadListTreeNode() {
  const savePreferences = useAtomCommand(saveMobilePreferences);
  // Transforms read optimistic state so same-frame presses toggle twice.
  return (key: string) => {
    void savePreferences({
      transform: (current) => {
        const keys = current.collapsedProjectGroups ?? NO_KEYS;
        return {
          collapsedProjectGroups: keys.includes(key)
            ? keys.filter((candidate) => candidate !== key)
            : [...keys, key],
        };
      },
    });
  };
}

/** Rows name their environment only when several are saved and no tree header names it. */
export function useThreadListEnvironmentLabel() {
  const environmentLabelsById = useSavedEnvironmentLabels();
  return useMemo(() => {
    const labeled = environmentLabelsById.size > 1;
    return (environmentId: EnvironmentId, underEnvironment?: true) =>
      labeled && underEnvironment !== true
        ? (environmentLabelsById.get(environmentId) ?? null)
        : null;
  }, [environmentLabelsById]);
}
