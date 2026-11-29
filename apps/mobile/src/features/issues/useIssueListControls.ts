import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import type {
  IssueListFiltersPreference,
  IssueSavedView,
} from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export const DEFAULT_ISSUE_LIST_CONTROLS: IssueListFiltersPreference = {
  state: "open",
  involvement: "all",
  sort: "updated",
  host: null,
  projectId: null,
  projectEnvironmentId: null,
  labels: [],
  assignee: null,
};

export function useIssueListControls() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const controls = AsyncResult.isSuccess(preferences)
    ? (preferences.value.issueListFilters ?? DEFAULT_ISSUE_LIST_CONTROLS)
    : DEFAULT_ISSUE_LIST_CONTROLS;

  const patchControls = (patch: Partial<IssueListFiltersPreference>) => {
    void savePreferences({
      transform: (current) => ({
        issueListFilters: {
          ...(current.issueListFilters ?? DEFAULT_ISSUE_LIST_CONTROLS),
          ...patch,
        },
      }),
    });
  };

  const resetControls = () => {
    void savePreferences({
      transform: () => ({ issueListFilters: DEFAULT_ISSUE_LIST_CONTROLS }),
    });
  };

  const applySavedView = (view: IssueSavedView) => {
    patchControls({
      state: view.state,
      involvement: view.involvement,
      sort: view.sort,
      host: view.host ?? null,
      projectId: view.projectId ?? null,
      projectEnvironmentId: view.projectEnvironmentId ?? null,
      labels: view.labels,
      assignee: view.assignee,
    });
  };

  return { controls, patchControls, resetControls, applySavedView } as const;
}
