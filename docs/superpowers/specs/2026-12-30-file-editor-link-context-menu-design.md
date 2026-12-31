# File Editor Link Context Menu

**Status:** Approved.

## Intent

Let a user right-click an HTTP(S) link in the File Editor and open that link in the browser without moving to the existing keyboard command.

## Goals

- Determine the URL at the pointer using the editor’s native hit-test, then reuse `edit.urlAt` and the existing `openWeb` path.
- Show a focused **Open link in browser** context action only when the pointer resolves to a URL.
- Preserve existing tab menus, normal editor behavior, and the existing `Editor: Open link at cursor` command.
- Keep URLs limited to the HTTP(S) forms already accepted by `edit.urlAt`.

## Non-goals

- No link-preview feature, URL rewriting, new schemes, or change to single-click behavior.
- No context action for non-link text.

## Approaches

1. **Pointer hit-test (selected):** after right-click release, wait for the native Editor hit-test, then resolve the URL at its caret and show one menu item. This matches the existing `sourceLink` click flow and opens the link under the pointer.
2. **Current caret/selection:** read the current selection when the menu opens. Smaller, but can open a different URL from the one right-clicked.

## Behavior

On a text editor right-click, preserve pointer coordinates and wait for the native editor dispatch. If the editor remains active, the click was not a drag, and `edit.urlAt(d.text, d.state.selected_range())` returns a URL, show **Open link in browser**. Selecting it calls the existing `openWeb` helper. Otherwise, show no link-specific menu. The menu action keeps the resolved URL so it cannot drift to another caret position while the menu is open.

## Scope and verification

Change `mods/file-editor/main.js` and add a focused regression test in the existing file-editor test area. Verify pointer-to-URL resolution, no menu for non-links, the exact menu action, and opening through `openWeb`; run the focused test and `herdr-app check` for the module.
