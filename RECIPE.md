# Install and maintain personal layouts

Use a Herdr desktop installation with the terminal block API described in `~/.config/herdr-app/herdr.d.ts`. Read its `AGENTS.md` first. Start Herdr once to install shipped dependencies including sheet-side, sheet-pane, files, changes and workspace-chrome. Keep those installed.

Use Git and the Herdr core CLI (`hc`) on PATH, plus Python 3.9+ on each repository machine for Git Operations. Agent Usage requires Node.js 18+ on machines whose usage is collected. Node and npm run the tests without installing packages. Editor preview helpers use Python 3 and some spreadsheets need python-calamine. Forge integrations and AI writers are optional. The Codex writer uses the OpenAI provider directly. See the [dock guide](mods/git-dock/README.md) for permissions and third-party attribution. Retain LICENSE and NOTICE in the adapted mods.

## Install and update

On Linux with Python 3.9+, glibc and a filesystem supporting renameat2 exchange, run from this checkout after starting Herdr once. Save editor work. Close the desktop for updates and avoid concurrent manual edits. The installer does not stop Herdr or touch core sessions.

```bash
export HERDR_APP_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
python3 install.py
npm test
for mod in agents-workers agent-usage sheet-tabs-orchestration git-panel git-diff file-editor git-dock personal-files; do
  herdr-app check "$HERDR_APP_HOME/mods/$mod" || break
done
```

The installer discovers every direct `layouts/*.json` file and links the seven mod directories. Each project layout gets a regular runtime file at `$HERDR_APP_HOME/layouts/<name>.json` and a byte-for-byte baseline at `$HERDR_APP_HOME/.personal-install/<name>.json`. The existing herdr-personal baseline stays in place. Edit project files and rerun the command to update. Removing a project layout leaves its runtime copy and baseline alone. Keep the checkout in place for linked mods.

Choose unused names. The installer reserves main, terminals, win98 and herdr-skillshare. It rejects terminal bindings anywhere in source JSON, unmanaged runtime files (even identical copies), layout symlinks, unowned saved layout preferences and conflicting mod destinations. All layouts and mods are checked before publishing any changes. A runtime edit or legacy terminal binding in one layout blocks the entire batch.

Concurrent installers serialize. Updates use atomic exchange per file, keep displaced files under `.personal-install/<batch>/` and attempt rollback on late conflicts. A crash or an external writer during publication can interrupt rollback. Inspect the printed backup path before retrying. Linked mod edits may hot reload independently of installation.

If synchronization stops, compare the snapshot, runtime and project JSON with diff. An active terminal, pruning or even reformatting can cause a conflict. Never copy terminal addresses into source. Reconcile wanted edits in the checkout. With Herdr closed, move the conflicting runtime file or mod into a fresh private backup directory outside layouts and mods before retrying. To roll back, move installed entries aside and restore the matching backed-up originals. Keep backups until verified.

## Independent layouts

Use a separate regular runtime file for each custom layout. For a variant, duplicate project JSON under a new name, edit the direct children of panel-body and keep its active ID valid. Run `python3 install.py` once for all variants, then switch layouts in Herdr. Keep git-toolbar and the three git-modes children together if including Git. The tab row stores space choices in mod localStorage under `panels:<layout name>`. Null means closed. Legacy panels remain available to seed unseen spaces. Files and Changes also respect workspace preferences.

The **Usage** panel beside Files uses [Agent Usage](https://github.com/stefanoginella/herdr-powertools/tree/044d10d6dd30eca6675072d926757368a66eaf01/packages/agent-usage). It reads local agent session histories and can collect from connected machines. Quota checks that contact providers require separate permission in Usage settings; they are off by default. History is stored under `~/.local/state/herdr-usage/`.

Leave shipped files, Skillshare, settings, data/, layouts/.state/, view.json, window files, credentials and core sessions in their original homes.

## Personal shortcuts and limits

Start Herdr once before installing so keys.json exists. With herdr-personal present the installer adds only the layout:herdr-personal section to keys.json. It derives overrides from existing global tab and pane close, pane swap, picker and palette bindings and supported named move commands. It keeps the original bytes in the printed backup directory. An existing conflicting personal section needs manual reconciliation. Herdr treats an edited keys file as customized and may no longer add new default shortcuts during upgrades. Review bindings when upgrading. If the keys file was absent, rerun installation after first start.

On this Linux setup Ctrl+Shift+W closes an ordinary tab and Ctrl+Shift+X closes a non-root pane. Ctrl+Shift+K opens the guarded picker (Ctrl+D) and Ctrl+Shift+P opens the guarded palette. The personal controls adapt Herdr’s sheet-pane, menu, picker, sheet-side search and frame palette. Recheck them when updating Herdr. The tab strip records pane IDs by tab ID under herdr-personal.rootPanes in mod shared state. Native split grips can move panes within a tab, so visual position may change while the same pane stays protected. A missing saved pane falls back to the first terminal pane.

There is no core guarantee. Direct herdr-app do tab.move and tab.close succeeded on a disposable first tab. Direct pane.close, terminal.park, terminal replacement, native application commands, higher-priority terminal or mod bindings, newly configured shortcuts and other clients or layouts can bypass the controls. A whole-space close still closes the space. Shell exit, Ctrl+D sent to the shell, hc kill and external process termination are outside the UI guards. Core keep is recovery behavior, not a close veto. No global hooks, keep flags or replacement sessions are installed.

To retest destructive actions use an empty disposable home, dedicated HERDR_APP_HOME, HC_SCOPE, XDG runtime/config/state/data directories and separate display. Unset inherited HC_TERMINAL_SOCKET and HC_TERMINAL_ID. Verify the isolated core and empty terminal list before launching anything. Inside its first shell run hc run --bg bash, then do the same inside the child. Compare hc ls --json parent addresses with the tree. Add an unrelated tab and another space. Test root and ordinary closes via buttons, menus, picker, palette and shortcuts, drag both directions across the root, then reorder ordinary tabs. Never run destructive checks on a working session.

## Verify

Use a disposable repository with an untracked sample. Open Git, select the sample and verify Diff. Switch to a variant without Git and select Subagent. Alternate layouts in the same space and check the selections return. In the full layout open Git → Operations → Changes. Preview a modified text file, change it externally, and confirm that staging is refused. Preview again and confirm. Check the index and `herdr-app status`. The runtime layout should still match the project JSON.
