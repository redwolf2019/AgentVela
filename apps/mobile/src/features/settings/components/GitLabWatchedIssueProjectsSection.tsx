import {
  listWatchedIssueHostOptions,
  readHostCredentialSettings,
  readWatchedIssueProjects,
  toggleWatchedIssueProject,
} from "@t3tools/client-runtime/source-control-clients";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { IssueTrackerKind, type IssueTrackerScope } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { ConnectionFormField } from "../../connection/ConnectionFormField";
import { ListFilterMenu } from "../../layout/workspace/ListFilterMenu";
import { issueEnvironment, refreshIssueLists } from "../../../state/issues";
import { serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { SettingsTarget } from "../settings-environment-filter";

const GITLAB = IssueTrackerKind.make("gitlab");

export function GitLabWatchedIssueProjectsSection(props: {
  readonly environment: SettingsTarget;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { environmentId } = props.environment;
  const settings = props.environment.serverConfig.settings;
  const tokens = readHostCredentialSettings(settings, "gitlab").tokens;
  const watched = readWatchedIssueProjects(settings, "gitlab");

  const hostOptions = listWatchedIssueHostOptions(tokens, watched);

  const [selectedHost, setSelectedHost] = useState(hostOptions[0] ?? "gitlab.com");
  const activeHost = hostOptions.includes(selectedHost)
    ? selectedHost
    : (hostOptions[0] ?? "gitlab.com");
  const [query, setQuery] = useState("");
  const [manualPath, setManualPath] = useState("");
  const [scopes, setScopes] = useState<ReadonlyArray<IssueTrackerScope>>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the debounce timeout on unmount
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const listHostScopes = useAtomCommand(issueEnvironment.listHostScopes, { reportFailure: false });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "update watched GitLab issue projects",
  });

  const watchedEntries = Object.entries(watched).flatMap(([host, projects]) =>
    projects.map((project) => ({ host, project })),
  );
  const activeWatched = new Set((watched[activeHost] ?? []).map((item) => item.toLowerCase()));

  const runSearch = async (host: string, needle: string) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setSearchError(null);
    const trimmed = needle.trim();
    const result = await listHostScopes({
      environmentId,
      input: { tracker: GITLAB, host, ...(trimmed ? { query: trimmed } : {}) },
    });
    if (seqRef.current !== seq) return;
    setLoading(false);
    if (result._tag === "Success") {
      setScopes(result.value.scopes);
      return;
    }
    const err = squashAtomCommandFailure(result);
    setSearchError(err instanceof Error ? err.message : gt("Could not load GitLab projects."));
  };

  const persistWatched = async (host: string, projectPath: string, forceAdd?: boolean) => {
    if (props.disabled || saving) return;
    const nextMap = toggleWatchedIssueProject(watched, host, projectPath, forceAdd);
    setSaving(true);
    const result = await updateSettings({
      environmentId,
      input: { patch: { sourceControlHosts: { gitlab: { watchedIssueProjects: nextMap } } } },
    });
    setSaving(false);
    if (result._tag === "Success") refreshIssueLists(environmentId);
  };

  return (
    <View className="gap-3 p-4">
      <View className="flex-row items-center justify-between gap-2">
        <ListFilterMenu
          label={activeHost}
          active={false}
          accessibilityLabel={gt("Select GitLab host")}
          actions={hostOptions.map((host) => ({
            id: host,
            title: host,
            state: host === activeHost ? ("on" as const) : ("off" as const),
          }))}
          onSelect={(nextHost) => {
            setSelectedHost(nextHost);
            setScopes([]);
            void runSearch(nextHost, query);
          }}
        />
        <Button
          label={loading ? gt("Loading…") : gt("Load projects")}
          tone="secondary"
          size="compact"
          disabled={loading}
          onPress={() => void runSearch(activeHost, query)}
        />
      </View>

      {watchedEntries.length > 0 ? (
        <View className="gap-1.5">
          {watchedEntries.map(({ host, project }) => (
            <View
              key={`${host}:${project}`}
              className="flex-row items-center justify-between gap-2 rounded-lg bg-surface-muted px-3 py-2"
            >
              <Text className="min-w-0 flex-1 font-mono text-xs text-foreground" numberOfLines={1}>
                {host === "gitlab.com" ? project : `${host} · ${project}`}
              </Text>
              {!props.disabled ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Remove {project}", { project })}
                  disabled={saving}
                  onPress={() => void persistWatched(host, project)}
                >
                  <SymbolView
                    name="xmark.circle.fill"
                    size={18}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      ) : (
        <Text className="text-xs text-foreground-muted">
          {gt("No watched remote GitLab projects yet.")}
        </Text>
      )}

      <ConnectionFormField
        label={gt("Search projects")}
        placeholder={gt("Search accessible GitLab projects")}
        value={query}
        onChangeText={(next) => {
          setQuery(next);
          if (timerRef.current !== null) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => void runSearch(activeHost, next), 300);
        }}
        autoCapitalize="none"
        autoCorrect={false}
      />

      {searchError ? (
        <Text selectable className="text-xs text-danger-foreground">
          {searchError}
        </Text>
      ) : null}

      {scopes.length > 0 ? (
        <View className="gap-1">
          {scopes.map((scope) => {
            const added = activeWatched.has(scope.key.toLowerCase());
            return (
              <Pressable
                key={scope.key}
                disabled={props.disabled || saving}
                onPress={() => void persistWatched(activeHost, scope.key)}
                className="flex-row items-center justify-between gap-2 rounded-lg px-2 py-2 active:bg-surface-muted"
              >
                <View className="min-w-0 flex-1">
                  <Text className="font-mono text-xs text-foreground" numberOfLines={1}>
                    {scope.key}
                  </Text>
                  {scope.name !== scope.key ? (
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {scope.name}
                    </Text>
                  ) : null}
                </View>
                <SymbolView
                  name={added ? "checkmark.circle.fill" : "circle.dashed"}
                  size={18}
                  tintColorClassName={added ? "accent-icon" : "accent-icon-muted"}
                />
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View className="flex-row items-end gap-2">
        <View className="flex-1">
          <ConnectionFormField
            label={gt("Add by path")}
            placeholder={gt("group/project")}
            value={manualPath}
            onChangeText={setManualPath}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!props.disabled && !saving}
          />
        </View>
        <Button
          label={gt("Add")}
          tone="secondary"
          size="compact"
          disabled={props.disabled || saving || manualPath.trim().length === 0}
          onPress={() => {
            const trimmed = manualPath.trim().replace(/^\/+|\/+$/gu, "");
            if (!trimmed) return;
            setManualPath("");
            void persistWatched(activeHost, trimmed, true);
          }}
        />
      </View>
    </View>
  );
}
