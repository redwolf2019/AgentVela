import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import { historyWindowsAtom } from "./windows";

const Workspace = lazy(() =>
  import("./HistoryWorkspace").then((module) => ({ default: module.HistoryWorkspace })),
);

export function HistoryWindowsHost() {
  const gt = useGT();
  const windows = useAtomValue(historyWindowsAtom);
  return windows.map((entry) =>
    entry.container
      ? createPortal(
          <RenderErrorBoundary
            fallback={
              <p className="p-4 text-sm text-muted-foreground">
                {gt("Git history could not be displayed. Close this window and try again.")}
              </p>
            }
          >
            <Suspense
              fallback={
                <p className="p-4 text-sm text-muted-foreground">{gt("Loading Git history…")}</p>
              }
            >
              <Workspace target={entry.target} container={entry.window.document.body} />
            </Suspense>
          </RenderErrorBoundary>,
          entry.container,
          entry.key,
        )
      : null,
  );
}
