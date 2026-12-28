# herdr-agents-workers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create a standalone Herdr Subagent mod in a Git repo and place its tab between Files and Changes.

**Architecture:** Implement a small native GPUI view against public Herdr agent/terminal APIs. Keep source in `~/Development/herdr-agents-workers`, symlink only the mod folder into Herdr, and update the existing custom layout/tab-bar mod without editing shipped mods or shared panel settings.

**Tech Stack:** JavaScript ES modules, gpui-kit, Herdr API, Node built-in test runner, Git.

**Spec:** `docs/superpowers/specs/2026-12-28-herdr-agents-workers-design.md`

## Global Constraints

- Mod source and Git history live in `~/Development/herdr-agents-workers`.
- Installed mod path: `~/.config/herdr-app/mods/agents-workers` → `~/Development/herdr-agents-workers/mods/agents-workers`.
- Panel order is Files → Subagent → Changes.
- Preserve the first-tab close-button rule, Files/Changes behavior, current layout selection, and per-space panel selection.
- Do not edit the shipped `agents` mod or `shared.json`; do not copy the Skillshare panel's unrelated functionality.
- Herdr mods use JavaScript + gpui-kit, not DOM/CSS/Node APIs. Herdr does not provide agent prompt/task text.
- Do not create a Git remote or commit unless requested.

## Review Focus

- **No live agents:** show a clear empty state instead of a blank list. Test `returns no groups for empty input` and inspect the rendered empty state.
- **Nested child data:** preserve live parent-child order and omit non-live terminals. Test direct and grandchild nesting plus a non-live child.
- **Child status absent from `agents()`:** match the existing Agents view semantics (`error` → `blocked`, `done` → `idle`). Test both mappings and ensure a listed agent keeps its reported status.
- **Repeated space names:** keep groups separate by space id. Test two spaces with the same display name.
- **Narrow tab strip:** keep Subagent usable without overlapping controls. Verify normal and compact widths in Herdr.

---

### Task 1: Create the repository and testable worker model

**Files:**
- Create: `~/Development/herdr-agents-workers/.gitignore`
- Create: `~/Development/herdr-agents-workers/package.json`
- Create: `~/Development/herdr-agents-workers/README.md`
- Create: `~/Development/herdr-agents-workers/RECIPE.md`
- Create: `~/Development/herdr-agents-workers/mods/agents-workers/mod.json`
- Create: `~/Development/herdr-agents-workers/mods/agents-workers/model.js`
- Create: `~/Development/herdr-agents-workers/tests/model.test.mjs`

**Interfaces:**
- Consumes: `AgentInfo[]` from `agents()` and terminal records from `terminals()`; terminal relationships use the existing Agents mod's `parent`, `address`, `state`, and `status` fields.
- Produces: `buildGroups(agents, terminals)` returning ordered `{ space, spaceName, agents }` groups. Each agent entry is `{ agent, children }`; each child is `{ terminal, status, children }`. Group by `agent.space`, retain `agent.space_name` for display, preserve input order, and omit root entries already nested under another agent.

- [ ] Create the minimal project metadata and mod manifest (`package.json` with `"type": "module"` and a `node --test` script; no third-party dependencies), plus `.gitignore`, README, and RECIPE.
- [ ] Add tests named `returns no groups for empty input`, `builds live nested children and omits non-live terminals`, `normalizes unlisted child status`, and `keeps same-named spaces separate`. Assert an empty array, exact child/grandchild address order without duplicate root rows, mapped child statuses, and distinct `space` ids respectively.
- [ ] Run `node --test tests/model.test.mjs`; confirm the tests fail before implementing the model.
- [ ] Implement the minimal pure `buildGroups(agents, terminals)` helper in `mods/agents-workers/model.js` and make the model tests pass.
- [ ] Run `git init` in `~/Development/herdr-agents-workers`; leave the repo without a remote or commit.

### Task 2: Implement the native Subagent panel

**Files:**
- Create: `~/Development/herdr-agents-workers/mods/agents-workers/main.js`
- Modify: `~/Development/herdr-agents-workers/README.md`
- Modify: `~/Development/herdr-agents-workers/RECIPE.md`

**Interfaces:**
- Consumes: `buildGroups(agents(), terminals())` from Task 1 and Herdr `theme`, `run`, and view timer APIs.
- Produces: a default mod view with root agents grouped by space and live subagents nested under each parent; clicking an agent focuses its pane, clicking a listed child focuses it, and clicking an unlisted child peeks its terminal.

- [ ] Render a clear empty state when there are no root agents.
- [ ] Render each space group and its root agents, including parents without children; render nested live child names, available status, and available title/tab context using Herdr theme tokens.
- [ ] Preserve existing Herdr focus/peek behavior for agent/subagent rows and refresh on Herdr's view timer without `setTimeout` or Node APIs.
- [ ] Run `herdr-app check ~/Development/herdr-agents-workers/mods/agents-workers` and fix any reported mod-loading errors.
- [ ] Document the package purpose, local symlink install, layout integration, and check/test commands in README/RECIPE.

### Task 3: Install and integrate Subagent beside Files

**Files:**
- Create symlink: `~/.config/herdr-app/mods/agents-workers` → `~/Development/herdr-agents-workers/mods/agents-workers`
- Modify: `~/.config/herdr-app/layouts/herdr-skillshare.json` (`panel-body` children)
- Modify: `~/.config/herdr-app/mods/sheet-tabs-orchestration/main.js` (enabled panel ids, width budget, panel buttons)

**Interfaces:**
- Consumes: `agents-workers` mod from Task 2 and existing `panel-body` stack selection API.
- Produces: child id `subagent` rendered by mod `agents-workers`; tab button id `panel-subagent`, ordered Files → Subagent → Changes.

- [ ] Add the `subagent` block after `files` and before `changes`; preserve the stack's current active child and hidden state.
- [ ] Add `subagent` to the tab mod's effective enabled-panel set without writing `shared.json`; include its width in label/icon thresholds and render the button between Files and Changes.
- [ ] Preserve the current first-tab close rule and the existing per-space panel selection/restore behavior.
- [ ] Create the symlink only if the installed path does not already exist; refuse to replace an existing file or directory.
- [ ] Validate the layout with `jq empty` and run `herdr-app check` against the installed symlink path.

### Task 4: Smoke-test the integrated panel

**Files:**
- No additional source files; remove any temporary smoke artifacts after use.

**Interfaces:**
- Consumes: installed mod and modified active layout from Task 3.
- Produces: observed runtime proof for Subagent/Files/Changes switching and visible empty or live worker state.

- [ ] Run `node --test` from the project root.
- [ ] Capture the actual Herdr window with `herdr-app shot`; verify the Subagent tab appears between Files and Changes and does not overlap controls.
- [ ] Exercise Subagent, Files, and Changes in Herdr and verify the matching stack child is shown; switch spaces and verify panel selection restores.
- [ ] If live subagents are available, verify status and parent-child display plus focus/peek; otherwise report that nested live-agent interaction could not be exercised.
- [ ] Confirm the first tab still has no close affordance and the current `herdr-skillshare` layout remains selected.
