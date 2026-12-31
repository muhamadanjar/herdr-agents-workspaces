# Subagent Harness Tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add inline All, OMP, Codex, and OpenCode views inside the existing Subagent pane while preserving Orchestration.

**Architecture:** Keep the existing native GPUI panel. Extend its existing grouped rows with harness identity from Herdr-reported program names, and add a local view selector that renders the existing orchestration view or live-subagent filtered rows. Preserve current focus/peek row actions.

**Tech Stack:** JavaScript ES modules, Herdr GPUI (`gpui-kit`, `gpui-base`), Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-12-30-subagent-harness-tabs-design.md`

## Global Constraints

- No prompt/task transcript: current panel data does not expose it.
- No unrelated workspace panel or main toolbar changes.
- No dependencies; retain native GPUI and Herdr APIs.

## Review Focus

- Missing/unknown program names: All still includes those subagents; named harness tabs do not misclassify them.
- Case differences in provider names: normalized detection still maps OMP, Codex, and OpenCode consistently.
- Empty filters: every named tab remains usable and shows the existing panel-style empty state.
- Nested descendants: list only live subagents, not orchestration roots; preserve exact pane focus/terminal peek targets.

---

### Task 1: Add harness-filtered subagent views

**Files:**
- Modify: `mods/agents-workers/model.js`
- Modify: `mods/agents-workers/main.js`
- Test: `tests/model.test.mjs`

**Interfaces:**
- Consumes: `buildGroups(spaces, panes, terminals, agents, saved)` rows and reported `program.name` fields.
- Produces: harness-tagged rows for live descendants; inline views for Orchestration, All, OMP, Codex, and OpenCode.

- [x] **Step 1: Add a failing model test**

Test `buildGroups` with a root and live descendants whose harness names are OMP, Codex, OpenCode, mixed-case, and missing. Assert descendants carry normalized known harness ids for recognized names, unknown/missing remains unclassified, and roots are not classified as subagents.

- [x] **Step 2: Run the focused test and confirm failure**

Run: `node --test tests/model.test.mjs`
Expected: FAIL because grouped rows do not yet expose normalized harness identity.

- [x] **Step 3: Implement the smallest model change**

Derive harness identity from existing Herdr-reported agent/terminal `program.name` metadata; recognize OMP, Codex, and OpenCode case-insensitively. Add no prompt inference or provider registry.

- [x] **Step 4: Re-run the focused test**

Run: `node --test tests/model.test.mjs`
Expected: PASS, including existing orchestration model tests.

- [x] **Step 5: Add the inline view selector**

In `mods/agents-workers/main.js`, preserve the current Orchestration rendering as a view and add All/OMP/Codex/OpenCode selectors. Build All from live depth>0 rows; filter named views by normalized harness id. Keep all three named tabs visible, render a clear empty state, and retain current row title/status/harness display and focus/peek click action.

- [x] **Step 6: Run the complete test suite**

Run: `npm test`
Expected: PASS.

- [x] **Step 7: Smoke the changed pane**

`herdr-app check mods/agents-workers` passed. A running-window screenshot showed all five tabs and the preserved Orchestration view; `herdr-app status` reported no errors. Model tests exercise harness filters and unknown-harness inclusion. No live child agents were available, and the Herdr runtime workflow forbids pointer/key automation on the user's real display, so actual filtered-row and focus/peek interaction could not be exercised.

- [x] **Step 8: Update user-facing docs**

Update `README.md` to describe the inline list tabs and their metadata limitation; retain existing Orchestration behavior description.
