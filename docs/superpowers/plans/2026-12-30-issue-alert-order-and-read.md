# Issues Alert Ordering and Read Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the newest alerts first in each provider section and add a safe per-alert Mark as read action.

**Architecture:** Keep provider writes in `data.js` using the existing host-pinned `target.apiRoot`. Route the menu selection through the panel's existing shared request mechanism; the panel resolves the source, performs the write, and removes that row only after success.

**Tech Stack:** Existing Herdr GPUI JavaScript mods, authenticated `gh`/`glab` APIs, Node built-in tests.

**Spec:** `docs/superpowers/specs/2026-12-30-issue-alert-order-and-read-design.md`

## Global Constraints

- Sort newest-first inside each existing provider section; keep provider sections separate.
- GitHub uses `PATCH notifications/threads/{thread_id}`; GitLab uses `POST todos/{todo_id}/mark_as_done`.
- On provider write failure, keep the row and show the sanitized error; never report success before the provider confirms it.
- Keep writes authenticated and pinned to the alert's original provider host. No bulk action, polling, or dependencies.

## Review Focus

- A successful provider write returns no response body; treat successful no-content writes as success and test both routes.
- A failed or rejected write must leave the alert visible and preserve provider error context; pin in the panel integration test.
- A stale menu request must not mutate an alert after the focused source changes; pin in the panel action test.
- Alerts with equal or missing timestamps must remain deterministic, with invalid timestamps after dated rows; pin in the ordering test.
- Marking one item must not remove another alert with the same provider ID on a different host; pin in the multi-host panel test.

---

### Task 1: Add provider-specific mark-as-read API operations

**Files:**
- Modify: `mods/issues/data.js`
- Modify: `mods/issues/forge.js`
- Test: `tests/issues.test.mjs`

**Interfaces:**
- Produces: `markAlertRead(target, id)`; GitHub calls `PUT notifications/threads/${encodeURIComponent(id)}`, GitLab calls `POST todos/${id}/mark_as_done`. Return after success; propagate existing sanitized API errors.

- [ ] **Step 1: Write failing provider API tests**

Assert GitHub thread IDs use the PUT route, GitLab Todo IDs use the POST route on the supplied host, and neither write includes a request body.

- [ ] **Step 2: Run only the new tests**

Run: `node --test --test-name-pattern='marks GitHub notifications read|marks GitLab Todos done' tests/issues.test.mjs`
Expected: FAIL because `markAlertRead` does not exist.

- [ ] **Step 3: Implement `markAlertRead(target, id)` and successful no-content handling**

Keep provider routing in `data.js`. Update the shared API response boundary in `forge.js` to accept an empty successful response for writes (GitHub's endpoint can return 204); preserve all existing error checks.

- [ ] **Step 4: Run the provider API tests**

Run: `node --test --test-name-pattern='marks GitHub notifications read|marks GitLab Todos done' tests/issues.test.mjs`
Expected: PASS with exact host, method, and endpoint assertions.

### Task 2: Sort rows and dispatch the context-menu action

**Files:**
- Modify: `mods/issues/main.js`
- Modify: `mods/issues/menu.js`
- Modify: `mods/issues/data.js` only if the action interface needs a small validation adjustment
- Modify: `tests/issues.test.mjs`
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-12-30-issue-alerts-design.md`

**Interfaces:**
- Consumes: `markAlertRead(target, id)` from Task 1.
- Produces: an alert-menu request carrying provider, host, alert ID, and focused source identity; panel action validates that identity before writing.

- [ ] **Step 1: Write panel and menu regression tests**

Assert newest-first order inside both sections, the menu exposes **Mark as read**, a successful action removes only its selected host's row, a failed action leaves it visible, and a stale request does not write.

- [ ] **Step 2: Run the new panel and menu tests**

Run: `node --test --test-name-pattern='Alerts order newest first|Mark as read' tests/issues.test.mjs`
Expected: FAIL because rows are not sorted and the action is absent.

- [ ] **Step 3: Implement the context-menu request and panel action**

Add the action to the existing alert context menu. Use the current source identity and host-specific API target; preserve the item on error and remove it only after the provider call resolves successfully. Sort dated alerts descending by their normalized timestamp within each provider section; place undated rows last with stable ties.

- [ ] **Step 4: Update product documentation**

Replace the old “never marks items read/done” wording in the Issues Alerts spec and README with the explicit per-alert behavior and GitLab's mark-Todo-done mapping.

- [ ] **Step 5: Run the panel and menu tests**

Run: `node --test --test-name-pattern='Alerts order newest first|Mark as read' tests/issues.test.mjs`
Expected: PASS, including success, failure, and stale-source behavior.

### Task 3: Verify the complete change

**Files:** All files changed above.

- [ ] Run `npm test`; expected all tests pass.
- [ ] Run `herdr-app check /home/anjar/.config/herdr-app/mods/issues`; expected `check passed`.
- [ ] Run `herdr-app status`; expected no app errors. Capture the current pane without changing user focus; report if the active Alerts surface was not available for visual confirmation.
