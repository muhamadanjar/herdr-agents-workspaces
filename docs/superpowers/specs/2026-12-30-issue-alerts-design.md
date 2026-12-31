# Issues Alerts Design

**Status:** Approved.

## Intent

Make the **Alerts** tab beside **Issues** and **Members** show all unread GitHub Issue notifications and GitLab Todos from their independently authenticated accounts, regardless of the focused repository. GitLab Alerts include all Todo target types in the selected Pending or Done state.

## Goals

- Use the existing verified CLI connections: `gh` for `github.com` and `glab` for every host reported by `glab auth status`.
- GitHub: fetch unread notifications and retain all `Issue` subjects; exclude `PullRequest` subjects.
- GitLab: fetch all Todo types for either Pending or Done; default to Pending. **Mentions** filters GitLab `action_name=mentioned` only; default activity filter is All.
- Show clearly separated GitHub notifications and GitLab Todos sections. Show each Todo’s target type and state, title, repository/project, activity kind, and update time; show author/body only when provided.
- Load both providers on Alerts entry, refresh via the existing Refresh control, and page providers independently with one Load more action. Order each provider’s section newest first.
- Single-click opens the validated target in the browser. Right-click context menu offers Open in browser, Copy link and Mark as read for GitHub notifications and pending GitLab Todos only (GitHub thread read; GitLab Todo done).
- Reset alert cache/loading/page/error state when the focused repository source changes. Report each provider’s error without hiding results from the other provider. Keep existing Issues and Members behavior unchanged.

## Non-goals / constraints

- No background polling or automatic/bulk provider-state writes. Mark as read is manual and per-alert only.
- GitHub notifications remain limited to `github.com`; GitLab Todos include every authenticated account host discovered by `glab auth status`.
- GitHub's notifications endpoint may reject CLI credentials lacking the documented notifications/repo scope; show existing sanitized provider errors and do not change authentication.
- Validate notification URL/provider identity before browser navigation. Do not trust provider-returned URLs as arbitrary destinations.

## Approaches

1. **Extend the existing verified provider connection (selected).** Add a narrow root-level API method to the `forge.js` connection and implement normalization/pagination in `data.js`. This preserves host, authentication, timeout, source-change checks, and sanitized errors already used by Issues.
2. **Call `gh`/`glab` directly from the Alerts view.** Rejected: duplicates the provider safety and error-handling boundary in `forge.js`.
3. **Query only the focused repository's issue endpoints.** Rejected: cannot satisfy account-wide notifications across all repositories for the focused provider.

## UI sketch

```text
Issues | Members | Alerts                                [Refresh]

GitHub notifications
[subscribed]  Fix login redirect
team/project · updated 5 min ago

GitLab Todos                                 State [Pending | Done]  Activity [All | Mentions]
[Issue #17] Docs sidebar issue                Pending · mentioned · team/docs · @sam
[Merge Request #21] Update release branch     Done · assigned · team/project

Rows use metadata supplied by each provider's list endpoint; GitHub may omit author/body. Empty, loading, and sanitized error states are shown independently per provider. Only pending GitLab Todos expose Mark as read in the context menu.

## Sources

- GitHub REST Notifications API: https://docs.github.com/en/rest/activity/notifications — `GET /notifications`, `all=false` returns unread notifications, and subjects expose type/title/API URL; retain `Issue` and exclude `PullRequest`.
- GitLab To-Do List API: https://docs.gitlab.com/api/todos/ — `GET /todos` supports `state`; request all target types without a `type` filter.
