import type {
  GitHistoryDetail,
  GitHistoryDetailInput,
  GitHistoryLog,
  GitHistoryRepository,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState, type RefObject } from "react";
import { ArrowLeftIcon } from "lucide-react";
import { gitHistory } from "~/state/gitHistory";
import { useEnvironmentQuery, type EnvironmentQueryView } from "~/state/query";
import { Button } from "../ui/button";
import { CommitList } from "./CommitList";
import { CommitDetails } from "./CommitDetails";
import { HistoryNotice } from "./HistoryControls";
import { historyLogFilters, type HistoryFilters } from "./HistorySearch";
import type { HistoryTarget } from "./windows";

export type HistorySelection = Omit<GitHistoryDetailInput, "cwd">;
interface HistoryResultsProps {
  pane: RefObject<HTMLElement | null>;
  selected: HistorySelection | null;
  onSelect: (revision: string, parent?: string) => void;
  target: HistoryTarget;
  repository: GitHistoryRepository;
  branch: string;
  filters: HistoryFilters;
  container: HTMLElement;
}

function useHistoryQueries(
  { target, repository, branch, filters, selected }: HistoryResultsProps,
  offset: number,
) {
  const { environmentId, cwd } = target;
  const log = useEnvironmentQuery(
    gitHistory.log({
      environmentId,
      input: {
        cwd,
        tips: historyTips(repository, branch),
        offset,
        ...historyLogFilters(filters),
      },
    }),
  );
  const query = useEnvironmentQuery(
    selected
      ? gitHistory.detail({
          environmentId,
          input: { cwd, ...selected },
        })
      : null,
  );
  return { log, query };
}

export function HistoryResults(props: HistoryResultsProps) {
  const { target, repository, pane, selected, onSelect, container } = props;
  const gt = useGT();
  const [offset, setOffset] = useState(0);
  const list = useRef<HTMLElement>(null);
  const { log, query } = useHistoryQueries(props, offset);
  const back = () =>
    (
      list.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ?? list.current
    )?.focus();
  return (
    <>
      <CommitList
        repository={repository}
        query={log}
        selected={query.data?.commit.sha ?? selected?.revision ?? null}
        onSelect={onSelect}
        offset={offset}
        setOffset={setOffset}
        listRef={list}
      />
      <aside
        ref={pane}
        tabIndex={-1}
        aria-label={gt("Commit details")}
        className="flex w-[42%] min-w-80 shrink-0 flex-col border-l focus-visible:outline-ring"
      >
        {selected ? (
          <SelectionDetails
            query={query}
            target={target}
            container={container}
            onSelect={onSelect}
            selected={selected}
            log={log}
            back={back}
          />
        ) : (
          <HistoryNotice message={gt("Select a commit to read its message and changes.")} />
        )}
      </aside>
    </>
  );
}

function SelectionDetails({
  query,
  log,
  selected,
  target,
  container,
  onSelect,
  back,
}: Pick<HistoryResultsProps, "target" | "container" | "onSelect"> & {
  selected: HistorySelection;
  query: EnvironmentQueryView<GitHistoryDetail>;
  log: EnvironmentQueryView<GitHistoryLog>;
  back: () => void;
}) {
  const gt = useGT();
  const detail = query.data;
  const outside =
    detail &&
    log.isSuccess &&
    !log.isPending &&
    !log.data?.commits.some((item) => item.sha === detail.commit.sha);
  return (
    <>
      <DetailHeading
        subject={detail?.commit.subject}
        sha={detail?.commit.sha ?? selected.revision}
        back={back}
      />
      {outside && (
        <HistoryNotice message={gt("This commit is outside the current results page.")} />
      )}
      {query.error && <HistoryNotice message={query.error} retry={query.refresh} />}
      {query.isPending && <HistoryNotice message={gt("Loading commit…")} />}
      {detail && (
        <div className="min-h-0 flex-1 overflow-auto">
          <CommitDetails
            key={detail.commit.sha + ":" + detail.parent}
            detail={detail}
            target={target}
            container={container}
            onSelect={onSelect}
          />
        </div>
      )}
    </>
  );
}

function DetailHeading({
  subject,
  sha,
  back,
}: {
  subject: string | undefined;
  sha: string;
  back: () => void;
}) {
  const gt = useGT();
  return (
    <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
      <Button size="xs" variant="ghost" aria-label={gt("Back to commits")} onClick={back}>
        <ArrowLeftIcon aria-hidden />
        {gt("Commits")}
      </Button>
      <h2 className="min-w-0 flex-1 line-clamp-2 break-words text-sm font-semibold">{subject}</h2>
      <code className="select-all text-xs text-muted-foreground">{sha.slice(0, 8)}</code>
    </header>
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
