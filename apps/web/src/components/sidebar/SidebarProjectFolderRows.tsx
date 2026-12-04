import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { REVEAL_ROW_CLASS_NAME } from "./SidebarListMarkers";
import { SidebarProjectFolderHeader, sidebarFolderRowId } from "./SidebarProjectFolderHeader";
import type { SidebarProjectFolder } from "./useSidebarProjectFolders";

function SidebarFolderShowMoreRow(props: {
  folderRow: string;
  hiddenCount: number;
  showMore: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  return (
    <li className="list-none">
      <button
        type="button"
        data-sidebar-row={`${props.folderRow}:more`}
        data-sidebar-parent={props.folderRow}
        onClick={props.onClick}
        className={REVEAL_ROW_CLASS_NAME}
      >
        <ChevronDownIcon
          aria-hidden
          className={cn("size-4 shrink-0", !props.showMore && "rotate-180")}
        />
        {props.showMore
          ? gt("{count, plural, one {Show {count} more} other {Show {count} more}}", {
              count: props.hiddenCount,
            })
          : gt("Show less")}
      </button>
    </li>
  );
}

// Rows stay siblings of the list's other rows, so a thread moving between a folder
// and a shelf keeps its element.
export function sidebarProjectFolderRows(input: {
  readonly folders: readonly SidebarProjectFolder[];
  readonly renderThreadRow: (thread: EnvironmentThreadShell, folderRow: string) => ReactNode;
  readonly onToggle: (group: SidebarProjectSnapshot) => void;
  readonly onToggleShowAll: (projectKey: string) => void;
  readonly onNewThread: (group: SidebarProjectSnapshot) => void;
  readonly onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}): ReactNode[] {
  return input.folders.flatMap((folder) => {
    const { projectKey } = folder.group;
    const folderRow = sidebarFolderRowId(projectKey);
    const showMore = !folder.collapsed && folder.hiddenThreads.length > 0;
    return [
      <SidebarProjectFolderHeader
        key={`project-folder:${projectKey}`}
        group={folder.group}
        collapsed={folder.collapsed}
        hiddenThreads={folder.hiddenThreads}
        onToggle={input.onToggle}
        onNewThread={input.onNewThread}
        onContextMenu={input.onContextMenu}
      />,
      ...folder.threads.map((thread) => input.renderThreadRow(thread, folderRow)),
      ...(showMore || folder.canShowLess
        ? [
            <SidebarFolderShowMoreRow
              key={`project-folder-more:${projectKey}`}
              folderRow={folderRow}
              hiddenCount={folder.hiddenThreads.length}
              showMore={showMore}
              onClick={() => input.onToggleShowAll(projectKey)}
            />,
          ]
        : []),
    ];
  });
}
