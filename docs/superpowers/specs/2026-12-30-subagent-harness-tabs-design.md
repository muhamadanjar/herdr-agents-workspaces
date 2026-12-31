# Subagent Harness Tabs Design

**Status:** Approved.

## Intent

Let users inspect live subagents in the Subagent pane by harness, while keeping the existing Orchestration view available.

## Goals

- Keep Orchestration and add inline **All**, **OMP**, **Codex**, and **OpenCode** tabs inside the pane.
- All shows live subagents; the harness tabs filter those rows. Keep all three named harness tabs visible even when empty.
- Show each row's reported title/context, status, and detected harness; preserve existing focus/peek behavior.

## Non-goals / constraints

- Do not show assigned prompt/task text; current panel data does not expose it.
- Do not change the main panel buttons, orchestration grouping, or unrelated workspace panels.
- Use existing Herdr agent/terminal metadata and native GPUI components; do not add dependencies.

## Approaches

1. **Inline pane tabs (selected).** Switch views within the Subagent panel, matching the requested placement and preserving outer panel behavior.
2. **Separate panel buttons.** Reuses the global toolbar but puts views outside Subagent, contrary to the requested placement.

## Implementation and verification

- Add the smallest stateful inline tab selector in `mods/agents-workers/main.js`; derive filtered subagent rows from the existing `buildGroups` data and available Herdr metadata.
- Extend `tests/model.test.mjs` only if the implementation adds nontrivial harness classification/filtering logic.
- Run the focused model test and `npm test`; verify the actual Herdr panel if the runtime is available.
