import { useAtomValue } from "@effect/atom-react";
import {
  listWatchedIssueHostOptions,
  readHostCredentialSettings,
  readWatchedIssueProjects,
  toggleWatchedIssueProject,
} from "@t3tools/client-runtime/source-control-clients";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { IssueTrackerKind, type EnvironmentId, type IssueTrackerScope } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { issueEnvironment, refreshIssueLists } from "../../state/issues";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";

const GITLAB = IssueTrackerKind.make("gitlab");

export function GitLabWatchedIssueProjectsSettings({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const canWrite = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const settingsData = useEnvironmentSettings(environmentId, (settings) => ({
    tokens: readHostCredentialSettings(settings, "gitlab").tokens,
    watched: readWatchedIssueProjects(settings, "gitlab"),
  }));
  const listHostScopes = useAtomCommand(issueEnvironment.listHostScopes, { reportFailure: false });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "update watched GitLab issue projects",
  });

  const hostOptions = listWatchedIssueHostOptions(settingsData.tokens, settingsData.watched);
  const [selectedHost, setSelectedHost] = useState<string>(hostOptions[0] ?? "gitlab.com");
  const activeHost = hostOptions.includes(selectedHost)
    ? selectedHost
    : (hostOptions[0] ?? "gitlab.com");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [manualProject, setManualProject] = useState("");
  const [scopes, setScopes] = useState<ReadonlyArray<IssueTrackerScope>>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the debounce timeout on unmount
  useEffect(
    () => () => {
      if (searchTimerRef.current !== null) clearTimeout(searchTimerRef.current);
    },
    [],
  );

  const watchedEntries = Object.entries(settingsData.watched).flatMap(([host, projects]) =>
    projects.map((project) => ({ host, project })),
  );
  const activeWatched = new Set(
    (settingsData.watched[activeHost] ?? []).map((item) => item.toLowerCase()),
  );

  const runSearch = async (host: string, needle: string) => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setSearchError(null);
    const trimmed = needle.trim();
    const result = await listHostScopes({
      environmentId,
      input: {
        tracker: GITLAB,
        host,
        ...(trimmed ? { query: trimmed } : {}),
      },
    });
    if (requestSeqRef.current !== seq) return;
    setLoading(false);
    if (result._tag === "Success") {
      setScopes(result.value.scopes);
      return;
    }
    const err = squashAtomCommandFailure(result);
    setSearchError(err instanceof Error ? err.message : gt("Could not load GitLab projects."));
  };

  const persistWatched = async (host: string, projectPath: string, forceAdd?: boolean) => {
    if (!canWrite || saving) return;
    const nextMap = toggleWatchedIssueProject(settingsData.watched, host, projectPath, forceAdd);
    setSaving(true);
    const result = await updateSettings({
      environmentId,
      input: { patch: { sourceControlHosts: { gitlab: { watchedIssueProjects: nextMap } } } },
    });
    setSaving(false);
    if (result._tag === "Success") {
      refreshIssueLists(environmentId);
    }
  };

  return (
    <div className="border-t border-border/60 pt-3">
      <Collapsible
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (nextOpen && scopes.length === 0 && !loading) {
            void runSearch(activeHost, query);
          }
        }}
      >
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                <T>Watched GitLab projects for issues</T>
              </p>
              <p className="text-xs text-muted-foreground">
                <T>Follow remote GitLab projects in Issues without cloning them locally.</T>
              </p>
            </div>
            <CollapsibleTrigger
              render={
                <Button type="button" size="xs" variant="outline">
                  {open ? <T>Hide picker</T> : <T>Browse & add</T>}
                  <ChevronDownIcon
                    className={`size-3 transition-transform ${open ? "rotate-180" : ""}`}
                  />
                </Button>
              }
            />
          </div>

          {watchedEntries.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {watchedEntries.map(({ host, project }) => (
                <span
                  key={`${host}:${project}`}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs"
                >
                  <span className="truncate font-mono">
                    {host === "gitlab.com" ? project : `${host} · ${project}`}
                  </span>
                  {canWrite ? (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void persistWatched(host, project)}
                      aria-label={gt("Remove {project}", { project })}
                      className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-50"
                    >
                      <XIcon className="size-3" />
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              <T>No watched remote GitLab projects yet.</T>
            </p>
          )}

          <CollapsibleContent>
            <div className="grid gap-3 rounded-lg border border-border/70 bg-muted/20 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={activeHost}
                  onValueChange={(nextHost) => {
                    if (!nextHost) return;
                    setSelectedHost(nextHost);
                    setScopes([]);
                    void runSearch(nextHost, query);
                  }}
                >
                  <SelectTrigger size="sm" className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {hostOptions.map((host) => (
                      <SelectItem key={host} value={host}>
                        {host}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>

                <div className="min-w-44 flex-1">
                  <InputGroup>
                    <InputGroupAddon>
                      <SearchIcon />
                    </InputGroupAddon>
                    <InputGroupInput
                      value={query}
                      onChange={(event) => {
                        const next = event.target.value;
                        setQuery(next);
                        if (searchTimerRef.current !== null) clearTimeout(searchTimerRef.current);
                        searchTimerRef.current = setTimeout(() => {
                          void runSearch(activeHost, next);
                        }, 250);
                      }}
                      placeholder={gt("Search accessible GitLab projects")}
                    />
                  </InputGroup>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loading}
                  onClick={() => void runSearch(activeHost, query)}
                >
                  {loading ? <Spinner className="size-3.5" /> : <T>Refresh</T>}
                </Button>
              </div>

              {searchError ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
                  <span className="min-w-0 flex-1">{searchError}</span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => void runSearch(activeHost, query)}
                  >
                    <T>Retry</T>
                  </Button>
                </div>
              ) : scopes.length > 0 ? (
                <div className="grid max-h-48 gap-1 overflow-y-auto pr-1">
                  {scopes.map((scope) => {
                    const added = activeWatched.has(scope.key.toLowerCase());
                    return (
                      <button
                        key={scope.key}
                        type="button"
                        disabled={!canWrite || saving}
                        onClick={() => void persistWatched(activeHost, scope.key)}
                        className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-muted disabled:opacity-50"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          <span className="font-mono">{scope.key}</span>
                          {scope.name !== scope.key ? (
                            <span className="ml-2 text-muted-foreground">{scope.name}</span>
                          ) : null}
                        </span>
                        {added ? (
                          <CheckIcon className="size-3.5 shrink-0 text-primary" />
                        ) : (
                          <PlusIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : !loading ? (
                <p className="text-xs text-muted-foreground">
                  <T>No accessible GitLab projects matched on this host.</T>
                </p>
              ) : null}

              <form
                className="flex items-center gap-2 border-t border-border/50 pt-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmed = manualProject.trim().replace(/^\/+|\/+$/gu, "");
                  if (!trimmed || !canWrite || saving) return;
                  setManualProject("");
                  void persistWatched(activeHost, trimmed, true);
                }}
              >
                <div className="flex-1 font-mono">
                  <Input
                    value={manualProject}
                    onChange={(event) => setManualProject(event.target.value)}
                    placeholder={gt("group/project")}
                    disabled={!canWrite || saving}
                  />
                </div>
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={!canWrite || saving || manualProject.trim().length === 0}
                >
                  <PlusIcon className="size-3.5" />
                  <T>Add path</T>
                </Button>
              </form>
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </div>
  );
}
