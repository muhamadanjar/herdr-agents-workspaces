# Git dock for herdr-personal

Focus a terminal in a working tree and click **Git** next to **Subagent**. Git, Diff, Editor and LazyGit share the same resizable area. Changing views does not split your tab.

* **Git** opens the Power Tools graph. Use Refs for branches, tags, remotes and stashes. Select the uncommitted row to stage files and compose a commit. Check the button text carefully. With nothing staged, committing can include all changes. Select two commits with Shift for a comparison.
* **Diff** opens automatically when you select a file. The palette command **Git: Inspect working changes** also opens it from Git. Use the header to switch views, toggle wrapping, stage individual hunks and inspect history. Narrow layouts use a file picker. Click Git to return.
* **Editor** opens a working file from the native views. The editor can keep multiple files open. Check the file and machine before saving. Save edits before restarting Herdr. Automatic editor session restoration is disabled in this shared slot.
* **LazyGit** → **Open LazyGit** runs the installed executable with your configuration. Click inside for keyboard input. Use ? for help, 2 for files, Space to stage or unstage, Enter to inspect a diff, and q to quit. Hiding the dock can leave the session running, including any automatic fetches. Quit before closing the source pane. List detached sessions with hc ls --label git.dock=1 --json. The dock never kills terminals.

## Reviews, CI and writers

In Refs right-click a branch and choose Review branch, then select a base. The Diff view tracks viewed files, checkpoints, follow-up changes and review notes. The Git palette also supports reviewing the current branch against its tracking branch. Review notes, menus and confirmations use temporary dialogs. CI indicators depend on the upstream forge support and authenticated gh or glab CLI on the repository machine. Failed jobs open inside Git when logs are available. Web links still open externally.

The sparkle displays the writer that will receive the change. Codex is preferred when installed and no explicit choice is saved. Its adapter uses the OpenAI provider directly and also detects the local pnpm installation. The upstream Claude and Copilot adapters remain selectable. Invoking a writer can send diffs, untracked file content and previous commit messages to the selected provider, including for a remote workspace. Review that choice before generating. No message is committed automatically.

## Context and installation

The native source is the focused terminal, identified by machine, space, tab, pane, terminal and folder. Ambiguous or unavailable sources are rejected. Power Tools can select a nested repository. LazyGit starts in the source terminal's directory, independent of that picker. If you switch repositories inside LazyGit, check its status before acting. Remote machines need Git and their own LazyGit installation for advanced mode.

The sheet-tabs-orchestration button selects git-dock in the personal layout's panel-body. The git-modes stack contains git-panel, git-diff, file-editor and git-advanced. The advanced view binds git-screen in the active regular runtime layout using snapshot-checked writes. Herdr may prune that block on exit. The header restores the placeholder when rendered. Keep the canonical file separate and use the [installer](../../RECIPE.md). No direct writes to saved layout state, shared.json, settings or keys are required. Native mods use Herdr's shared state and storage APIs for requests, reviews and preferences.

## Attribution and verification

Adapted from [Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools/tree/044d10d6dd30eca6675072d926757368a66eaf01), copyright 2026 Stefano Ginella. Each adapted package includes the original Apache 2.0 LICENSE and NOTICE. Local changes cover dock navigation, context checks, writer discovery and provider selection, and inline CI logs. [LazyGit](https://github.com/jesseduffield/lazygit) runs separately from the installed binary.

To reproduce the dock tests, copy the above upstream revision to a disposable directory, apply dock-tests.patch there with patch -p1, and copy the installed git-panel and git-diff JavaScript files into the corresponding packages/<name>/mods/<name>/ directories. Run node --test on both packages' *.test.mjs files with a temporary HOME. The patch supplies the focused terminal and machine mocks, scopes restored history and checks stack navigation instead of pane focus.

The adapted suite passed 245 tests with 11 optional real-CLI tests skipped. Live local checks covered graph, refs, diff, history, editor, tracking review with matching tips, writer selection and LazyGit. External CI, live AI generation and remote execution were not exercised.
