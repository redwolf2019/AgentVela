import { useGT } from "gt-react";
import { CornerDownRightIcon, ListFilterIcon, XIcon } from "lucide-react";
import { useId, useRef, useState, type RefObject, type FormEvent } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

type Field = "query" | "author" | "path" | "since" | "until";
export type HistoryFilters = Partial<Record<Field, string>>;

export function historyLogFilters({ since, until, ...text }: HistoryFilters) {
  return {
    ...text,
    ...(since ? { since: Math.floor(new Date(`${since}T00:00:00`).getTime() / 1000) } : {}),
    ...(until ? { until: Math.floor(new Date(`${until}T23:59:59`).getTime() / 1000) } : {}),
  };
}

function AdvancedFields({ filters }: { filters: HistoryFilters }) {
  const gt = useGT();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_9rem_9rem_auto] items-end gap-x-3 gap-y-1 border-t pt-2 text-xs">
      <label>
        {gt("Author")}
        <Input name="author" defaultValue={filters.author} placeholder={gt("Name or email")} />
      </label>
      <label>
        {gt("File or directory")}
        <Input
          name="path"
          defaultValue={filters.path}
          placeholder={gt("Repository-relative path")}
        />
      </label>
      <label>
        {gt("From")}
        <Input name="since" type="date" defaultValue={filters.since} />
      </label>
      <label>
        {gt("Through")}
        <Input name="until" type="date" defaultValue={filters.until} />
      </label>
      <Button type="submit" size="sm">
        {gt("Apply filters")}
      </Button>
      <p className="col-start-3 col-span-3 text-muted-foreground">
        {gt("Dates use commit time in your local timezone.")}
      </p>
    </div>
  );
}

function AppliedFilters({
  filters,
  remove,
}: {
  filters: HistoryFilters;
  remove: (field?: Field) => void;
}) {
  const gt = useGT();
  const labels = {
    query: gt("Commit message"),
    author: gt("Author"),
    path: gt("File or directory"),
    since: gt("From"),
    until: gt("Through"),
  };
  const fields = (Object.keys(labels) as Field[]).filter((key) => filters[key]);
  if (!fields.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {fields.map((key) => {
        const label = gt("{field}: {value}", { field: labels[key], value: filters[key] });
        return (
          <Button
            key={key}
            type="button"
            variant="outline"
            size="xs"
            aria-label={gt("Remove {name}", { name: label })}
            onClick={() => remove(key)}
          >
            <span className="max-w-48 truncate">{label}</span>
            <XIcon aria-hidden />
          </Button>
        );
      })}
      <Button type="button" size="xs" variant="ghost" onClick={() => remove()}>
        {gt("Clear all conditions")}
      </Button>
    </div>
  );
}

function CommitLocator({
  onLocate,
  onCancel,
}: {
  onLocate: (sha: string) => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  return (
    <form
      className="flex items-center gap-2 border-t pt-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        onLocate(String(new FormData(event.currentTarget).get("sha")).toLowerCase());
      }}
    >
      <div className="w-72">
        <Input
          name="sha"
          font="mono"
          ref={(input) => input?.focus()}
          aria-label={gt("Commit SHA")}
          placeholder={gt("Go to commit SHA")}
          pattern="[a-fA-F0-9]{7,64}"
          required
        />
      </div>
      <Button type="submit" variant="outline" size="sm">
        {gt("Go to commit")}
      </Button>
    </form>
  );
}

interface HistorySearchProps {
  filters: HistoryFilters;
  onSearch: (filters: HistoryFilters) => void;
  onLocate: (sha: string) => void;
}

type SearchPanel = "filters" | "sha" | null;

function readFilters(form: HTMLFormElement, filters: HistoryFilters) {
  const values = new FormData(form);
  const next = { ...filters };
  for (const field of ["query", "author", "path", "since", "until"] as const) {
    if (!values.has(field)) continue;
    const value = String(values.get(field)).trim();
    if (value) next[field] = value;
    else delete next[field];
  }
  return next;
}

function useSearchForm({ filters, onSearch }: Pick<HistorySearchProps, "filters" | "onSearch">) {
  const [panel, setPanel] = useState<SearchPanel>(null);
  const [error, setError] = useState(false);
  const query = useRef<HTMLInputElement>(null);
  const close = () => {
    setPanel(null);
    setError(false);
    query.current?.focus();
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = readFilters(event.currentTarget, filters);
    if (next.since && next.until && next.since > next.until) {
      setError(true);
      return;
    }
    onSearch(next);
    close();
  };
  const remove = (field?: Field) => {
    const next = { ...filters };
    if (field) delete next[field];
    if ((!field || field === "query") && query.current) query.current.value = "";
    onSearch(field ? next : {});
    close();
  };
  const toggle = (value: Exclude<SearchPanel, null>) => {
    setError(false);
    setPanel(panel === value ? null : value);
  };
  return { panel, error, query, close, toggle, submit, remove };
}

function SearchBar({
  query,
  panel,
  toggle,
  id,
}: {
  query: RefObject<HTMLInputElement | null>;
  panel: SearchPanel;
  toggle: (panel: Exclude<SearchPanel, null>) => void;
  id: string;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-2">
      <Input
        ref={query}
        nativeInput
        name="query"
        type="search"
        aria-label={gt("Commit message")}
        placeholder={gt("Search full messages")}
      />
      <Button type="submit" size="sm">
        {gt("Search")}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={panel === "filters"}
        aria-controls={panel === "filters" ? id : undefined}
        onClick={() => toggle("filters")}
      >
        <ListFilterIcon aria-hidden />
        {gt("Filters")}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-expanded={panel === "sha"}
        aria-controls={panel === "sha" ? id : undefined}
        onClick={() => toggle("sha")}
      >
        <CornerDownRightIcon aria-hidden />
        {gt("Go to commit SHA")}
      </Button>
    </div>
  );
}

export function HistorySearch(props: HistorySearchProps) {
  const gt = useGT();
  const form = useSearchForm(props);
  const id = useId();
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b px-4 py-2">
      <form
        className="grid gap-2"
        onSubmit={form.submit}
        onKeyDown={(event) => {
          if (event.key === "Escape" && form.panel) {
            event.preventDefault();
            form.close();
          }
        }}
      >
        <SearchBar query={form.query} panel={form.panel} toggle={form.toggle} id={id} />
        {form.panel === "filters" && (
          <div id={id}>
            <AdvancedFields filters={props.filters} />
          </div>
        )}
        {form.error && (
          <p role="alert" className="text-xs text-destructive">
            {gt("The start date must not be after the end date.")}
          </p>
        )}
      </form>
      {form.panel === "sha" && (
        <div id={id}>
          <CommitLocator
            onCancel={form.close}
            onLocate={(sha) => {
              form.close();
              props.onLocate(sha);
            }}
          />
        </div>
      )}
      <AppliedFilters filters={props.filters} remove={form.remove} />
    </div>
  );
}
