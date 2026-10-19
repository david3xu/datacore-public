# Datacore Worker Visibility UX

Last updated: 2026-06-24

## Purpose

Datacore's auto workflow involves multiple AI workers running in the background. A normal coding-assistant chat UI is not enough because the user needs to understand what the AI team is doing, who owns each task, whether work is blocked, and whether the final result can be trusted.

The product goal is:

> Make every AI worker action visible as task state, evidence, timeline, and handoff - not hidden chat.

## Core UX concept

Datacore for VS Code should expose a **work visibility dashboard**. The dashboard should make AI workers feel like a small software team whose work can be inspected.

The UI should answer three questions at all times:

1. Who is working?
2. What are they doing?
3. Can I trust the result?

## Primary views

| View | User sees | Product purpose |
| --- | --- | --- |
| Mission Control | All active tasks, worker assignments, statuses, blockers, and next actions | Gives the user one place to understand current work |
| Worker Board | Worker profiles, current assignment, idle/running/blocked state, last heartbeat | Makes multi-agent execution understandable |
| Task Timeline | Created, claimed, working, evidence added, review, rework, approved, closed | Shows progress without requiring log reading |
| Evidence Panel | Files changed, tests run, decisions, lessons, review verdicts, blockers | Builds trust and auditability |
| Change Sets | Task-owned file lists, diffs, conflict state, and apply/reject status | Keeps parallel worker edits visible without mixing them together |
| Memory Panel | Relevant facts, prior decisions, lessons, and handoff notes | Shows what the AI team is using as context |

## Information architecture

```text
Datacore
  -> Inbox / New Requests
  -> Active Work
     -> Task card
        -> Current worker
        -> Lifecycle state
        -> Next expected action
        -> Evidence summary
        -> Blockers
  -> Workers
     -> Planner
     -> Implementer
     -> Reviewer
     -> Reworker
     -> Operator / Coordinator
  -> Memory
     -> Facts
     -> Lessons
     -> Prior decisions
     -> Handoff notes
  -> Audit / Evidence
```

## Human-friendly state labels

Backend lifecycle terms should be translated into labels users can understand.

| Backend signal | User-facing label |
| --- | --- |
| Task created | Queued |
| Task claimed | Worker picked it up |
| In progress | Working |
| Worker heartbeat recent | Active |
| Worker heartbeat stale | Possibly stalled |
| Blocker recorded | Needs attention |
| Evidence missing | Waiting for proof |
| Implementation complete | Waiting for review |
| Review failed | Needs rework |
| Review approved | Approved |
| Task closed | Finished |
| Claim expired | Worker stalled |

## Task card model

Each active task should have a compact card:

```text
Build Datacore VS Code dashboard

Status: In review
Current worker: reviewer-worker
Started: 24 min ago
Last update: 2 min ago
Next expected action: review verdict
Risk: no blocker

Progress:
  done Task created
  done Implementer claimed task
  done Implementation evidence attached
  now  Review running
  todo Rework if needed
  todo Close task

Evidence:
  - 4 files changed
  - docs guard passed
  - review verdict pending
```

The card should avoid raw internal event names by default, but allow an advanced user to open the raw Runtime event timeline.

## Worker card model

Each worker should have a visible state:

```text
Worker: Runtime Implementer
Status: Working
Task: Add dashboard status endpoint
Started: 12 min ago
Last update: Edited services/runtime/src/...
Next expected step: Run check
Risk: no blocker
```

Useful worker states:

| State | Meaning |
| --- | --- |
| Idle | Worker is available |
| Working | Worker has a claimed task and recent activity |
| Waiting | Worker is blocked on another phase or reviewer |
| Needs attention | Worker reported a blocker |
| Stalled | Claim or heartbeat is stale |
| Disabled | Worker profile is configured but not active |

## Timeline model

Each task needs a timeline that is more structured than chat:

```text
07:02 Task created from VS Code selection
07:03 Planner linked prior decision and acceptance criteria
07:05 Implementer claimed task
07:14 Implementer changed 3 files
07:17 Implementer attached evidence
07:18 Reviewer claimed review
07:22 Reviewer requested rework
07:31 Reworker addressed finding
07:37 Reviewer approved
07:38 Task closed with lesson captured
```

The timeline should group low-level Runtime events into human-level milestones.

## Evidence model

Evidence is the main trust mechanism. Users should not need to inspect raw logs to know whether work is credible.

Show evidence as categories:

| Evidence category | Examples |
| --- | --- |
| Code changes | Files changed, code-node links, diff summary |
| Validation | Tests, typechecks, docs guard, product-health lanes |
| Review | Reviewer verdict, required rework, approval |
| Memory | Prior lessons, decisions, handoff notes used |
| Blockers | Missing credentials, failing tests, ambiguous requirement |
| Governance | Gateway usage, model/provider attribution when available |

## Code visibility and conflicts

Worker visibility should not directly merge all code edits into one global diff. Multiple workers can run at the same time, so code changes need a task-scoped change-set model.

Rule:

> Show workers as people doing work; show code changes as task-owned change sets.

Each visible code change should be linked to:

- task id
- worker id
- changed files
- changed ranges when available
- base revision
- evidence and review state

If two active tasks touch the same file or range, Datacore should mark a conflict before apply/merge. The user should inspect and apply/reject changes per task, not from a mixed global AI diff.

Detailed design: [Code change visibility and conflict model](change-visibility-and-conflicts.md).

## Notification strategy

The extension should notify only when the user needs to know or act.

Notify for:

- task blocked
- review requested
- review failed and rework started
- task approved
- task closed
- worker stalled
- required evidence missing

Do not notify for every event append, file read, or routine heartbeat.

## Why this is different from a traditional coding assistant

Traditional coding assistants center the conversation. Datacore should center the work.

| Traditional assistant | Datacore worker visibility |
| --- | --- |
| Chat transcript | Task lifecycle timeline |
| One visible assistant | Multiple visible workers |
| User asks, assistant replies | User delegates, workers execute |
| Context is implicit | Memory and handoff are visible |
| Trust depends on reading output | Trust depends on evidence and review |
| Status is unclear while background work runs | Status is first-class |

## Implementation boundary

The VS Code extension should read visibility data from Runtime and related product APIs. It should not invent separate worker truth.

Runtime remains the source of truth for:

- tasks
- lifecycle state
- memory events
- evidence
- handoff notes
- audit trail

Coordinator remains responsible for:

- claims
- dispatch
- worker routing
- worker execution observation

Gateway remains responsible for:

- model egress governance
- provider usage evidence

The extension presents these facts in a user-friendly way.

## MVP requirement

The first useful worker-visibility MVP should include:

1. Active task list.
2. Per-task lifecycle state.
3. Current worker assignment.
4. Last update time.
5. Blocker indicator.
6. Evidence summary.
7. Raw timeline drill-down.
8. Notifications for blocked, approved, failed review, and stalled worker states.

This is the minimum surface needed for users to trust background multi-agent work.
