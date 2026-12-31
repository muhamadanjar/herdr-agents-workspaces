# GitLab Todos Dashboard Parity

**Status:** Approved.

## Intent

Make GitLab Alerts reflect the authenticated user’s Dashboard Todos, including the missing assigned Merge Request and completed items, while giving a direct way to view only mentions.

## Goals

- For each verified GitLab host, include pending and done Todos without restricting `type`; preserve host and Todo identity.
- Add status selection (**Pending** / **Done**) and action filter (**All** / **Mentions**). **Mentions** means only GitLab `action_name=mentioned`; default to Pending + All.
- Display every returned Todo type with its type and status, and open its provider-validated GitLab destination. If `target.title` is missing, use its body or a short target-type fallback; the number is optional.
- Offer Mark as read (GitLab Todo `mark_as_done`) only for pending Todos. Done Todos remain read-only.
- Apply Todo status and mention filters to GitLab only; keep GitHub notification behavior unchanged.

## Approaches

1. **Dashboard parity (selected):** fetch both Todo states and all Todo types, with Pending/Done and All/Mentions controls. This includes the observed assigned MR, which is currently done. Costs more normalization and safe-link coverage.
2. **Open work only:** fetch all pending types and add All/Mentions; lower complexity, but keeps the user’s observed completed MR hidden.
3. **Issue and Merge Request only:** support the visible types that currently have issue-style routes; simpler links, but not “overall” Dashboard parity.

## Constraints and behavior

- GitLab’s `GET /todos` returns pending Todos when no state is specified; the API supports explicit `state=pending|done` and optional `type`. The existing `type=Issue` filter is why Merge Requests and other Todo types are omitted.
- Pagination is independent per host and state; changing filters does not mutate provider state.
- Route validation must keep destinations on the exact verified GitLab web host and reject malformed, credentialed, query-bearing, or unsafe URLs.
- Skip an individual Todo with an unsafe destination without discarding other valid rows from that page.
- Mark-as-read stays a per-item write and is hidden for Done.
- GitHub remains unread Issue notifications only.

## Source

- GitLab To-Do List API: https://docs.gitlab.com/api/todos/
- GitLab To-Do List: https://docs.gitlab.com/user/todos/
