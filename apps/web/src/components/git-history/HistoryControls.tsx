import { useGT } from "gt-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import type { GitHistoryLogInput } from "@t3tools/contracts";
import { useState, type FormEvent } from "react";

export type HistoryFilters = Pick<
  GitHistoryLogInput,
  "query" | "author" | "since" | "until" | "path"
>;

export function HistorySelect(props: {
  label: string;
  value: string;
  choices: readonly { value: string; label: string }[];
  container: HTMLElement;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      value={props.value}
      onValueChange={(value) => {
        if (value !== null) props.onChange(value);
      }}
    >
      <SelectTrigger size="sm" aria-label={props.label}>
        <SelectValue>{props.choices.find((item) => item.value === props.value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectPopup container={props.container}>
        {props.choices.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function HistoryFiltersForm({
  onSearch,
  onLocate,
}: {
  onSearch: (filters: HistoryFilters) => void;
  onLocate: (sha: string) => void;
}) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const filters = filtersFromForm(event.currentTarget);
    if (filters === null) {
      setError(gt("The start date must not be after the end date."));
      return;
    }
    setError(null);
    onSearch(filters);
  };
  return (
    <div className="flex flex-col gap-2 border-b px-4 py-3">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <CommitSearchFields />
        <Button type="submit" size="sm">
          {gt("Search")}
        </Button>
        <Button
          type="reset"
          size="sm"
          variant="ghost"
          onClick={() => {
            setError(null);
            onSearch({});
          }}
        >
          {gt("Clear")}
        </Button>
      </form>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <CommitLocator onLocate={onLocate} />
    </div>
  );
}

export function HistoryNotice({ message, retry }: { message: string; retry?: () => void }) {
  const gt = useGT();
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-muted-foreground"
    >
      <span>{message}</span>
      {retry ? (
        <Button size="sm" variant="outline" onClick={retry}>
          {gt("Retry")}
        </Button>
      ) : null}
    </div>
  );
}

function CommitSearchFields() {
  const gt = useGT();
  return (
    <>
      <label className="min-w-48 flex-1 text-xs text-muted-foreground">
        {gt("Commit message")}
        <Input name="query" placeholder={gt("Search full messages")} />
      </label>
      <label className="w-40 text-xs text-muted-foreground">
        {gt("Author")}
        <Input name="author" placeholder={gt("Name or email")} />
      </label>
      <label className="min-w-40 flex-1 text-xs text-muted-foreground">
        {gt("File or directory")}
        <Input name="path" placeholder={gt("Repository-relative path")} />
      </label>
      <label className="w-36 text-xs text-muted-foreground">
        {gt("From")}
        <Input name="since" type="date" />
      </label>
      <label className="w-36 text-xs text-muted-foreground">
        {gt("Through")}
        <Input name="until" type="date" />
      </label>
    </>
  );
}
function CommitLocator({ onLocate }: { onLocate: (sha: string) => void }) {
  const gt = useGT();
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const value = String(new FormData(event.currentTarget).get("sha") ?? "").trim();
        if (/^[a-fA-F0-9]{7,64}$/.test(value)) onLocate(value);
      }}
    >
      <div className="w-64">
        <Input
          name="sha"
          aria-label={gt("Commit SHA")}
          placeholder={gt("Go to commit SHA")}
          pattern="[a-fA-F0-9]{7,64}"
          required
        />
      </div>
      <Button type="submit" variant="outline" size="sm">
        {gt("Go to commit")}
      </Button>
      <span className="text-xs text-muted-foreground">
        {gt("Dates use commit time in your local timezone.")}
      </span>
    </form>
  );
}

function filtersFromForm(form: HTMLFormElement): HistoryFilters | null {
  const data = new FormData(form);
  const value = (name: string) => String(data.get(name) ?? "").trim();
  const since = value("since")
    ? Math.floor(new Date(`${value("since")}T00:00:00`).getTime() / 1000)
    : undefined;
  const until = value("until")
    ? Math.floor(new Date(`${value("until")}T23:59:59`).getTime() / 1000)
    : undefined;
  if (since !== undefined && until !== undefined && since > until) return null;
  return {
    query: value("query"),
    author: value("author"),
    path: value("path"),
    ...(since === undefined ? {} : { since }),
    ...(until === undefined ? {} : { until }),
  };
}
