import { GitHistoryError, type GitHistoryCommit, type GitHistoryFile } from "@t3tools/contracts";

export const HISTORY_FORMAT = "%H%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%s";

export function parseHistoryCommits(stdout: string): GitHistoryCommit[] {
  if (!stdout) return [];
  const fields = stdout.split("\0");
  if (fields.pop() !== "" || fields.length % 9 !== 0)
    throw new GitHistoryError({ reason: "invalidOutput" });
  const commits: GitHistoryCommit[] = [];
  for (let index = 0; index < fields.length; index += 9) {
    const [
      sha,
      parents,
      author,
      authorEmail,
      authoredAt,
      committer,
      committerEmail,
      committedAt,
      subject,
    ] = fields.slice(index, index + 9);
    commits.push({
      sha: sha!,
      parents: parents ? parents.split(" ") : [],
      author: author!,
      authorEmail: authorEmail!,
      authoredAt: authoredAt!,
      committer: committer!,
      committerEmail: committerEmail!,
      committedAt: committedAt!,
      subject: subject!,
    });
  }
  return commits;
}

export function parseHistoryFiles(stdout: string, truncated: boolean): GitHistoryFile[] {
  const fields = stdout.split("\0");
  fields.pop();
  const files: GitHistoryFile[] = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index++];
    const firstPath = fields[index++];
    const renamed = status?.startsWith("R") || status?.startsWith("C");
    const path = renamed ? fields[index++] : firstPath;
    if (!status || firstPath === undefined || path === undefined) {
      if (truncated) break;
      throw new GitHistoryError({ reason: "invalidOutput" });
    }
    files.push({ status, path, oldPath: renamed ? firstPath : null });
  }
  return files;
}
