# Datacore for VS Code Milestone 5.5 Instructions

Last updated: 2026-06-24

## Development rule

Follow **roadmap -> milestone design -> implementation -> validation -> implementation report**.

Milestone 5.5 is the first code-change visibility slice after Milestone 5.1's source-architecture refactor. It must be implemented as a **read-only visibility milestone**. Do not add apply/reject/write controls yet.

Before writing code, read:

1. `docs/product/vscode-extension/design/roadmap.md`
2. `docs/product/vscode-extension/design/change-visibility-and-conflicts.md`
3. `docs/product/vscode-extension/design/audit-and-drift-checklist.md`
4. `docs/product/vscode-extension/instructions/milestone-5.1-source-architecture-refactor-instructions.md`
5. `docs/product/vscode-extension/reports/milestone-5.1-implementation-report.md`
6. this milestone instruction doc

If implementation discovers that a required Runtime or Git source is missing, surface that gap explicitly in the UI and report. Do not invent task ownership or success-shaped conflict results.

## Purpose

Show code-change visibility without mixing together parallel worker edits.

User outcome:

> The user can see current workspace code changes, which changes are linked to the selected Datacore task when evidence exists, which changes are still unlinked, and whether the extension can detect conflict signals.

Engineering outcome:

> Code visibility is introduced as a separate read-only dashboard section connected to task/timeline/worker state by task id, without implementing apply/reject, worker controls, lifecycle writes, shell calls, or new Runtime write APIs.

## Product rule

Use the model from `design/change-visibility-and-conflicts.md`:

> Worker visibility and code visibility are separate views connected by task-scoped change sets.

For this milestone, "change set" means a **read-only view model** assembled from:

1. Runtime task/evidence/search data when it contains task-linked file/change evidence.
2. VS Code workspace Git state when the workspace has current file changes.
3. Explicit "unlinked" / "not reported" states when task ownership or base revision is not available.

Do **not** treat unlabelled workspace diffs as trusted worker output.

## In scope

Milestone 5.5 may add:

1. A new dashboard section: **Code Changes & Conflicts**.
2. A new command: `Datacore: Show Code Changes`.
3. A read-only `CodeChangesController` under `packages/vscode-extension/src/controllers/`.
4. A Git/workspace read boundary under `packages/vscode-extension/src/workspace/` or equivalent.
5. A webview section renderer under `packages/vscode-extension/src/webview/sections/`.
6. Read-only webview messages for selecting a changed file or opening a diff.
7. README updates describing the new section and limitations.
8. A formal implementation report.

The new section should render after **Timeline & Evidence** and before **Actions**, making the dashboard order:

1. Connection
2. Project
3. Task List
4. Task Detail
5. Worker Board
6. Timeline & Evidence
7. Code Changes & Conflicts
8. Actions

## Required behavior

### Workspace change visibility

Show current Git workspace changes when available through VS Code APIs.

Requirements:

1. Use VS Code APIs or the built-in Git extension API.
2. Do not call `git` through shell, `child_process`, `exec`, or `spawn` from extension code.
3. If the Git extension/API is unavailable, show a clear "Git state unavailable" message.
4. If no repository is open, show a clear "No Git repository detected" message.
5. Show at least:
   - file path
   - change kind when available
   - repository root/workspace folder when useful
   - linked/unlinked status
6. Do not show full source text inline in the dashboard.
7. Opening a read-only diff is allowed if implemented through VS Code diff/editor APIs. It must not apply, stage, revert, discard, or write.

### Task-linked evidence

For the selected task, use Runtime/timeline evidence to identify task-linked file/change signals when available.

Allowed sources:

1. existing `GET /api/v1/search` with `retrieval=events` and `task_id`
2. existing Timeline & Evidence view-model data
3. `GET /api/v1/task-team-state` evidence fields already used by Milestone 5

Do not add a new Runtime write API. Do not add a new Runtime read API unless a published contract already exists and this instruction doc is updated first.

If Runtime evidence does not include structured changed-file data, render:

```text
Task-linked code-change evidence: not reported by Runtime for this task.
```

Do not infer ownership from arbitrary unstructured text unless the report clearly labels the heuristic and the UI still preserves "unverified" status.

### Link status

Each visible workspace change should be classified as one of:

| Status | Meaning |
| --- | --- |
| `task-linked` | There is structured task evidence linking the selected task to this file/change. |
| `possibly-related` | There is only weak/unstructured evidence. Must be labelled as unverified. |
| `unlinked` | The workspace change exists but no selected-task evidence links it. |
| `unknown` | Git or Runtime state is unavailable. |

The UI must not imply that `unlinked` changes were produced by a Datacore worker.

### Conflict signals

Render a read-only conflict summary.

Detect only what can be supported by available data:

1. same file appears in more than one task-linked evidence group, if multiple task groups are available
2. selected task references a file that is also present as an unlinked workspace change
3. Runtime or evidence reports a stale base revision, if such field exists
4. base revision missing / not reported
5. insufficient task-linked metadata to detect conflicts

If same-line/range conflicts cannot be detected from available evidence, show:

```text
Range-level conflict detection: not available; Runtime evidence does not report changed ranges.
```

Do not claim conflict safety unless the data supports it.

### Diff opening

If implemented, `Open Diff` must be read-only:

1. Use VS Code APIs such as `vscode.diff` and Git API resource URIs.
2. Do not write files.
3. Do not stage, unstage, revert, discard, checkout, apply, or reject.
4. If a diff cannot be opened, show a clear message.

## Runtime and workspace boundaries

Runtime remains source of truth for:

1. task id
2. project
3. worker identity
4. lifecycle/evidence/review state
5. audit trail

Git/workspace state remains source of truth for:

1. actual file content
2. current modified/added/deleted files
3. repository status
4. diffs

The extension bridges the two through task ids and evidence. It must not create a second lifecycle state machine.

## Source layout expectations

Use the Milestone 5.1 structure.

Expected new or changed areas:

```text
packages/vscode-extension/src/
  controllers/
    code-changes-controller.ts
  workspace/
    git.ts
    types.ts
  webview/
    sections/
      code-changes.ts
    messages.ts
    dashboard.ts
  shared/
    labels.ts
  extension.ts
  package.json
```

This is directional. Use fewer files if the final split is clearer, but do not put Git/workspace logic into `runtime/`, and do not put Runtime HTTP calls into `workspace/` or `webview/`.

## Non-goals

Do not implement:

1. apply change set
2. apply file
3. reject change set
4. reject file
5. stage/unstage/revert/discard/checkout
6. auto-apply
7. auto-merge
8. conflict resolver UI
9. branch or worktree orchestration
10. patch storage format
11. local shell execution
12. direct `git` CLI calls from extension code
13. direct Coordinator/Gateway/worker supervisor/MCP calls
14. worker start/stop/claim/release/wake/resume controls
15. review/rework/approve/complete/block/close write controls
16. imports from `services/runtime/src`
17. background polling, timers, or auto-refresh loops
18. new Runtime write APIs

## Documentation requirements

Update documentation in the same change.

Required:

1. Update `packages/vscode-extension/README.md` with the Code Changes & Conflicts section, command, validation notes, and limitations.
2. Update this instruction doc if implementation must materially narrow or change the final scope.
3. Create the implementation report at:

```text
docs/product/vscode-extension/reports/milestone-5.5-implementation-report.md
```

The report must include:

1. summary of the implemented code-change visibility
2. files changed
3. Runtime data sources used
4. Git/workspace data sources used
5. request/response or API shapes consumed
6. link-status model
7. conflict-signal model
8. UI behavior and section order
9. command/settings changes
10. validation command results
11. audit grep results
12. manual `F5` status
13. limitations and data gaps
14. features intentionally not implemented
15. event id if a Runtime tracking note is logged

Every claim must be cross-checkable against source, `package.json`, docs, validation output, grep output, or event log. Codex will audit the output.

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

Also record:

```bash
cd packages/vscode-extension && find out -type f -name '*.js' | sort
cd packages/vscode-extension && find src -maxdepth 3 -type f | sort
cd packages/vscode-extension && find src -name '*.ts' -exec wc -l {} \; | sort -n
```

Audit greps:

```bash
grep -rE "setInterval|startAutoRefresh|scheduleRefresh|refreshBackoffMs|2000|15000|1.25" packages/vscode-extension/src
grep -rn "services/runtime/src" packages/vscode-extension/src
grep -rnE "/api/v1/(tasks|task-team-state|worker-sessions|search|events)" packages/vscode-extension/src
grep -rnE "child_process|exec\\(|spawn\\(|execSync|spawnSync|wake_worker|claim|release|resume|review|rework|approve|complete|close" packages/vscode-extension/src
grep -rnE "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree|auto.?apply|auto.?merge" packages/vscode-extension/src
```

Expected:

1. no polling/timer/backoff residue
2. no imports from `services/runtime/src`
3. Runtime paths declared only at the Runtime boundary, with comments allowed
4. no shell/process execution, worker-control, or lifecycle-write calls
5. no apply/reject/stage/revert/discard/checkout/merge/worktree/auto-apply behavior

Some grep matches may be benign because this milestone displays read-only labels such as "review verdict", "rejected token", or "not applied". The report must enumerate benign matches and explain why they are safe.

Manual `F5` validation:

1. Launch the Extension Development Host from `packages/vscode-extension/`.
2. Confirm all existing sections still render in order.
3. Confirm the new Code Changes & Conflicts section appears after Timeline & Evidence and before Actions.
4. Confirm task list/detail, Worker Board, and Timeline & Evidence still work.
5. Confirm current Git workspace changes are visible when a Git repository has modifications.
6. Confirm no-repository and Git-unavailable states are visible when applicable.
7. Confirm selected-task link status is honest (`task-linked`, `possibly-related`, `unlinked`, or `unknown`).
8. Confirm conflict signals do not overclaim when base revision/range data is missing.
9. If Open Diff is implemented, confirm it opens read-only diff only.
10. Confirm no token is shown.
11. Confirm there are no apply/reject/stage/revert/discard/checkout/merge controls.
12. Confirm there is no auto-refresh behavior.

If `F5` cannot be run in the implementation environment, mark it pending with reason in the report and handoff. Do not claim full visual validation.

## Definition of done

Milestone 5.5 is complete when:

1. Code Changes & Conflicts renders as a new read-only dashboard section.
2. Workspace Git changes are visible or Git-unavailable/no-repository states are explicit.
3. Selected-task code evidence is shown when Runtime reports it, or "not reported" is shown honestly.
4. Link status does not misrepresent unlinked workspace diffs as Datacore worker output.
5. Conflict signals are shown only when supported by data; missing range/base metadata is explicit.
6. Existing M2-M5.1 behavior is preserved.
7. No apply/reject/write/lifecycle/worker-control behavior is added.
8. No shell/process/Git CLI execution is added to extension code.
9. TypeScript check passes.
10. Compile passes.
11. Docs guard passes.
12. README is updated.
13. Formal implementation report exists at `docs/product/vscode-extension/reports/milestone-5.5-implementation-report.md`.
14. Manual `F5` status is recorded.

## Handoff requirement

The developer handoff must include:

1. final section behavior
2. files changed
3. Runtime sources used
4. Git/workspace sources used
5. link-status and conflict-signal behavior
6. commands/settings changed
7. validation command results
8. audit grep results
9. manual `F5` status
10. implementation report path
11. limitations and known data gaps
12. features intentionally not implemented

If a Runtime event is used for tracking, prefer a `note` event rather than a runnable `task_start`, unless a real Runtime task is intentionally needed.
