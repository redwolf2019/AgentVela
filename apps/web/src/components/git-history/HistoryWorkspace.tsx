import type { GitHistoryRepository } from "@t3tools/contracts";
import { useAtomValue, useAtomSet } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { GitBranchIcon, RefreshCwIcon } from "lucide-react";
import { gitHistory } from "~/state/gitHistory";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironment } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { CommitList } from "./CommitList";
import { CommitDetails } from "./CommitDetails";
import {
  HistoryFiltersForm,
  HistoryNotice,
  HistorySelect,
  type HistoryFilters,
} from "./HistoryControls";
import { type HistoryTarget } from "./windows";

function useFetchHistory(target: HistoryTarget, refresh: () => void) {
  const gt = useGT();
  const run = useAtomCommand(gitHistory.fetch, { reportFailure: false });
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Closing the native tool window cancels its active remote operation.
  useEffect(() => () => active.current?.abort(), []);
  const fetchRemote = async (remote: string) => {
    if (active.current !== null) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setMessage(null);
    const result = await run(
      {
        environmentId: target.environmentId,
        input: { cwd: target.cwd, ...(remote === "*" ? {} : { remote }) },
      },
      { signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    active.current = null;
    setPending(false);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      setMessage(error instanceof Error ? error.message : gt("Fetch failed."));
      return;
    }
    const failed = result.value.filter((item) => item.error !== null);
    setMessage(
      failed.length
        ? failed.map((item) => `${item.remote}: ${item.error}`).join(" · ")
        : gt("Fetch completed."),
    );
    refresh();
  };
  return { pending, message, fetchRemote };
}

interface HistoryToolbarProps {
  target: HistoryTarget;
  repository: GitHistoryRepository;
  refresh: () => void;
  container: HTMLElement;
}

function HistoryToolbar({ target, repository, refresh, container }: HistoryToolbarProps) {
  const gt = useGT();
  const environment = useEnvironment(target.environmentId);
  const [remote, setRemote] = useState(
    repository.remotes.length === 1 ? (repository.remotes[0] ?? "") : "",
  );
  const canFetch = useAtomValue(gitHistory.fetch.permissionAtom(target.environmentId));
  const fetch = useFetchHistory(target, refresh);
  return (
    <>
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <GitBranchIcon size={20} aria-hidden />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">
            {target.name} · {gt("Git history")}
          </h1>
          <p className="truncate text-xs text-muted-foreground">
            {environment?.label ?? target.environmentId} · {repository.root}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={refresh} disabled={fetch.pending}>
          <RefreshCwIcon size={14} aria-hidden />
          {gt("Refresh")}
        </Button>
        <FetchControls
          repository={repository}
          container={container}
          remote={remote}
          onRemote={setRemote}
          canFetch={canFetch}
          pending={fetch.pending}
          onFetch={fetch.fetchRemote}
        />
      </header>
      <p className="border-b px-4 py-2 text-xs text-muted-foreground">
        {gt("Remote branches show locally cached records. Use Fetch to update them.")}
        {repository.shallow ? ` ${gt("Shallow clone: earlier history may be unavailable.")}` : ""}
        {repository.truncated
          ? ` ${gt("Only the first 2,000 references are available in this view.")}`
          : ""}
      </p>
      {fetch.message ? <HistoryNotice message={fetch.message} /> : null}
    </>
  );
}

interface BranchTreeProps {
  repository: GitHistoryRepository;
  selected: string;
  onSelect: (branch: string) => void;
}

function BranchTree({ repository, selected, onSelect }: BranchTreeProps) {
  const gt = useGT();
  const groups = [
    { kind: "local", label: gt("Local branches") },
    { kind: "remote", label: gt("Remote branches") },
    { kind: "tag", label: gt("Tags") },
  ];
  return (
    <nav aria-label={gt("Branches and tags")} className="w-52 shrink-0 overflow-auto border-r py-2">
      <button
        type="button"
        aria-pressed={selected === ""}
        onClick={() => onSelect("")}
        className="w-full px-4 py-2 text-left text-xs hover:bg-accent aria-pressed:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
      >
        {gt("All branches and tags")}
      </button>
      {repository.branch === null && repository.head ? (
        <p className="px-4 py-2 text-xs text-muted-foreground">
          {gt("Detached HEAD")} · {repository.head.slice(0, 8)}
        </p>
      ) : null}
      {groups.map((group) => (
        <section key={group.kind}>
          <h2 className="px-4 pb-1 pt-4 text-xs font-medium text-muted-foreground">
            {group.label}
          </h2>
          {repository.refs
            .filter((ref) => ref.kind === group.kind)
            .map((ref) => (
              <button
                type="button"
                key={ref.name}
                aria-pressed={selected === ref.name}
                onClick={() => onSelect(ref.name)}
                className="block w-full truncate px-4 py-1.5 text-left text-xs hover:bg-accent aria-pressed:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                {ref.name === `refs/heads/${repository.branch}` ? "● " : ""}
                {ref.name.replace(/^refs\/(heads|remotes|tags)\//, "")}
              </button>
            ))}
        </section>
      ))}
    </nav>
  );
}

function HistoryContent({
  target,
  repository,
  container,
}: {
  target: HistoryTarget;
  repository: GitHistoryRepository;
  container: HTMLElement;
}) {
  const gt = useGT();
  const [branch, setBranch] = useState("");
  const [filters, setFilters] = useState<HistoryFilters>({});
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <>
      <HistoryFiltersForm onSearch={setFilters} onLocate={setSelected} />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <BranchTree repository={repository} selected={branch} onSelect={setBranch} />
        <CommitList
          key={JSON.stringify([branch, filters, repository.head, repository.refs])}
          target={target}
          repository={repository}
          branch={branch}
          filters={filters}
          selected={selected}
          onSelect={setSelected}
        />
        <aside className="w-[42%] min-w-80 shrink-0 overflow-auto border-l">
          {selected ? (
            <CommitDetails
              key={selected}
              target={target}
              revision={selected}
              container={container}
              onSelect={setSelected}
            />
          ) : (
            <HistoryNotice message={gt("Select a commit to read its message and changes.")} />
          )}
        </aside>
      </div>
    </>
  );
}

export function HistoryWorkspace({
  target,
  container,
}: {
  target: HistoryTarget;
  container: HTMLElement;
}) {
  const gt = useGT();
  const environment = useEnvironment(target.environmentId);
  const setRevision = useAtomSet(gitHistory.revision(target));
  const refresh = () => setRevision((revision) => revision + 1);
  const query = useEnvironmentQuery(
    gitHistory.repository({ environmentId: target.environmentId, input: { cwd: target.cwd } }),
  );
  return (
    <main className="flex h-screen min-h-0 flex-col overflow-hidden bg-background text-foreground">
      {environment?.connection.phase !== "connected" ? (
        <HistoryNotice
          message={gt("Environment disconnected. Reconnect it to refresh Git history.")}
        />
      ) : null}
      {query.error ? <HistoryNotice message={query.error} retry={query.refresh} /> : null}
      {query.data ? (
        <>
          <HistoryToolbar
            target={target}
            repository={query.data}
            refresh={refresh}
            container={container}
          />
          <HistoryContent target={target} repository={query.data} container={container} />
        </>
      ) : (
        <HistoryNotice message={gt("Loading repository…")} />
      )}
    </main>
  );
}

function FetchControls({
  repository,
  container,
  remote,
  onRemote,
  canFetch,
  pending,
  onFetch,
}: {
  repository: GitHistoryRepository;
  container: HTMLElement;
  remote: string;
  onRemote: (remote: string) => void;
  canFetch: boolean;
  pending: boolean;
  onFetch: (remote: string) => Promise<void>;
}) {
  const gt = useGT();
  return (
    <>
      {repository.remotes.length ? (
        <>
          <div className="w-44">
            <HistorySelect
              label={gt("Fetch remote")}
              value={remote}
              onChange={onRemote}
              container={container}
              choices={[
                { value: "", label: gt("Choose remote") },
                ...repository.remotes.map((name) => ({ value: name, label: name })),
                { value: "*", label: gt("All remotes") },
              ]}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!canFetch || !remote || pending}
            onClick={() => void onFetch(remote)}
          >
            {pending ? gt("Fetching…") : gt("Fetch")}
          </Button>
        </>
      ) : null}
    </>
  );
}
