# File Editor Link Context Menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Right-clicking an HTTP(S) link in File Editor offers an action to open that exact link in the browser.

**Architecture:** Reuse `edit.urlAt` after the native Editor hit-test, then show one popup action carrying the resolved URL. The popup invokes the existing `openWeb` helper so its current URL handling remains authoritative.

**Tech Stack:** Herdr GPUI JavaScript mod, Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-12-30-file-editor-link-context-menu-design.md`

## Global Constraints

- Resolve only HTTP(S) links already recognized by `edit.urlAt`.
- Show no link-specific menu for non-link text or after a drag.
- Keep the resolved URL in the popup payload; do not re-read a caret that may move while the popup is open.
- Keep existing tab menus, single-click link behavior, and `Editor: Open link at cursor` unchanged.

## Review Focus

- A right-click on one of two nearby links opens the link under the pointer, not the previous caret’s URL; test the captured URL.
- A drag or stale/closed editor cannot open a link menu; test pointer-distance and live-document guards.
- A non-link, unsupported scheme, or malformed candidate produces no link menu; test parser rejection.
- Selecting the popup action opens the captured URL through the existing `openWeb` path.

---

### Task 1: Add interaction regression tests

**Files:**
- Test: `tests/editor-draft.test.mjs`

**Interfaces:**
- Test the `FileEditor` prototype through a focused VM/native-element stub like the existing tests in this file.
- The implementation contract is `contextLink(d, event, cx)` using `this.linkContextPress = { doc, x, y }`; it resolves the hit-tested selection and calls `openLinkMenu(d, url)` only for a live URL target.
- `openLinkMenu(d, url)` creates a `tabMenu` popup whose single row is `Open link in browser` and whose payload preserves `url`.

- [ ] **Step 1: Write failing tests**

Assert a right-click release at the link opens one menu row with the exact URL under the pointer; movement over 5 px and a non-link open no menu; selecting the popup action calls `openWeb` with the captured URL even if the text selection changes afterward.

- [ ] **Step 2: Run the focused tests**

Run: `node --test --test-name-pattern='file editor link context menu|right-click link' tests/editor-draft.test.mjs`
Expected: FAIL because the text surface has no pointer context-menu flow.

### Task 2: Implement the pointer link menu

**Files:**
- Modify: `mods/file-editor/main.js`

**Interfaces:**
- `contextLink(d, event, cx)` consumes `this.linkContextPress`, the released pointer event, `step(cx)`, and `edit.urlAt`; it opens a popup only for the same live document and a movement distance at most 5 px.
- `openLinkMenu(d, url)` passes `{ editor, tab, url, items: [["open-link", "Open link in browser", true]] }` to the existing `tabMenu` popup.
- `renderTabMenu()` opens the captured `this.menu.url` for the `open-link` row; regular tab actions retain their existing dispatch.

- [ ] **Step 1: Add right-button press and release handlers to the text editor surface**

Record pointer coordinates on right-button down. On right-button up, call `contextLink`; do not stop propagation before the Editor's native hit-test.

- [ ] **Step 2: Resolve and display the context action**

After `step(cx)`, reject stale documents and pointer movement above 5 px; resolve `edit.urlAt(d.text, d.state.selected_range())`. If it returns a URL, open a one-row `tabMenu` popup with that exact URL.

- [ ] **Step 3: Open the captured URL from the popup action**

In `renderTabMenu`, handle `open-link` with `this.menu.url` via `openWeb` and close the overlay; leave regular tab action dispatch unchanged.

- [ ] **Step 4: Run the focused tests**

Run: `node --test --test-name-pattern='file editor link context menu|right-click link' tests/editor-draft.test.mjs`
Expected: PASS for exact pointer URL, non-link/drag no-op, and captured URL action.

### Task 3: Document and verify

**Files:**
- Modify: `README.md`

- [ ] Add a concise File Editor bullet documenting right-click **Open link in browser** for HTTP(S) links.
- [ ] Run `node --test tests/editor-draft.test.mjs`; expected all file-editor tests pass.
- [ ] Run `npm test`; expected all repository tests pass.
- [ ] Run `herdr-app check /home/anjar/.config/herdr-app/mods/file-editor`; expected `check passed`.
- [ ] Run `herdr-app status`; report errors and whether File Editor is the active surface. Capture the current window without changing focus.
