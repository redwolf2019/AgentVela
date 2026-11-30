# Git history on Desktop

Click **Git history** in a Desktop thread's header to browse its repository in a separate window.
If the thread reaches several repositories, choose one first. The window stays on that environment
and checkout when you switch threads; opening the same checkout again focuses its existing window.
Closing the main window closes its Git windows.

## Find a commit

The left pane lists local branches, cached remote branches, and tags. Select one to filter the
history, or use **All branches and tags** to include them together with the current HEAD. Selecting
a branch here changes the view; it does not check out that branch.

Search full commit messages or filter by author name/email, date range, and repository-relative
file or directory path. Dates use commit time in your local timezone. Filters apply to the selected
history, which is loaded in pages of 100 commits. **Go to commit SHA** opens the details of a full
or unambiguous abbreviated SHA, including commits outside the current filters. Dashed graph lines
mark parents outside the displayed page or filter.

Select a commit to read its complete message, author and committer information, and parent SHAs.
Choose a changed file to view its diff. Merge commits compare against their first parent by
default; **Compare with** lets you select another parent. A repository's first commit compares
against an empty tree.

## Refresh and Fetch

**Refresh** rereads local records, including the open commit and diff. **Fetch** updates remote
tracking branches using the selected environment's Git credentials. With several remotes, choose
one or **All remotes**. It does not pull, move local branches, prune deleted remote branches, or
download tags. Tags already present in the clone remain visible.

For an SSH or other remote environment, these operations run on that environment's server.
Browsing requires file-read access; Fetch also requires source-control write access. A failed
Fetch leaves cached records available and reports the failed remote.

Shallow clones can lack parents, and partial clones can lack file contents. The viewer reports
unavailable comparisons without fetching missing objects automatically. Use your Git client to
obtain missing history or objects, then refresh. Oversized diffs and file lists have explicit
preview-limit notices; inspect the complete change in your Git client.
