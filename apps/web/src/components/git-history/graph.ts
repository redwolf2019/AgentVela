import type { GitHistoryCommit } from "@t3tools/contracts";

export interface GraphRow {
  readonly lane: number;
  readonly lanes: number;
  readonly edges: readonly { from: number; to: number; missing: boolean }[];
}

export function historyGraph(commits: readonly GitHistoryCommit[]): GraphRow[] {
  const visible = new Set(commits.map((commit) => commit.sha));
  const lanes: string[] = [];
  const rows = commits.map((commit) => {
    let lane = lanes.indexOf(commit.sha);
    if (lane === -1) {
      lane = lanes.length;
      lanes.push(commit.sha);
    }
    const before = [...lanes];
    lanes.splice(lane, 1);
    const parents = commit.parents.filter((parent) => visible.has(parent));
    for (const [index, parent] of parents.entries()) {
      if (!lanes.includes(parent)) lanes.splice(Math.min(lane + index, lanes.length), 0, parent);
    }
    const edges = before.flatMap((sha, from) =>
      sha === commit.sha ? [] : [{ from, to: lanes.indexOf(sha), missing: false }],
    );
    for (const parent of commit.parents) {
      const to = lanes.indexOf(parent);
      edges.push({ from: lane, to: to < 0 ? lane : to, missing: to < 0 });
    }
    return { lane, lanes: Math.max(before.length, lanes.length), edges };
  });
  const width = Math.max(2, ...rows.map((row) => row.lanes));
  return rows.map((row) => ({ ...row, lanes: width }));
}
