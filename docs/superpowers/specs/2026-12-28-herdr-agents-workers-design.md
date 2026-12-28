# herdr-agents-workers Design

**Status:** Approved.

## Intent

Create a standalone Herdr mod project named `herdr-agents-workers` in `~/Development/herdr-agents-workers`, with its own Git repository. Install its mod source into `~/.config/herdr-app/mods` via symlink and add a **Subagent** tab immediately after Files and before Changes in the current `herdr-skillshare` layout. This gives the user a separately maintained starting point for future Herdr mod work while exposing agent activity already visible to Herdr.

## Goals

- Display live agents across spaces, grouped by space, with subagents nested under their parent; include available status, agent/program identity, and terminal title or tab context.
- Preserve built-in focus/peek behavior for an agent row.
- Keep the panel order Files → Subagent → Changes and keep the first space tab's close affordance hidden.
- Keep the mod's source and Git history under `~/Development/herdr-agents-workers`; use a symlink for the installed mod rather than copying code into the Herdr config.
- Follow the standalone Herdr mod package shape demonstrated by Skillshare, without importing Skillshare's unrelated functionality.

## Non-goals / anti-goals

- No orchestration engine, task assignment, prompt capture, or task transcript. Herdr's available agent APIs expose status and hierarchy, not the agent's task prompt.
- No changes to Herdr core, shipped `agents` mod, Files, Changes, or other layouts.
- No generic mod generator or multi-mod monorepo in this task.
- No copy of the complete Skillshare panel or CLI integration.

## Approaches

1. **Standalone `agents-workers` mod repo (selected).** Build one small native GPUI mod against public Herdr APIs, following the standalone Skillshare package's file/install conventions. A symlink connects the repo's mod. This meets the separate-mod and Git requirements and avoids coupling to the shipped Agents mod's private implementation.
2. **Use the shipped `agents` mod directly.** A Subagent stack child could render the existing mod and needs almost no code, but it would not provide an independently maintained new mod in the requested Git repository.
3. **Fork/copy the full Skillshare panel.** It is a complete sync-management product, not a blank mod scaffold; copying it would bring unrelated code and dependencies, so it is not appropriate.

## Proposed implementation

- Repository: `~/Development/herdr-agents-workers`.
- Package source: `mods/agents-workers/main.js`, plus a short installation/usage recipe and Git metadata; no complete layout package.
- View: a dedicated Subagent panel based on `agents()` and `terminals()` data, with live agents grouped by space and parent-child rows. Display available status and title/context. Use Herdr theme tokens and `run("pane.focus"...)` / `run("terminal.peek"...)` for native interactions. Refresh using Herdr's view timer.
- Layout integration: add a `subagent` child in the existing `panel-body` stack that references `agents-workers`, add/select the Subagent tab immediately after Files, preserve Changes and per-space selection, and preserve the first-tab close-button rule.
- Install linkage: symlink `~/.config/herdr-app/mods/agents-workers` to `~/Development/herdr-agents-workers/mods/agents-workers`. Keep the current layout selected.

## Constraints and verification

- Herdr mods use JavaScript + gpui-kit, not DOM/CSS/Node APIs. `~/.config/herdr-app/AGENTS.md` and current `herdr.d.ts` define the runtime contract.
- Herdr does not permit runtime access to other mods' source; implement the minimal Subagent view against public APIs instead of importing the shipped Agents module.
- Verify the mod with `herdr-app check`, validate layout JSON, inspect actual Herdr rendering and test Subagent/Files/Changes switching. Exercise subagent nesting only if live child agents are available; never invent sample workers.
- Initialize Git in the new project; do not create a remote or make a commit unless requested.
