import { wrapCoreCSS } from "@pierre/diffs";
import type { GitHistoryDetail } from "@t3tools/contracts";
import { getRenderablePatch, resolveDiffThemeName } from "~/lib/diffRendering";
import { useGT } from "gt-react";
import { useState } from "react";
import { ExternalLinkIcon } from "lucide-react";
import { Button } from "../ui/button";
import { gitHistory } from "~/state/gitHistory";
import { useEnvironmentQuery } from "~/state/query";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { StyledDiffCodeView } from "../diffs/StyledDiffCodeView";
import { HistoryNotice, HistorySelect } from "./HistoryControls";
import { openGitHistoryWindow, type HistoryTarget } from "./windows";

const CROSS_DOCUMENT_CORE_CSS = wrapCoreCSS();

function restoreDiffStyles(
  node: HTMLElement,
  _instance: unknown,
  phase: "mount" | "update" | "unmount",
) {
  if (phase === "unmount" || node.ownerDocument === document) return;
  const shadow = node.shadowRoot;
  if (!shadow || shadow.querySelector("[data-history-core]")) return;
  const style = node.ownerDocument.createElement("style");
  style.dataset.historyCore = "";
  style.textContent = CROSS_DOCUMENT_CORE_CSS;
  shadow.prepend(style);
}

function CommitMetadata({
  detail,
  onSelect,
}: {
  detail: GitHistoryDetail;
  onSelect: (sha: string) => void;
}) {
  const gt = useGT();
  const { commit } = detail;
  return (
    <details className="shrink-0 border-b px-4 py-2 text-xs">
      <summary className="cursor-pointer text-muted-foreground focus-visible:outline-ring">
        {gt("Commit details")}
      </summary>
      <div className="mt-2 grid gap-2">
        <code className="select-all break-all text-muted-foreground">{commit.sha}</code>
        <p>
          <span className="text-muted-foreground">{gt("Author")}: </span>
          {`${commit.author} <${commit.authorEmail}>`}
          <br />
          <time dateTime={commit.authoredAt}>{new Date(commit.authoredAt).toLocaleString()}</time>
        </p>
        <p>
          <span className="text-muted-foreground">{gt("Committer")}: </span>
          {`${commit.committer} <${commit.committerEmail}>`}
          <br />
          <time dateTime={commit.committedAt}>{new Date(commit.committedAt).toLocaleString()}</time>
        </p>
        <div className="flex flex-wrap gap-2">
          <span className="text-muted-foreground">{gt("Parents")}:</span>
          {commit.parents.length === 0
            ? gt("Root commit")
            : commit.parents.map((sha) => (
                <button
                  key={sha}
                  type="button"
                  className="font-mono text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => onSelect(sha)}
                >
                  {sha.slice(0, 8)}
                </button>
              ))}
        </div>
        <div className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-sm leading-relaxed">
          {detail.message}
        </div>
      </div>
    </details>
  );
}

function PatchViewer({ patch }: { patch: string }) {
  const gt = useGT();
  const resolvedTheme = useRenderedAppearance();
  const parsed = getRenderablePatch(patch, "git-history");
  if (parsed?.kind === "raw")
    return (
      <div className="h-full overflow-auto">
        <HistoryNotice message={parsed.reason} />
        <pre className="whitespace-pre-wrap p-3 font-mono text-xs">{parsed.text}</pre>
      </div>
    );
  const files = parsed?.kind === "files" ? parsed.files : [];
  if (!files.length)
    return <HistoryNotice message={gt("No text diff is available for this file.")} />;
  return (
    <StyledDiffCodeView
      className="h-full"
      items={files.map((fileDiff, index) => ({
        type: "diff" as const,
        id: String(index),
        fileDiff,
      }))}
      options={{
        theme: resolveDiffThemeName(resolvedTheme),
        diffStyle: "split",
        themeType: resolvedTheme,
        onPostRender: restoreDiffStyles,
      }}
    />
  );
}

export function CommitPatch({
  target,
  revision,
  parent,
  path,
}: {
  target: HistoryTarget;
  revision: string;
  parent: string | null;
  path: string;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    gitHistory.diff({
      environmentId: target.environmentId,
      input: { cwd: target.cwd, revision, ...(parent ? { parent } : {}), path },
    }),
  );
  if (query.error) return <HistoryNotice message={query.error} retry={query.refresh} />;
  if (!query.data || query.isPending) return <HistoryNotice message={gt("Loading diff…")} />;
  if (query.data.truncated)
    return (
      <HistoryNotice
        message={gt(
          "This diff exceeds the preview limit. Open the repository in your Git client to inspect the complete change.",
        )}
      />
    );
  return <PatchViewer patch={query.data.patch} />;
}

interface CommitFilesProps {
  detail: GitHistoryDetail;
  expand?: React.ReactNode;
  path: string | null;
  onSelect: (path: string) => void;
}

export function CommitFiles({ detail, path, onSelect, expand }: CommitFilesProps) {
  const gt = useGT();
  if (detail.comparisonUnavailable)
    return (
      <HistoryNotice
        message={gt(
          "The parent commit is missing from this clone. Commit details remain available; the file comparison is unavailable.",
        )}
      />
    );
  return (
    <>
      {detail.truncated ? (
        <HistoryNotice
          message={gt("The changed-file list is incomplete because it exceeds the preview limit.")}
        />
      ) : null}
      {detail.files.length === 0 ? (
        <HistoryNotice message={gt("No file changes against this parent.")} />
      ) : (
        detail.files.map((file) => (
          <div key={file.path} className="flex items-center">
            <button
              type="button"
              aria-pressed={path === file.path}
              onClick={() => onSelect(file.path)}
              className="flex min-w-0 flex-1 items-center gap-2 px-4 py-2 text-left text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-accent"
            >
              <span className="w-8 shrink-0 font-mono text-muted-foreground">{file.status}</span>
              <span className="min-w-0 truncate">
                {file.oldPath ? `${file.oldPath} → ` : ""}
                {file.path}
              </span>
            </button>
            {file.path === path && expand}
          </div>
        ))
      )}
    </>
  );
}

interface CommitDetailsProps {
  target: HistoryTarget;
  detail: GitHistoryDetail;
  container: HTMLElement;
  onSelect: (revision: string, parent?: string) => void;
}

export function CommitDetails({ target, detail, container, onSelect }: CommitDetailsProps) {
  const gt = useGT();
  const [path, setPath] = useState<string | null>(null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <CommitMetadata detail={detail} onSelect={onSelect} />
      <ParentPicker
        detail={detail}
        container={container}
        onChange={(value) => onSelect(detail.commit.sha, value)}
      />
      <div className="max-h-44 shrink-0 overflow-auto border-b">
        <CommitFiles
          detail={detail}
          path={path}
          onSelect={setPath}
          expand={path && <ExpandDiff key={path} target={target} detail={detail} path={path} />}
        />
      </div>
      <div className="min-h-64 flex-1 overflow-hidden">
        {path ? (
          <CommitPatch
            key={`${detail.commit.sha}:${detail.parent}:${path}`}
            target={target}
            revision={detail.commit.sha}
            parent={detail.parent}
            path={path}
          />
        ) : (
          <HistoryNotice message={gt("Select a file to inspect its diff.")} />
        )}
      </div>
    </div>
  );
}

function ParentPicker({
  detail,
  container,
  onChange,
}: {
  detail: GitHistoryDetail;
  container: HTMLElement;
  onChange: (parent: string) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-2 border-b p-3 text-xs">
      <span>{gt("Compare with")}</span>
      {detail.commit.parents.length > 0 ? (
        <div className="min-w-0 flex-1">
          <HistorySelect
            label={gt("Comparison parent")}
            value={detail.parent ?? ""}
            container={container}
            choices={detail.commit.parents.map((sha, index) => ({
              value: sha,
              label: `${index + 1} · ${sha.slice(0, 12)}`,
            }))}
            onChange={(value) => {
              onChange(value);
            }}
          />
        </div>
      ) : (
        <span>{gt("Empty tree")}</span>
      )}
    </div>
  );
}

function ExpandDiff({
  target,
  detail,
  path,
}: Pick<CommitDetailsProps, "target" | "detail"> & { path: string }) {
  const gt = useGT();
  const [blocked, setBlocked] = useState(false);
  return (
    <div className="pe-2">
      <Button
        size="xs"
        variant="ghost"
        onClick={() => setBlocked(!openGitHistoryWindow(target, { detail, path }))}
      >
        <ExternalLinkIcon aria-hidden />
        {gt("Expand diff")}
      </Button>
      {blocked && <HistoryNotice message={gt("Could not open the Git history window.")} />}
    </div>
  );
}
