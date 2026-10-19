# Datacore for VS Code Milestone 5.1 Instructions

Last updated: 2026-06-24

## Development rule

Follow **roadmap -> milestone design -> implementation -> validation -> implementation report**.

Milestone 5.1 is a **source-architecture refactor only**. It exists because the extension package is now too flat for the next product slice:

```text
packages/vscode-extension/src/dashboard-webview.ts  ~870 lines
packages/vscode-extension/src/datacore-client.ts    ~870 lines
packages/vscode-extension/src/tasks.ts              ~450 lines
packages/vscode-extension/src/worker-board.ts       ~450 lines
packages/vscode-extension/src/timeline.ts           ~450 lines
```

Do not add user-visible behavior in this milestone. Do not add Runtime APIs, settings, commands, controls, panels, polling, timers, local shell execution, MCP calls, Coordinator/Gateway calls, or backend-internal imports.

Before writing code, read:

1. `docs/product/vscode-extension/design/roadmap.md`
2. `docs/product/vscode-extension/design/audit-and-drift-checklist.md`
3. `docs/product/vscode-extension/design/worker-visibility.md`
4. `docs/product/vscode-extension/design/change-visibility-and-conflicts.md`
5. `docs/product/vscode-extension/instructions/milestone-5-timeline-evidence-instructions.md`
6. `docs/product/vscode-extension/reports/milestone-5-implementation-report.md`
7. this milestone instruction doc

If implementation discovers a real design gap, update this instruction doc first. Do not create a competing architecture doc unless explicitly requested.

## Purpose

Prepare `packages/vscode-extension` for Milestone 5.5 and later feature work by splitting large flat files into stable source areas while preserving all Milestone 1-5 behavior.

User outcome:

> No visible product change. The extension behaves exactly the same, but the source tree is easier to audit and safer to extend.

Engineering outcome:

> Runtime contracts, controllers, webview rendering, commands, and shared formatting/helpers have clear ownership so future code change visibility does not make `dashboard-webview.ts` or `datacore-client.ts` unmaintainable.

## In scope

Milestone 5.1 may:

1. Split `src/datacore-client.ts` into smaller Runtime-boundary modules.
2. Split `src/dashboard-webview.ts` into webview renderer, message handling, styles, and section renderers.
3. Move controllers into a `controllers/` directory.
4. Move command flows into a `commands/` directory if it reduces `extension.ts` coupling.
5. Move shared label, formatting, escaping, and error helpers into a `shared/` or equivalent directory.
6. Keep `src/extension.ts` as the VS Code activation/wiring entrypoint.
7. Update imports, tests/checks, README architecture notes, and the implementation report.

Milestone 5.1 must preserve:

1. all settings
2. all commands
3. all activation events
4. all Runtime request paths and request shapes
5. all response guards and error behavior
6. all webview sections and visible labels
7. all manual-refresh behavior
8. all M2/M3/M4/M5 non-goals

## Non-goals

Do not implement:

1. code diff visibility
2. task-scoped change sets
3. conflict detection
4. apply/reject controls
5. review, rework, approve, complete, block, or close write controls
6. worker start/stop/claim/release/wake/resume controls
7. new task lifecycle write APIs
8. memory search as a standalone user feature
9. local Runtime installer/start/stop helper
10. SecretStorage migration
11. marketplace packaging
12. background polling, timers, exponential backoff, or auto-refresh loops
13. direct Coordinator, Gateway, worker supervisor, shell-script, or MCP calls
14. imports from `services/runtime/src`

## Target source structure

Use this target shape unless implementation finds a smaller equally clear split:

```text
packages/vscode-extension/src/
  extension.ts

  runtime/
    client.ts
    endpoints.ts
    errors.ts
    types.ts
    guards.ts

  controllers/
    status-controller.ts
    task-controller.ts
    worker-board-controller.ts
    timeline-controller.ts

  webview/
    dashboard.ts
    messages.ts
    styles.ts
    html.ts
    sections/
      connection.ts
      project.ts
      task-list.ts
      task-detail.ts
      worker-board.ts
      timeline-evidence.ts
      actions.ts

  commands/
    create-task.ts
    refresh.ts

  shared/
    labels.ts
    format.ts
    escape.ts
```

This target is directional, not mandatory line-for-line. Prefer fewer files if splitting would create artificial indirection. Prefer a clear boundary over perfect symmetry.

## Ownership rules

### Runtime boundary

Runtime HTTP remains isolated to `src/runtime/`.

Requirements:

1. Runtime paths are declared once in `runtime/endpoints.ts` or equivalent.
2. `DatacoreClient` remains the only class/function family that performs Runtime HTTP calls.
3. Response guards stay close to Runtime types.
4. `Authorization` handling stays in the Runtime client.
5. No webview, command, or controller module constructs Runtime URLs directly.
6. No module imports from `services/runtime/src`.
7. Existing Runtime paths remain unchanged:

```text
/health
/ready
/api/v1/tasks
/api/v1/task-team-state
/api/v1/worker-sessions
/api/v1/search
```

`/api/v1/events` remains documented as a fallback from Milestone 5 but not wired unless a future milestone explicitly requires it.

### Controllers

Controllers own view-model state, not HTML.

Expected controller modules:

1. status controller
2. task controller
3. worker board controller
4. timeline/evidence controller

Controllers may call the Runtime client and shared error/format helpers. They must not build HTML strings.

### Webview

Webview modules own rendering and message parsing, not Runtime calls.

Requirements:

1. One exported dashboard renderer remains available for both the activity-bar view and the editor panel.
2. Strict CSP and nonce behavior remain.
3. Every dynamic value remains HTML-escaped.
4. Timeline snippets must still strip FTS `<mark>` tags before display.
5. The same seven sections remain, in the same order:
   - Connection
   - Project
   - Task List
   - Task Detail
   - Worker Board
   - Timeline & Evidence
   - Actions
6. Webview inbound messages remain restricted to current read/create/refresh/copy/filter/select actions.
7. No worker-control, review/rework write, diff/apply/reject/conflict, shell, MCP, Coordinator, or Gateway messages are added.

### Commands

Command modules may own VS Code command flows such as create-task and refresh orchestration.

They must not bypass controllers or Runtime client boundaries.

### Shared helpers

Shared helpers may include:

1. label maps
2. string truncation
3. HTML escaping
4. Runtime client error description
5. basic formatting helpers

Do not create a generic utility dumping ground. Each shared helper should have at least two real call sites or a clear boundary reason.

## Refactor safety rules

1. Move code first; do not rewrite behavior while moving it.
2. Keep exported names stable where possible.
3. Avoid large semantic rewrites.
4. Prefer one logical boundary per patch/chunk:
   - Runtime client split
   - controllers move
   - webview split
   - commands/shared helpers
5. After each major split, run `cd packages/vscode-extension && bun run check` before continuing if the change is large.
6. Do not delete old files until all imports are updated and compile passes.
7. Preserve comments that document important product boundaries; remove stale comments that only describe old file locations.
8. Do not change generated `out/` output manually.

## Documentation requirements

Update documentation in the same change.

Required:

1. Update `packages/vscode-extension/README.md` architecture section to describe the new source layout.
2. Update this instruction doc if implementation chooses a different final structure and explain why.
3. Create a formal implementation report at:

```text
docs/product/vscode-extension/reports/milestone-5.1-implementation-report.md
```

The report must include:

1. summary of the refactor
2. pre-refactor and post-refactor source layout
3. files moved/renamed/split
4. behavior-preservation statement
5. Runtime contracts preserved
6. command/settings preservation table
7. webview section preservation table
8. validation command results
9. audit grep results
10. manual `F5` status
11. judgment calls and deviations from the target structure
12. known limitations or follow-ups
13. features intentionally not implemented

Every claim must be cross-checkable against the source tree, package manifest, docs, validation output, or event log. Codex will audit the output.

The implementation report is an audit/evidence artifact. Do not add it to `docs/documentation-map.md` unless it becomes an active authority doc.

## Validation

Before coding:

```bash
cd packages/vscode-extension && bun run check
cd packages/vscode-extension && bun run compile
./scripts/check-docs.sh
```

After coding:

```bash
cd packages/vscode-extension && bun run check
cd packages/vscode-extension && bun run compile
./scripts/check-docs.sh
```

Also verify the package still emits the same eight JavaScript entry files, allowing path changes that mirror the new `src/` structure if TypeScript emits nested output:

```bash
cd packages/vscode-extension && find out -type f -name '*.js' | sort
```

Audit greps:

```bash
grep -rE "setInterval|startAutoRefresh|scheduleRefresh|refreshBackoffMs|2000|15000|1.25" packages/vscode-extension/src
grep -rn "services/runtime/src" packages/vscode-extension/src
grep -rnE "/api/v1/(tasks|task-team-state|worker-sessions|search|events)" packages/vscode-extension/src
grep -rnE "child_process|exec\\(|spawn\\(|wake_worker|claim|release|resume|review|rework|approve|complete|close" packages/vscode-extension/src
grep -rnE "diff|apply|reject|change.?set|conflict" packages/vscode-extension/src
```

Expected:

1. no polling/timer/backoff residue
2. no imports from `services/runtime/src`
3. Runtime paths declared only at the Runtime client boundary, with comments allowed
4. no shell execution, worker-control, or lifecycle-write command residue
5. no code-diff/change-set/apply/reject/conflict UI residue beyond comments or explicit non-goals

Additional structure checks:

```bash
cd packages/vscode-extension
find src -maxdepth 3 -type f | sort
wc -l src/**/*.ts src/*.ts 2>/dev/null | sort -n
```

The final line counts should demonstrate that `dashboard-webview.ts` and `datacore-client.ts` no longer remain the main monolithic growth points. There is no hard line limit, but any file still above roughly 600 lines must be justified in the implementation report.

Manual `F5` validation:

1. Launch the Extension Development Host from `packages/vscode-extension/`.
2. Confirm all existing commands still appear.
3. Confirm Connection, Project, Task List, Task Detail, Worker Board, Timeline & Evidence, and Actions still render in order.
4. Confirm task list/detail still works.
5. Confirm Worker Board still works.
6. Confirm Timeline & Evidence still works after selecting a task.
7. Confirm Refresh still reloads connection, tasks, worker board, and timeline/evidence.
8. Confirm create-from-file and create-from-selection still work.
9. Confirm no token is shown.
10. Confirm there are no new worker controls, review/rework write controls, code-diff/apply/reject/conflict controls, or auto-refresh behavior.

If `F5` cannot be run in the implementation environment, mark it pending with reason in the report and handoff. Do not claim full visual validation.

## Definition of done

Milestone 5.1 is complete when:

1. The source tree has clear Runtime, controller, webview, command, and shared/helper boundaries.
2. `datacore-client.ts` and `dashboard-webview.ts` have been split or renamed into smaller modules.
3. Runtime HTTP paths remain centralized at the Runtime boundary.
4. Existing commands and settings are unchanged.
5. Existing dashboard sections and visible behavior are unchanged.
6. No new product feature or Runtime API was added.
7. No forbidden controls or calls were added.
8. TypeScript check passes.
9. Compile passes.
10. Docs guard passes.
11. README architecture section is updated.
12. Formal implementation report exists at `docs/product/vscode-extension/reports/milestone-5.1-implementation-report.md`.
13. Manual `F5` status is recorded.

## Handoff requirement

The developer handoff must include:

1. final source tree summary
2. files moved/renamed/split
3. behavior preserved
4. Runtime contracts preserved
5. commands/settings preserved
6. validation command results
7. audit grep results
8. manual `F5` status
9. implementation report path
10. deviations from the target structure and why
11. features intentionally not implemented

If a Runtime event is used for tracking, prefer a `note` event rather than a runnable `task_start`, unless a real Runtime task is intentionally needed.
