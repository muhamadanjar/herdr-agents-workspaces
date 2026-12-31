# Issues Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a read-only Alerts tab for all unread GitHub Issue notifications and pending GitLab Issue Todos, independent of the focused repository.

**Architecture:** Keep repository issue operations bound to the focused checkout. Add independently authenticated, host-pinned `gh`/`glab` account API clients, normalize/paginate each provider separately in `data.js`, and render both results and failures in separate sections of the Issues panel.

**Tech Stack:** Native Herdr GPUI; JavaScript ES modules; existing `gh`/`glab` CLI API wrapper; Node built-in tests.

**Spec:** `docs/superpowers/specs/2026-12-30-issue-alerts-design.md`

## Global Constraints

- Discover every authenticated GitLab host from `glab auth status`; load GitHub `github.com` and GitLab account feeds in parallel, regardless of focused repository host.
- GitHub: all unread Issue subjects. GitLab: all pending Issue Todos. Exclude pull/merge requests.
- Keep each provider's errors and pagination independent; never mark items read/done.
- Validate issue URLs before browser navigation; run both authenticated CLIs on the focused pane's machine.
- Keep current Issues and Members behavior unchanged.

## Review Focus

- GitHub read/other-reason/PullRequest and GitLab non-pending/non-mentioned/non-Issue records are excluded; provider tests assert each filter.
- Foreign-host, credential-bearing, malformed, or non-issue URLs never reach browser navigation; URL rejection tests cover both providers.
- Full pages advance once; empty/repeated pages cannot loop or duplicate rows; page and panel tests assert the requested next page and stop condition.
- Async results from an old focused source cannot replace the current Alerts list; a delayed-response panel test changes target before release.
- No API state changes on opening or refreshing; provider fixture asserts Alerts requests use GET.

---

### Task 1: Implement provider-backed Alerts tab

**Files:**
- Modify: `mods/issues/forge.js`
- Modify: `mods/issues/data.js`
- Modify: `mods/issues/main.js`
- Modify: `mods/issues/menu.js`
- Test: `tests/issues.test.mjs`
- Modify: `README.md`

**Interfaces:**
- `forge.connect()` produces `apiRoot(path, method = "GET", body)` alongside existing repository-scoped `api`/`graph` functions.
- `data.js` produces `fetchAlerts(target, page = 1) -> { alerts, more, pageKey }`; each normalized alert carries stable provider/id, issue number, title, repo, mention type, updated timestamp, optional author/body, and validated browser URL. `pageKey` lets the panel stop when a provider repeats a page.
- `main.js` consumes `fetchAlerts`; its Alerts section loads on entry, manual refresh resets to page 1, and Load more advances the current page without mutating provider state.
- `menu.js` consumes an alert-specific menu record and returns only **Open in browser** and **Copy link** actions.

- [ ] **Step 1: Write the failing provider route test**

In `tests/issues.test.mjs`, assert root API calls use `/notifications?...` or `/todos?...` at the selected host, without the focused repository prefix, and use GET.

- [ ] **Step 2: Run the focused test and confirm failure**

Run: `node --test tests/issues.test.mjs`
Expected: FAIL because `forge.connect()` has no `apiRoot`.

- [ ] **Step 3: Add root-level provider API routing**

Add `apiRoot(path, method = "GET", body)` to the frozen object returned by `forge.connect()`, delegating to existing `request()` so host pinning, authentication, timeout, source checks, and sanitized errors remain shared.

- [ ] **Step 4: Re-run focused provider route test**

Run: `node --test tests/issues.test.mjs`
Expected: PASS for both provider hosts; existing repository-scoped requests remain unchanged.

- [ ] **Step 5: Write failing alert normalization tests**

Add tests for all unread GitHub `Issue` notifications and all pending GitLab `Issue` Todos, excluding pull/merge requests and read/done rows; also cover unsafe alert URLs, requested page numbers, optional GitLab author/body, and GET-only calls.

- [ ] **Step 6: Run focused alert tests and confirm failure**

Run: `node --test tests/issues.test.mjs`
Expected: FAIL because `data.fetchAlerts()` is not implemented.

- [ ] **Step 7: Implement alert fetch and normalization**

Implement `fetchAlerts(target, page = 1)` in `data.js` using `apiRoot`; request GitHub unread notifications with `per_page=50&page=N`, or GitLab todos with `state=pending&type=Issue&per_page=50&page=N`. Keep all GitHub unread `Issue` subjects and pending GitLab `Issue` todos, excluding pull/merge requests. Validate issue URL/provider identity before returning browser URLs; return `{ alerts, more }` without state-changing calls.

- [ ] **Step 8: Re-run focused provider/data tests**

Run: `node --test tests/issues.test.mjs`
Expected: PASS for route, filtering, URL validation, and page behavior.

- [ ] **Step 9: Write failing panel and menu behavior tests**

Add `alert menu exposes Open in browser and Copy link only`, `late alert responses from old target do not replace current rows`, and `Load more stops when a page adds no new alert IDs`. Assert no edit/mark-read action is offered and delayed data from a stale provider source is discarded.

- [ ] **Step 10: Run focused panel tests and confirm failure**

Run: `node --test tests/issues.test.mjs`
Expected: FAIL because Alerts section/menu behavior is not implemented.

- [ ] **Step 11: Add Alerts UI and context menu**

In `main.js`, add Alerts to the Issues/Members controls. Load once when first entered for the current target; manual Refresh resets and reloads; Load more advances page. Guard async results with existing target/session identity. Render loading, empty, sanitized error, and list states with title/repository/provider mention/time and optional endpoint-supplied author/body. Row click opens the validated browser URL; right-click opens `menu.js`'s alert-only Open in browser / Copy link menu. Keep other sections unchanged.

- [ ] **Step 12: Run the complete suite and native mod check**

Run: `npm test`
Expected: PASS.
Run: `herdr-app check mods/issues`
Expected: PASS with no module load/render errors.

- [ ] **Step 13: Smoke the running Issues panel and update docs**

Open Alerts in the running Herdr window and verify the tab, states, refresh, pagination, row navigation, and context menu. If no signed-in provider or mention notifications are available, verify empty/error UI and report that live provider data could not be exercised. Update `README.md` with the account-wide focused-provider scope, read-only behavior, and GitHub notification permission limitation.
