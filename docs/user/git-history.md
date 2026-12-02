# Git history on Desktop

In the Desktop thread details card, click **Git history** to open a separate window. The button
appears to the right of the branch selector, or on its own when the selector is hidden.
If the thread reaches several repositories, choose one first. The window stays on that environment
and checkout when you switch threads; opening the same checkout again focuses its existing window.
Closing the main window closes its Git windows.

## Find a commit

The left pane lists local branches, cached remote branches, and tags. Select one to filter the
history, or use **All branches and tags** to include them together with the current HEAD. Selecting
a branch here changes the view; it does not check out that branch.

Type part of a commit message and press Enter to search. Open **Filters** to narrow the results by
author name or email, repository-relative path, or date range, then choose **Apply filters**. Dates
use commit time in your local timezone. Applied conditions appear below the search field. Remove one
there, or choose **Clear all conditions** to start over.

The list shows 100 commits per page. Dashed graph lines mark parents outside the displayed page or
filter. Changing branches or applying a search clears the open commit. To inspect a commit outside
the list, choose **Go to commit SHA** and enter its full SHA or an unambiguous prefix.

Click a commit or focus its row and press Enter to open the changed files. Choose a file to view
its diff. The subject and short SHA stay visible while you scroll. Expand **Commit details** for
the full message, author, committer, and parent SHAs. Use the **Commits** button to return keyboard
focus to the selected row. Merge commits compare against their first parent by default.
**Compare with** lets you select another parent. A repository's first commit compares against an empty tree.

Choose **Expand diff** beside the selected file to open a review window you can move to another
monitor. Use the file list to jump to a change or the arrows to step through files. Click **Files**
to hide or show the list. You can browse another commit or close Git history while you review.
Choosing **Expand diff** again in the same checkout brings the review window forward with the
new selection and its comparison parent.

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
