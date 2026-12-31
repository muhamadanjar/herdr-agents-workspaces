# GitLab Todos Dashboard Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax.

**Goal:** Make GitLab Alerts show the full pending/done Todo set with a precise Mentions filter, matching the Dashboard Todo data.

**Architecture:** Keep per-host API access in `forge.js` and GitLab Todo parsing in `data.js`. Fetch one selected status per host, retain pagination by source, and apply the action filter in the panel. Keep GitHub's existing unread Issue notifications unchanged.

**Tech Stack:** Existing Herdr GPUI JavaScript mods, authenticated `glab` REST API, Node built-in tests.

**Spec:** `docs/superpowers/specs/2026-12-30-issue-gitlab-todo-parity-design.md`

## Global Constraints

- For each verified GitLab host, include pending and done Todos without restricting `type`; preserve host and Todo identity.
- Add status selection (**Pending** / **Done**) and action filter (**All** / **Mentions**). **Mentions** means only GitLab `action_name=mentioned`; default to Pending + All.
- Display every returned Todo type with its type and status. Use `target.title`, then `body`, then a target-type fallback; the number is optional. Open only its provider-validated GitLab destination.
- Offer Mark as read (`mark_as_done`) only for pending Todos; Done Todos remain read-only.
- Apply Todo status and mention filters to GitLab only; keep GitHub notification behavior unchanged.
- Keep each GitLab destination on the exact verified HTTPS web host; reject malformed, credentialed, query-bearing, or unsafe URLs by skipping only that Todo and retaining valid rows from the page.

## Review Focus

- A Todo with a valid GitLab URL but no `target.iid` still renders and opens the right destination; test a MergeRequest/Commit-shaped target in Task 1.
- One invalid URL must not cause a valid Todo on the same page to disappear or navigate off-host; pin same-host and off-host URL behavior in Task 1.
- Switching Pending/Done must not mix rows or pagination state; pin status separation in Task 2.
- **Mentions** matches only `action_name === "mentioned"`, excluding `directly_addressed`; pin in Task 2.
- Done Todos must not issue `mark_as_done`; pending Todos still do; pin in Task 2.

---

### Task 1: Fetch and normalize all GitLab Todo types and states

**Files:**
- Modify: `mods/issues/data.js`
- Test: `tests/issues.test.mjs`

**Interfaces:**
- Extend `fetchAlerts(target, page = 1, state = "pending")` to accept only `pending` or `done` for GitLab and return normalized alert rows with `state`, `targetType`, optional numeric `number`, fallback `title`, `url`, `activity`, `host`, and `id`.
- Extend `fetchAlertProviders(sources, pages, state = "pending")` to pass the selected state through, preserving provider-level errors and independent pagination.
- Keep GitHub fetch and normalization behavior unchanged.

- [x] **Step 1: Add failing GitLab data tests**

Assert pending and done requests use `state=<selected>` with no `type` parameter; accept Issue, MergeRequest and a target without `iid`; preserve state/type/title/host/Todo ID; skip an unsafe Todo without discarding a valid Todo on the same page; reject off-host, credentialed, query-bearing and malformed URLs without leaking the destination.

- [x] **Step 2: Run the GitLab data tests**

Run: `node --test --test-name-pattern='GitLab.*Todos|GitLab Todo states|normalizes GitLab Todos|rejects unsafe alert URLs' tests/issues.test.mjs`
Expected: FAIL because the current query filters to Issue and the normalizer rejects other target types/states.

- [x] **Step 3: Implement state-aware GitLab Todo parsing**

Remove `type=Issue`; validate `state` as `pending` or `done`; normalize every returned target type and preserve its state. Validate same-host HTTPS destinations per row and optional issue-like number rather than requiring every Todo to have an IID. Use a title/body/type fallback. Keep GitHub behavior unchanged.

- [x] **Step 4: Run the GitLab data tests**

Run: `node --test --test-name-pattern='GitLab.*Todos|GitLab Todo states|normalizes GitLab Todos|rejects unsafe alert URLs' tests/issues.test.mjs`
Expected: PASS for Issue, MergeRequest and non-IID Todo rows in both states; unsafe Todo rows are skipped without hiding valid siblings.

### Task 2: Add GitLab status and mention filters

**Files:**
- Modify: `mods/issues/main.js`
- Modify: `mods/issues/menu.js`
- Test: `tests/issues.test.mjs`

**Interfaces:**
- Consume the normalized `state` and `targetType` fields from Task 1.
- Keep panel filter state as `alertState` (`pending` or `done`) and `alertFilter` (`all` or `mentions`); initialize to `pending` and `all`.
- Preserve one active-state page per provider source; changing status resets active alert rows and page state, while changing All/Mentions only filters the loaded GitLab rows.

- [x] **Step 1: Add failing panel and menu tests**

Assert Pending is the initial selection, switching to Done shows done GitLab Todos (including the assigned MergeRequest) without pending rows, switching back restores Pending data, Mentions shows only `mentioned`, GitHub rows remain unchanged, all Todo types render with clear labels/links, and Done context menus omit Mark as read while Pending menus retain it.

- [x] **Step 2: Run the panel and menu tests**

Run: `node --test --test-name-pattern='GitLab Todo filters|GitLab Done Todos|GitLab Mentions' tests/issues.test.mjs`
Expected: FAIL because no status/action selectors or generic Todo rendering exist.

- [x] **Step 3: Implement GitLab-only filters and type-aware rows**

Add Pending/Done status controls and All/Mentions controls to the GitLab section. Reload only when status changes; apply Mentions with exact `activity === "mentioned"`. Render target type and optional number, open the validated `url`, and expose the existing mark action only for pending items. Keep GitHub section, ordering and errors unchanged.

- [x] **Step 4: Run the panel and menu tests**

Run: `node --test --test-name-pattern='GitLab Todo filters|GitLab Done Todos|GitLab Mentions' tests/issues.test.mjs`
Expected: PASS for status separation, exact mention filtering, generic item links and pending-only action.

### Task 3: Update product documentation

**Files:**
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-12-30-issue-alerts-design.md`

- [x] Replace Issue-only/pending-only GitLab Alerts wording with Pending/Done, all Todo types and GitLab-only All/Mentions filters. Document that Mark as read applies only to pending Todos.

### Task 4: Verify the complete change

**Files:** All files changed above.

- [x] Run `node --test --test-name-pattern='GitLab|Alerts order newest first|Mark as read' tests/issues.test.mjs`; expected all selected tests pass.
- [x] Run `npm test`; expected all tests pass.
- [x] Run `herdr-app check /home/anjar/.config/herdr-app/mods/issues`; expected `check passed`.
- [x] Run `herdr-app status`; expected no app errors. Capture the current window without changing user focus; report if Alerts is not the active surface for visual confirmation.
