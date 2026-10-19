# Datacore Code Change Visibility and Conflict Model

Last updated: 2026-06-24

## Purpose

Datacore will eventually show code changes like modern AI coding tools, but it must handle a harder case: multiple background AI workers may work at the same time.

The product rule is:

> Worker visibility and code visibility are separate views connected by task-scoped change sets.

This prevents multiple workers from mixing edits into one confusing diff and gives users a safe way to inspect, review, and apply work.

## Product problem

Traditional coding assistants usually show one assistant producing one set of edits. Datacore can have several workers doing planning, implementation, review, rework, and evidence collection in parallel.

If all code changes appear as one workspace diff, users cannot answer:

1. Which worker changed this file?
2. Which task does this edit belong to?
3. Is another worker editing the same file or range?
4. Which change set is ready to apply?
5. Which edits have passed review and evidence gates?

## Core model

Use three separate concepts:

| Concept | Meaning | Source of truth |
| --- | --- | --- |
| Worker visibility | Who is working, on which task, with what status | Runtime task/claim/evidence state |
| Code visibility | Which files and diffs are proposed | Git/workspace diff plus task-linked change metadata |
| Change set | A task-owned group of file changes, evidence, and review state | Runtime metadata plus repository state |

## Change set requirements

Every visible code change should be associated with a task-owned change set before it is shown as AI work.

Minimum change-set metadata:

| Field | Purpose |
| --- | --- |
| task id | Connects edits to Runtime task truth |
| worker id | Shows who produced the change |
| project | Keeps multi-project work separated |
| base revision | Detects stale edits and merge risk |
| changed files | Shows file-level impact |
| changed ranges | Detects same-file/same-range conflicts |
| evidence | Links validation, tests, docs guard, review verdict |
| status | proposed, in review, conflict, approved, applied, rejected |

The extension must not treat unlabelled workspace diffs as trusted worker output.

## UI model

Show changes grouped by task first, then by worker.

Example:

```text
Task VSCODE-20260624-001 - Add task creation command
  Worker: implementation-worker
  Status: Waiting for review
  Files:
    packages/vscode-extension/src/extension.ts
    packages/vscode-extension/src/datacore-client.ts
  Evidence:
    typecheck passed

Task VSCODE-20260624-002 - Update status dashboard
  Worker: implementation-worker-2
  Status: Conflict
  Conflict:
    packages/vscode-extension/src/dashboard-webview.ts overlaps Task VSCODE-20260624-001
```

The user should be able to inspect:

- per-task file list
- per-task diff
- conflict warnings
- evidence and validation
- review result
- apply/reject status

## Conflict policy

Conflict detection must be explicit before Datacore applies or recommends changes.

Detect at least:

1. Same file changed by two active change sets.
2. Same line range changed by two active change sets.
3. Change set based on an old base revision.
4. Task marked complete without linked code-change evidence when code changes were expected.
5. Review/rework task changing files outside its target task scope.

When conflict is detected:

- mark the change set as `conflict`
- show the conflicting task id and file path
- do not auto-apply
- require review, rebase, or explicit user choice

## Apply model

Users should apply or reject changes per task/change set, not from a mixed global diff.

Allowed actions in a future milestone:

| Action | Meaning |
| --- | --- |
| View diff | Read proposed task-owned changes |
| Apply change set | Apply all approved changes for one task |
| Apply file | Apply one file from a task change set |
| Reject change set | Mark task changes rejected and require rework |
| Open conflict | Show conflicting tasks/files/ranges |

Do not auto-apply multi-worker changes without an accepted product contract and review policy.

## Runtime and repository boundary

Runtime remains source of truth for task lifecycle, worker identity, evidence, and audit trail.

Git/workspace state remains source of truth for actual file content and diffs.

The extension bridges the two by linking Runtime task ids to change-set metadata. It should not invent a second task system or pretend Git state alone explains worker progress.

## Roadmap placement

This model should land after task and worker visibility are stable, and before full code-edit automation.

Recommended sequence:

1. Milestone 2: create Runtime-backed tasks from VS Code and show task status.
2. Worker visibility: show active workers and assignments.
3. Change-set visibility: show task-owned file lists and diffs.
4. Conflict detection: mark same-file/range and stale-base conflicts.
5. Review-gated apply/reject: let users safely accept or reject task-owned changes.

## Non-goals for early milestones

Do not implement these in Milestone 2:

- inline code edits
- auto-apply
- multi-worker merge
- conflict resolver UI
- patch storage format
- branch/worktree orchestration

These require a dedicated design slice after worker visibility.
