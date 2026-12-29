# Personal Herdr workspace

[herdr-personal](layouts/herdr-personal.json) defines a desktop layout with Files, Issues, Subagent, Git and Changes. Put additional personal layouts in `layouts/*.json`. Run `python3 install.py` to link the eight custom mods and synchronize each layout to its own regular runtime file. A conflict in any layout blocks the whole update. [Install, update or recover the links](RECIPE.md).

- The left Agents list is a quick action for `working`, `blocked`, and `idle` agents and reported orchestration descendants in those states. Select a row to focus its pane or preview an unkept subagent; `done` and unreported statuses are omitted.
- `agents-workers` shows one orchestration tree per space in Subagent. The first tab containing a terminal is the root tab. Its first terminal pane remains the orchestrator across focus and split rearrangements. Select the root or a kept child to focus its exact pane. Unkept children open in a terminal preview.
- Only live core terminals connected by exact parent addresses appear below a root. A missing link, dead intermediate or another space’s tab ends that branch. Names, titles and status come from Herdr. An unrelated agent, a shared directory or a model-internal task supplies no parent link.
- `sheet-tabs-orchestration` shows available panel buttons and remembers the choice for each layout and space.
- `personal-files` opens each selected file in a closeable editor tab in the main area, leaving the orchestration terminal intact. Re-selecting an open file focuses its tab. Use **Save** to write edits; files changed elsewhere require conflict resolution. Unsaved drafts are restored when the same file is reopened in the same space.
- **Vim** opens the selected text file in a separate Neovim pane; click **Vim** again to park it and once more to restore its buffer. Save native drafts before opening Neovim. The two editors have separate buffers: use `:w` in Neovim, and resolve any outside-change warning before saving either buffer. Neovim must be installed on the file's machine.
- Parking leaves Neovim running in herdr-core; it does not save the buffer. Save before closing its pane, stopping the core or restarting the machine. Parked sessions can outlive their Herdr tab and appear in `hc ls`.
- **Issues** follows the focused terminal. Its **Issues** and **Members** tabs show the project’s open/closed issue lists or the GitHub/GitLab repository members and roles. **List** stays in the panel; **Boards** opens the Open/Closed board in a large native dialog. Select a card to open its issue details above the board. Closing issue details returns to the board; closing the board returns to the issue list. GitHub comments are flat. GitLab discussions show who wrote each reply and let you reply inside a thread.
- Use **+ New**, **Edit**, **Close issue**, **Reopen issue** or **Comment** to manage issues. Writes use the repository machine’s authenticated CLI. See [Issues setup and limits](RECIPE.md#issues) before using it.
- [git-dock](mods/git-dock/README.md) hosts `git-panel`, `git-diff` and `file-editor`. Use **Git → Operations** for selective staging, integration, history editing and worktree management. Git and Python 3 run on the repository machine.

The separate `herdr-skillshare` layout and Skillshare mod stay in Herdr's config. Layouts share the same live spaces and terminals. Preferences, credentials, sessions, panel choices and window geometry stay local.

Run `npm test` for native Git, Issues, agent hierarchy and layout regression tests. The recipe also covers Herdr checks and desktop smoke tests.

## Protection boundary

The personal tab strip, pane headers, context menus, picker and command palette guard the root. The installer adds scoped shortcuts to Herdr’s keys file. See [installation and limits](RECIPE.md#personal-shortcuts-and-limits).

Herdr exposes no per-tab lock or command veto in the installed mod API. The protection applies to these UI paths only. A direct command, another client or layout, closing a space, shell exit or an external process can still remove or replace the root. The view follows the surviving model and never recreates a terminal.
