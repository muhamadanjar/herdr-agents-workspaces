# Issues Alert Ordering and Read Actions

**Status:** Approved.

## Intent

Keep the most recent issue alerts at the top of each existing provider section and let a person clear one alert without leaving the panel.

## Goals

- Sort alerts newest-first within GitHub Notifications and GitLab Todos, using the current provider timestamps (`updated_at` for GitHub, `created_at` for GitLab); keep provider sections separate.
- Add a per-alert **Mark as read** item to the existing right-click context menu.
- Map the action to GitHub notification-thread read state and GitLab Todo completion (`mark_as_done`). Remove the row only after the provider confirms success; on failure, keep it and show an error.
- Keep writes host-pinned and authenticated through the existing provider client. Preserve current URL validation and independent provider errors.

## Non-goals and constraints

- No bulk mark-read action, unread restoration, polling, or provider merge.
- GitLab has no read state for Todos; “Mark as read” means mark that Todo done.
- Keep Issues and Members behavior unchanged.

## Approaches

1. **Context-menu action (selected):** add one command to the existing per-row context menu. Keeps rows compact and reuses existing menu behavior.
2. **Inline row button:** more discoverable, but adds controls to every row and increases panel density.
3. **Bulk provider action:** fewer clicks for many alerts, but broadens scope and increases accidental state-change risk; not requested.

## UI and behavior

```text
GitHub notifications                 GitLab Todos
Newest first                         Newest first
[alert]                              [alert]
  right-click → Mark as read         right-click → Mark as read
```

After a successful action, remove only that alert from the current list. If the write fails, retain the alert and show the sanitized provider error. Existing refresh remains the source of truth.
