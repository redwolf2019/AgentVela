import { useNavigation } from "@react-navigation/native";
import type { IssueCandidatesTarget } from "@t3tools/client-runtime/state/issues";
import type { IssueInvolvement, IssueListSort, IssueListState } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import { Platform, ScrollView } from "react-native";

import { Chip } from "../../components/ui/Chip";
import type { MessageResolver } from "../../i18n/messages";
import type {
  IssueListFiltersPreference,
  IssueSavedView,
} from "../../persistence/mobile-preferences";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { SavedViewsMenu } from "../layout/workspace/SavedViewsMenu";
import type { PullRequestFilterMenu } from "../pull-requests/PullRequestListFilters";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { IssueHostFilterOption, IssueProjectFilterOption } from "./issueListOptions";
import { issueViewMatches, type IssueSavedViewScope } from "./issueSavedViews";
import { DEFAULT_ISSUE_LIST_CONTROLS } from "./useIssueListControls";

const STATES = {
  open: msg("Open", { $context: "issue state" }),
  closed: msg("Closed", { $context: "issue state" }),
  all: msg("All states"),
} as const satisfies Record<IssueListState, string>;

const INVOLVEMENT = {
  all: msg("Everyone", { $context: "issue filter" }),
  assigned: msg("Assigned to you"),
  authored: msg("Opened by you"),
  mentioned: msg("Mentioning you"),
} as const satisfies Record<IssueInvolvement, string>;

const SORTS = {
  updated: msg("Recently updated"),
  created: msg("Newest", { $context: "sort order" }),
} as const satisfies Record<IssueListSort, string>;

const FILTER_ROW_STYLE =
  Platform.OS === "android"
    ? { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8, gap: 8 }
    : { paddingHorizontal: 16, paddingTop: 2, paddingBottom: 10, gap: 8 };

function choices<Value extends string>(
  options: Readonly<Record<Value, string>>,
  selected: Value,
  resolve: MessageResolver,
  field?: string,
) {
  return (Object.entries(options) as Array<[Value, string]>).map(([id, title]) => ({
    id: field ? `${field}=${id}` : id,
    title: resolve(title),
    state: id === selected ? ("on" as const) : ("off" as const),
  }));
}

export function useIssueHeaderMenu(input: {
  readonly controls: IssueListFiltersPreference;
  readonly hostOptions: ReadonlyArray<IssueHostFilterOption>;
  readonly projectOptions: ReadonlyArray<IssueProjectFilterOption>;
  readonly activeProjectIdKey: string;
  readonly onPatch: (patch: Partial<IssueListFiltersPreference>) => void;
  readonly onSelectHost: (host: string | null) => void;
  readonly onSelectProject: (optionId: string) => void;
  readonly onReset: () => void;
  readonly onOpenSearch: (kind: "labels" | "assignee") => void;
}): PullRequestFilterMenu | null {
  const gt = useGT();
  const messages = useMessages();
  if (Platform.OS !== "android") return null;
  const { controls } = input;
  const { state, involvement, sort, host, projectId, labels, assignee } = controls;
  const customized =
    state !== DEFAULT_ISSUE_LIST_CONTROLS.state ||
    involvement !== DEFAULT_ISSUE_LIST_CONTROLS.involvement ||
    sort !== DEFAULT_ISSUE_LIST_CONTROLS.sort ||
    host !== null ||
    projectId !== null ||
    labels.length > 0 ||
    assignee !== null;

  return {
    actions: [
      {
        id: "state",
        title: gt("State", { $context: "issue state filter" }),
        subactions: choices(STATES, state, messages, "state"),
      },
      {
        id: "involvement",
        title: gt("Involvement"),
        subactions: choices(INVOLVEMENT, involvement, messages, "involvement"),
      },
      {
        id: "host",
        title: gt("Platform", { $context: "issue platform filter" }),
        subactions: input.hostOptions.map((option) => ({
          id: option.host === null ? "host=" : `host=${option.host}`,
          title: option.label,
          state: (host?.toLowerCase() ?? null) === option.host ? ("on" as const) : ("off" as const),
        })),
      },
      {
        id: "project",
        title: gt("Project", { $context: "issue project filter" }),
        subactions: input.projectOptions.map((option) => ({
          id: `project=${option.id}`,
          title: option.label,
          state: option.id === input.activeProjectIdKey ? ("on" as const) : ("off" as const),
        })),
      },
      {
        id: "labels",
        title:
          labels.length === 0 ? gt("Labels…") : gt("Labels ({count})…", { count: labels.length }),
      },
      {
        id: "assignee",
        title:
          assignee === null
            ? gt("Assignee…")
            : gt("Assignee: {name}…", { name: assignee.name ?? assignee.login }),
      },
      {
        id: "sort",
        title: gt("Sort", { $context: "noun, sort order menu" }),
        subactions: choices(SORTS, sort, messages, "sort"),
      },
      {
        id: "reset",
        title: gt("Reset filters"),
        attributes: { disabled: !customized },
      },
    ],
    onSelect: (id) => {
      const eq = id.indexOf("=");
      const field = eq === -1 ? id : id.slice(0, eq);
      const value = eq === -1 ? "" : id.slice(eq + 1);
      if (field === "state") input.onPatch({ state: value as IssueListState });
      if (field === "involvement") input.onPatch({ involvement: value as IssueInvolvement });
      if (field === "host") input.onSelectHost(value || null);
      if (field === "project") input.onSelectProject(value);
      if (field === "sort") input.onPatch({ sort: value as IssueListSort });
      if (field === "labels" || field === "assignee") input.onOpenSearch(field);
      if (field === "reset") input.onReset();
    },
    customized,
  };
}

export function IssueListFilterBar(props: {
  readonly sidebar: boolean;
  readonly query: string;
  readonly controls: IssueListFiltersPreference;
  readonly hostOptions: ReadonlyArray<IssueHostFilterOption>;
  readonly projectOptions: ReadonlyArray<IssueProjectFilterOption>;
  readonly activeProjectIdKey: string;
  readonly selectedHostLabel: string | undefined;
  readonly selectedProjectLabel: string | undefined;
  readonly filterScopes: ReadonlyArray<IssueCandidatesTarget>;
  readonly onPatch: (patch: Partial<IssueListFiltersPreference>) => void;
  readonly onSelectHost: (host: string | null) => void;
  readonly onSelectProject: (optionId: string) => void;
  readonly onApplyView: (view: IssueSavedView) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { themeAppearance } = useAppearancePreferences();
  const { state, involvement, sort, host, projectId, projectEnvironmentId, labels, assignee } =
    props.controls;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ overflow: "visible" }}
      contentContainerStyle={
        props.sidebar && Platform.OS === "android"
          ? { ...FILTER_ROW_STYLE, paddingHorizontal: 20 }
          : FILTER_ROW_STYLE
      }
    >
      <SavedViewsMenu<IssueSavedViewScope>
        read={(preferences) => preferences.issueSavedViews}
        write={(issueSavedViews) => ({ issueSavedViews })}
        list="issue"
        suggestedName={involvement === "assigned" ? gt("Issues Assigned to Me") : ""}
        matches={issueViewMatches}
        scope={{
          query: props.query,
          state,
          involvement,
          sort,
          host: host ?? null,
          projectId: projectId ?? null,
          projectEnvironmentId: projectEnvironmentId ?? null,
          labels,
          assignee,
        }}
        onApply={props.onApplyView}
      />
      <ListFilterMenu
        label={
          props.selectedHostLabel ?? host ?? gt("All platforms", { $context: "issue host filter" })
        }
        active={host !== null}
        accessibilityLabel={gt("Filter by platform or host")}
        actions={props.hostOptions.map((option) => ({
          id: option.id,
          title: option.label,
          state: (host?.toLowerCase() ?? null) === option.host ? ("on" as const) : ("off" as const),
        }))}
        onSelect={(id) => props.onSelectHost(id || null)}
      />
      <ListFilterMenu
        label={
          props.selectedProjectLabel ?? gt("All projects", { $context: "issue project filter" })
        }
        active={projectId !== null}
        accessibilityLabel={gt("Filter by project")}
        actions={props.projectOptions.map((option) => ({
          id: option.id,
          title: option.label,
          state: option.id === props.activeProjectIdKey ? ("on" as const) : ("off" as const),
        }))}
        onSelect={props.onSelectProject}
      />
      <ListFilterMenu
        label={messages(STATES[state])}
        active={state !== "open"}
        accessibilityLabel={gt("Filter by state")}
        actions={choices(STATES, state, messages)}
        onSelect={(id) => props.onPatch({ state: id as IssueListState })}
      />
      <ListFilterMenu
        label={messages(INVOLVEMENT[involvement])}
        active={involvement !== "all"}
        accessibilityLabel={gt("Filter by involvement")}
        actions={choices(INVOLVEMENT, involvement, messages)}
        onSelect={(id) => props.onPatch({ involvement: id as IssueInvolvement })}
      />
      <Chip
        label={
          labels.length === 0
            ? gt("Labels")
            : labels.length === 1
              ? labels[0]!
              : gt("Labels {count}", { count: labels.length })
        }
        selected={labels.length > 0}
        trailingIcon="chevron.down"
        glass
        colorScheme={themeAppearance}
        accessibilityLabel={gt("Filter by label")}
        onPress={() =>
          navigation.navigate("IssueFilterSearch", { kind: "labels", scopes: props.filterScopes })
        }
      />
      <Chip
        label={assignee === null ? gt("Assignee") : (assignee.name ?? assignee.login)}
        selected={assignee !== null}
        trailingIcon="chevron.down"
        glass
        colorScheme={themeAppearance}
        accessibilityLabel={gt("Filter by assignee")}
        onPress={() =>
          navigation.navigate("IssueFilterSearch", {
            kind: "assignee",
            scopes: props.filterScopes,
          })
        }
      />
      <ListFilterMenu
        label={messages(SORTS[sort])}
        active={sort !== "updated"}
        accessibilityLabel={gt("Sort issues")}
        actions={choices(SORTS, sort, messages)}
        onSelect={(id) => props.onPatch({ sort: id as IssueListSort })}
      />
    </ScrollView>
  );
}
