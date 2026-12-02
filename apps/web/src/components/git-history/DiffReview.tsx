import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, PanelLeftIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { CommitFiles, CommitPatch } from "./CommitDetails";
import { openGitHistoryWindow, type HistoryTarget, type ReviewSelection } from "./windows";

export function DiffReview({ target, review }: { target: HistoryTarget; review: ReviewSelection }) {
  const gt = useGT();
  const [showFiles, setShowFiles] = useState(true);
  const { detail, path } = review;
  const select = (nextPath: string) => openGitHistoryWindow(target, { detail, path: nextPath });
  return (
    <main className="flex h-screen min-h-0 flex-col bg-background text-foreground">
      <header className="flex shrink-0 items-center gap-3 border-b px-3 py-2">
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={showFiles}
          onClick={() => setShowFiles(!showFiles)}
        >
          <PanelLeftIcon aria-hidden />
          {gt("Files")}
        </Button>
        <code className="text-xs text-muted-foreground">{detail.commit.sha.slice(0, 8)}</code>
        <h1 className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-sm">
          {path}
        </h1>
        <FileNavigation review={review} select={select} />
      </header>
      <div className="flex min-h-0 flex-1">
        {showFiles && (
          <nav aria-label={gt("Files")} className="w-64 shrink-0 overflow-auto border-e">
            <CommitFiles detail={detail} path={path} onSelect={select} />
          </nav>
        )}
        <div className="min-w-0 flex-1 overflow-hidden">
          <CommitPatch
            key={JSON.stringify([detail.commit.sha, detail.parent, path])}
            target={target}
            revision={detail.commit.sha}
            parent={detail.parent}
            path={path}
          />
        </div>
      </div>
    </main>
  );
}

function FileNavigation({
  review,
  select,
}: {
  review: ReviewSelection;
  select: (path: string) => void;
}) {
  const gt = useGT();
  const files = review.detail.files;
  const index = files.findIndex((file) => file.path === review.path);
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={gt("Previous file")}
        disabled={index <= 0}
        onClick={() => select(files[index - 1]!.path)}
      >
        <ChevronLeftIcon aria-hidden />
      </Button>
      <span className="text-xs tabular-nums">
        {index + 1}/{files.length}
        {review.detail.truncated ? "+" : ""}
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={gt("Next file")}
        disabled={index + 1 >= files.length}
        onClick={() => select(files[index + 1]!.path)}
      >
        <ChevronRightIcon aria-hidden />
      </Button>
    </>
  );
}
