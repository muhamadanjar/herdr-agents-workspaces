# Git dock for herdr-personal

Focus a terminal in a working tree and click **Git** next to **Subagent**. Git, Diff and Editor share the same resizable area. Changing views does not split your tab.

* **Git** opens the Power Tools graph. Use Refs for branches, tags, remotes and stashes. Select the uncommitted row to stage files and compose a commit. Check the button text carefully. With nothing staged, committing can include all changes. Select two commits with Shift for a comparison.
* **Diff** opens automatically when you select a file. The palette command **Git: Inspect working changes** also opens it from Git. Use the header to switch views, toggle wrapping, stage individual hunks and inspect history. Narrow layouts use a file picker. Click Git to return.
* **Editor** opens a working file from the native views. The editor can keep multiple files open. Check the file and machine before saving. Save edits before restarting Herdr. Automatic editor session restoration is disabled in this shared slot. Markdown `mermaid` fences render through Mermaid CLI (`mmdc`), which must be installed on the machine that hosts the file; remote Windows rendering is not supported.
* **Operations** opens inside Git. Use **Git** at the top left to return to the graph. Right-click a working file or commit to prefill its path or revision. Choose **Preview**, inspect the target, then confirm. Reopen Operations after HEAD changes.

## Workflow inventory

The reference was the installed LazyGit v0.66.2 binary and its default bindings printed by `lazygit -c`. The table distinguishes the adapted Power Tools features from the additions. It covers Git workflows, not keyboard or configuration parity.

| Area | Existing native UI | Added in Operations |
|---|---|---|
| Files | File and bulk staging, recovery stash for discard, hunk staging in Diff, Editor | Stage, unstage or permanently discard a hunk or changed line, restore file from revision |
| Stashes | Save all, inspect, apply, pop, drop | Tracked, staged, keep index, include untracked, one file, restore index, branch from stash |
| Integration | Fast-forward pull | Merge, fast-forward, rebase, cherry-pick or revert space-separated revisions in order, list conflicts, choose sides or both, mark resolved, continue, skip, abort |
| Commits | Compose commit, graph, comparisons, authors, file history | Amend, amend staged changes into an older commit, set or reset author, fixup commit, interactive linear, root and merge-preserving rebase, rebase onto an excluded base, soft/mixed/hard/keep/merge reset, bisect, reflog, revision diff stats |
| Refs | Create, switch, track and delete branches, create/delete/push tags | Rename branch, set upstream, annotated tag |
| Network | Fetch all, pull, push, publish upstream | Manage remotes, fetch one, pull by strategy, explicit force-with-lease |
| Worktrees | Open checked-out branches | List, add detached or on existing branch, move, lock, unlock, remove clean trees |

### Using selections and recovery

1. For a tracked modified text file, leave the hunk blank and preview. Choose numbered hunks such as `1,3`. Use `1,3-5;2` to select changed lines 1 and 3–5 from the first hunk and line 2 from the third. Blank line groups select entire hunks. Signs describe the patch to apply, so unstage and discard reverse the signs. Mode changes, binary files, missing final newlines, additions and deletions need whole-file actions.
2. For a conflict, choose **Merge and resolve**. Take ours or theirs replaces the working copy. Resolve block handles standard seven-character markers in LF text. Leave the block blank to list conflicts. During rebase ours means the new base. Use Editor for custom resolutions and diff3 markers. Inspect the file before **Mark resolved**, then **Continue**. Abort and skip can discard resolution work.
3. For interactive rebase enter the excluded base or `--root` and preview the list first. Enter every number once in the desired order, oldest first. For example, `p2 r1 f3 d4` picks the second commit, rewords the first, folds the third into it and drops the fourth. Use `s` for squash with combined messages or `e` to pause, amend and continue. One reword is supported per plan. Review the complete plan before confirming.
4. Force push targets one existing remote branch. Inspect the outgoing destination and the commits no longer reachable there. The lease uses the local remote-tracking SHA. Fetch and inspect incoming work if the lease fails.

Python 3.9+ runs a fixed helper on the repository machine through Herdr exec. Git receives argument arrays. Interactive rebase requires an executable temporary directory and Python on PATH. Preview fingerprints the worktree, index, refs, operation state, configuration and changed files. Confirmation repeats these checks. A concurrent writer can still race Git after validation. Large working trees may be slow. Long readouts are truncated and oversized write previews are refused. After an error or timeout inspect Status and Conflicts before retrying. A failed integration may leave a recoverable Git operation in progress.

Checkout and replay operations check ignored and untracked paths against their target trees and replay ranges; possible collisions are refused. Pull requires fetching and integrating an inspected tip when ignored files exist. Hidden `assume-unchanged` or `skip-worktree` files must match the index; linked worktrees and submodules must not contain local files before removal or cleanup.

### Additional workflows

| Operation | How to use it | Limits |
|---|---|---|
| Interactive merges | Use the listed order and pick, edit or reword. Git generates the merge labels, resets and merge commands. | Git recreates merges and may need conflict resolution again. No moving commits between merge parents or editing merge messages. |
| Cherry-pick queue | Right-click a graph commit, open Commit operations and queue its SHA. Return to Git and repeat. Cherry-pick fills the revision field in queue order. Edit that list to reorder. | In memory for the same source, branch and HEAD. A conflict uses Continue, Skip or Abort. |
| Undo and redo | Choose the number of branch reflog steps and review their targets. Undo and redo use reset --keep. | Requires a clean local branch and continuous files-backed branch reflog. No file undo, checkout traversal or undo of published changes. |
| Amend old commit | Stage changes, select an older commit and choose Amend old commit. | Linear history only. A fixup commit is created before autosquash; on conflict inspect status and continue or abort rebase. |
| Rebase onto | Supply an excluded base and destination. | Replays a linear range; tracked changes must be committed or stashed first. |
| Rename stash | Enter its zero-based number and a one-line message. | Git 2.56 has no stash rename command. On files-backed repositories the helper locks the stash ref and reflog, checks the original bytes and replaces only the selected message. Reftable is unsupported. |
| Submodules | List recursively, add an HTTPS dependency, initialize, update to the recorded commit, sync URLs or deactivate a clean module. | Plain individual paths. Deactivation keeps registration. No bulk mutation or permanent module deletion. |
| Git Flow | Start feature, release or hotfix branches. Integrate on the target with a merge commit. Defaults are develop for features/releases and main for hotfixes. | For releases and hotfixes integrate separately into main and develop. Tag and retire the branch separately in Refs. No git-flow executable required. |
| Co-author | Amend HEAD with a Co-authored-by trailer. | Requires an empty staged diff. |
| Ignore rule | Add or remove a single exact rule in the root .gitignore. | Does not untrack files or edit global excludes. |
| Export patch | Choose working changes as above and a new absolute .patch destination on the repository machine. | One modified text file per export. Existing destinations are refused. |
| Create PR | Push a named branch, then enter the base, title and description. Confirmation publishes through authenticated gh or glab. | Same-project github.com or gitlab.com origin. Requires matching published HEAD. No fork or self-hosted flow. |
| External diff | Enter a supported graphical tool identifier shown on the form. | Runs Git difftool on the repository machine using its configuration. Requires a trusted tool installation and graphical session there. |
| Shortcuts | Save a single letter below an operation. Use it on the Operations menu to open the form. Clear with a blank binding. | Stored in the Git mod. Shortcuts never confirm an action. No import of LazyGit configuration or arbitrary command execution. |

## Reviews, CI and writers

In Refs right-click a branch and choose Review branch, then select a base. The Diff view tracks viewed files, checkpoints, follow-up changes and review notes. The Git palette also supports reviewing the current branch against its tracking branch. Review notes, menus and confirmations use temporary dialogs. CI indicators depend on the upstream forge support and authenticated gh or glab CLI on the repository machine. Failed jobs open inside Git when logs are available. Web links still open externally.

The sparkle displays the writer that will receive the change. Codex is preferred when installed and no explicit choice is saved. Its adapter uses the OpenAI provider directly and also detects the local pnpm installation. The upstream Claude and Copilot adapters remain selectable. Invoking a writer can send diffs, untracked file content and previous commit messages to the selected provider, including for a remote workspace. Review that choice before generating. No message is committed automatically.

## Context and installation

The native source is the focused terminal, identified by machine, space, tab, pane, terminal and folder. Ambiguous or unavailable sources are rejected. Power Tools can select a nested repository.

The sheet-tabs-orchestration button selects git-dock in the personal layout. The git-modes stack contains git-panel, git-diff and file-editor. The toolbar only changes stack selection. See the [installer](../../RECIPE.md).

## Attribution and verification

Adapted from [Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools/tree/044d10d6dd30eca6675072d926757368a66eaf01), copyright 2026 Stefano Ginella. Each adapted package includes the original Apache 2.0 LICENSE and NOTICE. Local changes cover dock navigation, context checks, writer discovery and provider selection, and inline CI logs.

To reproduce the dock tests, copy the above upstream revision to a disposable directory, apply dock-tests.patch there with patch -p1, and copy the installed git-panel and git-diff JavaScript files into the corresponding packages/<name>/mods/<name>/ directories. Run node --test on both packages' *.test.mjs files with a temporary HOME. The patch supplies the focused terminal and machine mocks, scopes restored history and checks stack navigation instead of pane focus.

Run `npm test` for scratch Git, installer and layout coverage. For desktop checks isolate HOME, HERDR_APP_HOME, HC_SCOPE, HC_SOCKET, XDG_RUNTIME_DIR, XDG_CONFIG_HOME, XDG_DATA_HOME and XDG_STATE_HOME. Unset HC_TERMINAL_SOCKET and HC_TERMINAL_ID. Verify an empty core and a fresh view before creating a scratch space. HC_SCOPE alone may still resolve the default core.
