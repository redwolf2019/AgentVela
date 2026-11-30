import type { GitHistoryCommit, GitHistoryRepository } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { gitHistory } from "~/state/gitHistory";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";
import { HistoryNotice, type HistoryFilters } from "./HistoryControls";
import { historyGraph, type GraphRow } from "./graph";
import type { HistoryTarget } from "./windows";

function CommitGraph({ row }: { row: GraphRow }) {
  const center = row.lane * 14 + 10;
  return (
    <svg
      width={Math.max(28, row.lanes * 14 + 10)}
      height={38}
      aria-hidden
      className="shrink-0 text-primary"
    >
      {row.edges.map((edge) => (
        <path
          key={`${edge.from}:${edge.to}:${edge.missing}`}
          d={`M ${edge.from * 14 + 10} ${edge.from === row.lane ? 19 : 0} L ${edge.from * 14 + 10} 24 L ${edge.to * 14 + 10} 38`}
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray={edge.missing ? "3 3" : undefined}
          fill="none"
        />
      ))}
      <path d={`M ${center} 0 V 19`} stroke="currentColor" strokeWidth="1.5" />
      <circle cx={center} cy={19} r={3.5} fill="currentColor" />
    </svg>
  );
}

function CommitRow({
  commit,
  graph,
  labels,
  selected,
  onSelect,
}: {
  commit: GitHistoryCommit;
  graph: GraphRow;
  labels: string;
  selected: boolean;
  onSelect: (sha: string) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(commit.sha)}
      className="flex h-[38px] w-full items-center gap-2 border-b border-border/40 px-3 text-left text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-accent"
    >
      <CommitGraph row={graph} />
      <span className="min-w-0 flex-1 truncate">
        {labels ? <span className="mr-2 font-medium text-primary">{labels}</span> : null}
        {commit.subject}
      </span>
      <span className="hidden w-24 truncate text-muted-foreground @[480px]/commits:block">
        {commit.author}
      </span>
      <time
        className="hidden w-20 shrink-0 text-muted-foreground @[680px]/commits:block"
        dateTime={commit.committedAt}
      >
        {new Date(commit.committedAt).toLocaleDateString()}
      </time>
      <span className="w-16 shrink-0 font-mono text-muted-foreground">
        {commit.sha.slice(0, 8)}
      </span>
    </button>
  );
}

interface CommitListProps {
  target: HistoryTarget;
  repository: GitHistoryRepository;
  branch: string;
  filters: HistoryFilters;
  selected: string | null;
  onSelect: (sha: string) => void;
}

export function CommitList({
  target,
  repository,
  branch,
  filters,
  selected,
  onSelect,
}: CommitListProps) {
  const gt = useGT();
  const [offset, setOffset] = useState(0);
  const tips = historyTips(repository, branch);
  const query = useEnvironmentQuery(
    gitHistory.log({
      environmentId: target.environmentId,
      input: { cwd: target.cwd, tips, offset, ...filters },
    }),
  );
  const commits = query.data?.commits ?? [];
  return (
    <section
      aria-label={gt("Commits")}
      className="@container/commits flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex h-9 items-center justify-between border-b px-4 text-xs font-medium">
        <span>{gt("Commits")}</span>
        <span className="font-normal text-muted-foreground">
          {gt("Dashed lines indicate history outside this view.")}
        </span>
      </div>
      {query.error ? <HistoryNotice message={query.error} retry={query.refresh} /> : null}
      {query.isPending ? <HistoryNotice message={gt("Loading commits…")} /> : null}
      <CommitRows
        commits={commits}
        repository={repository}
        pending={query.isPending}
        error={query.error}
        selected={selected}
        onSelect={onSelect}
      />
      <CommitPager
        offset={offset}
        nextOffset={query.data?.nextOffset ?? null}
        pending={query.isPending}
        setOffset={setOffset}
      />
    </section>
  );
}

function CommitRows({
  commits,
  repository,
  pending,
  error,
  selected,
  onSelect,
}: {
  commits: readonly GitHistoryCommit[];
  repository: GitHistoryRepository;
  pending: boolean;
  error: string | null;
  selected: string | null;
  onSelect: (sha: string) => void;
}) {
  const gt = useGT();
  const graph = historyGraph(commits);
  const labels = new Map<string, string[]>();
  for (const ref of repository.refs)
    labels.set(ref.sha, [
      ...(labels.get(ref.sha) ?? []),
      ref.name.replace(/^refs\/(heads|remotes|tags)\//, ""),
    ]);
  return (
    <div className="min-h-0 flex-1 overflow-auto" aria-busy={pending}>
      {commits.map((commit, index) => (
        <CommitRow
          key={commit.sha}
          commit={commit}
          graph={graph[index]!}
          labels={(labels.get(commit.sha) ?? []).join(", ")}
          selected={selected === commit.sha}
          onSelect={onSelect}
        />
      ))}
      {!pending && !error && commits.length === 0 ? (
        <HistoryNotice
          message={
            repository.head === null && repository.refs.length === 0
              ? gt("This repository has no commits yet.")
              : gt("No commits match these filters.")
          }
        />
      ) : null}
    </div>
  );
}

function CommitPager({
  offset,
  nextOffset,
  pending,
  setOffset,
}: {
  offset: number;
  nextOffset: number | null;
  pending: boolean;
  setOffset: (offset: number) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center justify-between border-t px-3 py-2 text-xs text-muted-foreground">
      <Button
        size="sm"
        variant="ghost"
        disabled={offset === 0 || pending}
        onClick={() => setOffset(Math.max(0, offset - 100))}
      >
        {gt("Previous")}
      </Button>
      <span>{gt("Page {page}", { page: offset / 100 + 1 })}</span>
      <Button
        size="sm"
        variant="ghost"
        disabled={nextOffset == null || pending}
        onClick={() => {
          if (nextOffset != null) setOffset(nextOffset);
        }}
      >
        {gt("Next")}
      </Button>
    </div>
  );
}

function historyTips(repository: GitHistoryRepository, branch: string) {
  return branch
    ? repository.refs.filter((ref) => ref.name === branch).map((ref) => ref.sha)
    : [
        ...new Set([
          ...repository.refs.map((ref) => ref.sha),
          ...(repository.head ? [repository.head] : []),
        ]),
      ];
}
