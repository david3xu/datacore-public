# Claude Desktop Planning Ledger Protocol

Last updated: 2026-05-04

## Purpose

This is the `DCP-AUTO1-2` operating protocol for how Claude Desktop uses
the existing Runtime-owned planning ledger during multi-round AI-worker
implementation work.

It adopts ADR 0020 / `DCP-LEDGER1`. It does not define a new planner
object, task model, routing system, or worker chat channel.

## Existing Primitive

Runtime already exposes planning-ledger tools:

- `get_planning_ledgers`
- `create_planning_ledger`
- `revise_planning_ledger`
- `link_planning_ledger`
- `close_planning_ledger`

The ledger is append-backed. Claude Desktop should treat every change as
a new Runtime event, not as an edit to local chat memory.

## Ledger Role In The Workflow

The planning ledger is the durable plan-of-approach for open-ended work.
It answers:

- what goal are we pursuing?
- what assumptions and constraints matter?
- what work items are open, blocked, done, or abandoned?
- which items became Runtime tasks?
- which decisions, evidence, reviews, rework tasks, lessons, and sessions
  support the plan?
- why did the plan change?

The ledger may propose work. It must not route work. Coordinator still
routes Runtime tasks through executor profiles.

## When To Use A Ledger

Use a planning ledger when the human request is open-ended, multi-step,
or likely to involve more than one worker round.

Good ledger cases:

- implementing a feature
- fixing a non-trivial bug
- designing a refactor
- planning a release/cutover
- investigating ambiguous product behavior
- coordinating implementation plus review/rework

Skip the ledger for:

- one-line status questions
- direct reads such as "what tasks are open?"
- trivial doc typo fixes
- a single already-shaped task that only needs `wake_worker`

If unsure, create a ledger. It is safer to have a small Runtime-backed
plan than to carry implicit plan state in chat.

## Required Context Shape

Ledger operations use normal Runtime event envelopes. The important
fields live in `context`.

### Create

Use `create_planning_ledger` once for a new goal.

Required context fields:

- `ledger_id`
- `revision`
- `ledger_status`
- `goal`
- `items`

Recommended context fields:

- `assumptions`
- `constraints`
- `rationale`

Example shape:

```json
{
  "ledger_id": "ledger-auto1-example",
  "revision": 1,
  "ledger_status": "open",
  "goal": "Implement the requested workflow improvement through Runtime truth.",
  "constraints": [
    "Reuse Runtime planning ledger.",
    "Do not create peer-to-peer worker chat.",
    "Coordinator remains the routing plane."
  ],
  "assumptions": [
    "Claude Desktop is the human front door.",
    "Workers write evidence back to Runtime."
  ],
  "items": [
    {
      "item_id": "item-plan",
      "status": "open",
      "summary": "Confirm goal and decompose lifecycle tasks."
    }
  ]
}
```

### Revise

Use `revise_planning_ledger` whenever the understanding changes.

Valid item statuses:

- `open`
- `blocked`
- `done`
- `abandoned`

Use `blocker` when an item cannot advance.

Example shape:

```json
{
  "ledger_id": "ledger-auto1-example",
  "revision": 2,
  "rationale": "Implementation scope is now clear enough to create a task.",
  "items": [
    {
      "item_id": "item-plan",
      "status": "done",
      "summary": "Confirm goal and decompose lifecycle tasks."
    },
    {
      "item_id": "item-impl",
      "status": "open",
      "summary": "Create and route the implementation task.",
      "linked_decision_refs": ["ADR-0020"]
    }
  ]
}
```

### Link

Use `link_planning_ledger` after a Runtime artifact exists.

Valid link types:

- `task`
- `decision`
- `evidence_event`
- `review_verdict`
- `rework_task`
- `lesson`
- `worker_session`
- `front_door_session`

Example shape:

```json
{
  "ledger_id": "ledger-auto1-example",
  "revision": 3,
  "link": {
    "item_id": "item-impl",
    "link_type": "task",
    "target_id": "task-auto1-impl"
  }
}
```

### Close

Use `close_planning_ledger` when the goal is complete or abandoned.

Closing a ledger does not close Runtime tasks. Close or abandon tasks
through the task lifecycle first, then close the ledger to capture the
plan state.

Example shape:

```json
{
  "ledger_id": "ledger-auto1-example",
  "revision": 9,
  "ledger_status": "closed",
  "rationale": "Implementation, review, evidence, and lesson are complete.",
  "items": [
    {
      "item_id": "item-impl",
      "status": "done",
      "summary": "Create and route the implementation task."
    }
  ]
}
```

## Revision Rules

Claude Desktop must keep ledger revisions monotonic within a ledger.

Before writing a new revision:

1. call `get_planning_ledgers` with `ledger_id`
2. read `currentRevision`
3. write the next revision as `currentRevision + 1`
4. include a short `rationale` unless the reason is obvious from the
   content

If a write fails because another front door wrote first, re-read the
ledger and write a new revision. Do not reuse the failed revision number
without re-reading Runtime.

## Item Rules

Use ledger items for plan decomposition, not for Runtime execution state.

Good item summaries:

- "Decide the routing and evidence shape."
- "Create implementation task for worker execution."
- "Review implementation evidence."
- "Capture lesson and close."

Bad item summaries:

- "worker is thinking"
- "probably done"
- "message Codex directly"
- "override review blocker"

When a ledger item becomes executable, create a Runtime task and link the
item to that task. Do not treat `status: done` on the item as task
completion.

## Link Rules

Link artifacts immediately after they exist.

| Runtime artifact | Link type |
|---|---|
| normal implementation/review task | `task` |
| decision reference or ADR | `decision` |
| event that provides required proof | `evidence_event` |
| review verdict event | `review_verdict` |
| rework task | `rework_task` |
| lesson event | `lesson` |
| worker session event | `worker_session` |
| front-door session event | `front_door_session` |

Use `task` for the first task created from an item. Use `rework_task`
when the linked task specifically represents rework after a review
verdict.

## Round Protocol

Each Claude Desktop round that touches open-ended work should follow
this order:

1. `front_door_briefing`
2. `get_planning_ledgers`
3. `get_task_team_state` for linked active tasks
4. decide whether the plan needs create/revise/link/close
5. write at most one ledger event if the plan changed
6. create/update/wake/review/rework tasks only after the ledger state is
   clear
7. link any new Runtime artifacts back to the ledger
8. re-read the affected ledger or task state before reporting to the
   human

If both the ledger and a task need updates, prefer this order:

```text
revise ledger -> create/update task -> link task/evidence -> re-read
```

That order keeps the plan explanation ahead of execution evidence.

## Human Decision Boundary

Use the ledger to reduce unnecessary questions, not to hide real product
choices from the human.

Ask the human when:

- the goal is ambiguous
- two plan items conflict
- a requirement changes scope
- a blocker needs product judgment
- release/cutover approval is needed

Do not ask the human just to choose ledger mechanics. Claude Desktop can
choose create/revise/link/close based on Runtime state.

## No-Overlap Rules

Do not use the ledger as:

- a replacement task database
- a Coordinator routing queue
- a review verdict source of truth
- proof that required task evidence exists
- a worker chat transcript
- a side channel for bypassing task readiness blockers

The ledger explains and links the work. Runtime tasks, readiness,
leases, review verdicts, and required evidence still govern lifecycle
progress.

For the worker-facing evidence rules, use
[`docs/operations/ai-worker-evidence-contract.md`](ai-worker-evidence-contract.md).

## Implementation Status

This protocol can be followed manually with the low-level MCP tools, and
`DCP-AUTO1-3` now adds the first supported helper:
`create_task_from_planning_ledger`.

Use `create_task_from_planning_ledger` when an open ledger item becomes
executable. The helper creates the Runtime task and appends the
`ledger_link` event in one front-door action while preserving Runtime as
task/lifecycle truth.

Use the lower-level `start_task` / `update_task` plus
`link_planning_ledger` path only when the helper does not fit.
