import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { VcsStatusResult } from "@t3tools/contracts";
import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

function truncateMiddle(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }

  const headLength = Math.ceil((maxLength - 1) / 2);
  const tailStart = value.length - Math.floor((maxLength - 1) / 2);
  const headEnd = splitsSurrogatePair(value, headLength) ? headLength - 1 : headLength;
  const tailFrom = splitsSurrogatePair(value, tailStart) ? tailStart + 1 : tailStart;
  return `${value.slice(0, headEnd)}…${value.slice(tailFrom)}`;
}

export function compactMenuBranchLabel(branch: string): string {
  return truncateMiddle(branch, 24);
}

export function compactMenuStatus(
  gitStatus: VcsStatusResult | null,
  resolve: MessageResolver = m,
): string {
  if (!gitStatus) {
    return resolve(msg("Checking status"));
  }
  if (!gitStatus.isRepo) {
    return resolve(msg("Not a repo"));
  }

  const parts: string[] = [];
  if (gitStatus.hasWorkingTreeChanges) {
    const fileCount = gitStatus.workingTree.fileCount ?? gitStatus.workingTree.files.length;
    parts.push(
      resolve(
        msg("{count, plural, one {{count} changed} other {{count} changed}}", {
          count: fileCount,
        }),
      ),
    );
  } else if (gitStatus.aheadCount === 0 && gitStatus.behindCount === 0) {
    parts.push(resolve(msg("Clean", { $context: "git working tree has no changes" })));
  }
  if (gitStatus.aheadCount > 0) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} ahead} other {{count} ahead}}", {
          count: gitStatus.aheadCount,
        }),
      ),
    );
  }
  if (gitStatus.behindCount > 0) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} behind} other {{count} behind}}", {
          count: gitStatus.behindCount,
        }),
      ),
    );
  }
  if (gitStatus.pr?.state === "open") {
    const { shortLabel } = sourceControlClients.get(
      gitStatus.sourceControlProvider?.kind,
    ).changeRequest;
    parts.push(`${shortLabel} #${gitStatus.pr.number}`);
  }

  return parts.join(" · ");
}
