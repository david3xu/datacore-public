# Routines-Inspired Workflow Improvements

Last updated: 2026-05-03

## Purpose

This document proposes three concrete workflow improvements for
Datacore, inspired by design moves observed in Anthropic's Claude
Routines product. Each proposal is grounded in pain that has actually
hurt Datacore work in recent sessions, not in the use cases Routines
itself targets.

It is not an ADR. ADRs go in `docs/decisions/` after a proposal is
accepted. This file frames three proposals for review.

It is not a claim that Routines fits Datacore. The Routines runtime
model — Anthropic-managed cloud, single-agent shape, per-account scope
— does not match Datacore's customer-owned, multi-role, multi-project
architecture. The *design moves* below are the useful part; the
product they came from is not.

## Filename and placement note

The filename keys this document to a specific external product. The
three ideas should outlive that source — when Routines is no longer the
current reference point, the ideas in this file should still stand on
their own. Future maintainers should feel free to rename this file
(e.g. `front-door-workflow-improvements.md`) once the proposals are
merged into ADRs and the Routines framing stops being the clearest
reference.

Placement: this file currently lives under `docs/architecture/`. A
case can be made that it belongs under `docs/product/` next to
`front-door-surface-implementation-plan.md`. Defer the move until the
team picks a home for "workflow improvement proposals" as a category.

## What is NOT in scope

Three things from the Routines design that explicitly do not apply
here:

| Routines move | Why it doesn't fit Datacore |
|---|---|
| Anthropic-managed cloud execution | Datacore runs on customer infrastructure by design |
| Single Claude Code agent per routine | Datacore is multi-role: front-door, workers, coordinator, gateway, operator |
| Per-account daily run cap | Datacore is per-deployment, not per-personal-account |

The proposals below borrow design *vocabulary and patterns*, not the
runtime model.

## Proposal 1: Saved workflow templates

### Pain observed

Across recent sessions, the front-door agent re-derives the shape of
common work every time:

- "Run a smoke test of the dispatch loop"
- "Audit the codebase for hardcoded values"
- "Cleanup agentcore references across AI tool configs"
- "Promote the operating discipline playbook"

Each of these is not a one-off. They are workflow shapes that recur,
and each session a new instance starts by re-deriving the steps from
scratch — what to read, what to log, what success looks like. The
session that produced this file spent significant time re-deriving
work shapes that should have been named and reused.

### What Routines does

A Routine bundles `prompt + repos + connectors + environment +
triggers` into a named, reusable thing. Replaying it is `Run now`.

### What this would mean for Datacore

A **workflow template** in Datacore would be:

- a named, project-scoped artifact in Runtime
- containing the standard prompt-shape, expected acceptance criteria,
  and the lifecycle skeleton (`task_start`, expected
  `task_update` checkpoints, `task_complete` shape) for that work
- discoverable via something like `get_workflow_templates(project=...)`
- instantiable into a real `task_start` with `template_id` recorded in
  the event context

The Runtime substrate already supports this — templates would just be
events of type `note` or a new `workflow_template` type, projected into
a templates view alongside the existing tasks view.

### What would actually change

| Change | Where |
|---|---|
| Add `workflow_template` event type to lifecycle vocabulary | `packages/lifecycle-vocabulary/` |
| Add Runtime feature for templates | `services/runtime/src/features/templates/` |
| Add MCP tool `get_workflow_templates` and `instantiate_template` | `services/runtime/contracts/mcp/` |
| Reference templates by id in `task_start` context | `services/runtime/contracts/event-schemas/task_start.json` |
| Document the canonical templates the AI-team uses | `docs/product/` |

### What pain it actually relieves

- "Run a smoke test" stops being a 30-minute re-derivation; it
  becomes `instantiate_template('smoke-test-dispatch-loop')`
- The team's accumulated knowledge about how to run common workflows
  becomes a Runtime artifact, not an oral tradition or a chat-window
  memory
- New agents joining a project can list templates and learn the
  workflow shapes the team has stabilized

## Proposal 2: Configurable filter rules for Coordinator dispatch

### Pain observed

In the dogfood-2 smoke test of 2026-05-03, the Coordinator silently
ignored a task in the `ai-team` project because its dispatch scope was
unset and fell through to Runtime's old project default behavior. The
current service-scope boundary is `DATACORE_COORDINATOR_PROJECT_SCOPE`;
when it is unset, Coordinator fails configuration instead of polling an
implicit work project. The selection logic is still explicit in
`listRunnableTasks`:
status in `{created, assigned, rework}`, plus an optional project
filter.

There is no way to express, declaratively:

- "this Coordinator instance dispatches only tasks tagged
  `priority: high` to specialist X"
- "this Coordinator instance only picks up tasks where
  `task_type == 'codex_dispatch'`"
- "tasks in project Y go to a different Coordinator than tasks in
  project Z"

These are real customer-deployment shapes, not hypothetical.

### What Routines does

A GitHub trigger in Routines accepts declarative filters: author
equals X, branch contains Y, labels include Z, title matches
regex `.*hotfix.*`. The filter is data, evaluated by the Routines
runtime *before* a session is started. The user did not write code to
get this; they configured rules.

### What this would mean for Datacore

A **dispatch filter** in Datacore would be:

- a per-Coordinator configuration declaring which tasks this
  Coordinator considers candidates
- expressed as data (JSON or env), not code
- evaluated inside `listRunnableTasks` after the existing status
  filter
- documented in a new contract under
  `services/runtime/contracts/event-schemas/dispatch-filter.json`

### What would actually change

| Change | Where |
|---|---|
| Define dispatch-filter schema | `services/runtime/contracts/event-schemas/dispatch-filter.json` |
| Add filter evaluation to `listRunnableTasks` | `packages/runtime-client/src/coordinator.ts` and Runtime equivalent |
| Add Coordinator config surface for filter rules | `services/coordinator/src/config/index.ts` |
| Document the filter language | `services/coordinator/docs/operations/` |

The filter language can start small: a list of `field op value` clauses
joined by AND. The fields would be drawn from the existing task
projection (status, project, assigned_to, task_type, labels), with the
operators Routines uses (equals, contains, starts with, is one of, is
not one of, matches regex).

### What pain it actually relieves

- The dogfood-2 project-filter blocker becomes a one-line config
  change rather than an env-var fix that requires a coordinator
  restart
- Customers running multiple Coordinator instances against one Runtime
  can route work declaratively without forking the dispatch code
- The "priority high goes to specialist X" workflow becomes
  declarative, removing a category of code-changes-for-policy

## Proposal 3: Per-task resumable session handle

### Pain observed

This session (2026-05-03) ran into a parallel-session collision twice:
two Claude Desktop instances editing the same files in the same
working tree at the same time. The collision was only visible after
the fact, by reading file mtimes. There is no first-class concept of
"who is currently working on this task" beyond the `assigned_to` field
on the task.

The team also has DCP-AI13 (codex session-id capture) for resuming
codex worker sessions across dispatches. That's the right shape for
workers but does not extend to front-door sessions.

### What Routines does

Every Routines run produces a session URL that survives the run, can
be opened later, and can be continued as a conversation. The session
is an addressable artifact, not just a log.

### What this would mean for Datacore

A **resumable session handle** in Datacore would be:

- a session id (already present in Runtime via `worker_session` events
  for codex) extended to front-door agents
- attached to a task as `current_session_id` in the task projection
- surfaced via `get_tasks` so any agent querying a task can see "this
  task is currently held by session X, last active at T"
- giving an in-flight session the ability to detect "another session
  has touched my task while I was away" before clobbering work

### What would actually change

| Change | Where |
|---|---|
| Extend `worker_session` to cover front-door sessions | `services/runtime/contracts/event-schemas/worker_session.json` |
| Project `current_session_id` and `last_session_active_at` onto tasks | `services/runtime/src/features/tasks/` |
| Front-door tools open a session at session start, close at end | `services/runtime/src/features/front-door/` |
| Surface session conflict warnings in `get_tasks` | `services/runtime/src/features/tasks/` |

This proposal stacks well with DCP-AI13. The codex resume work already
established `worker_session` as a first-class event type with
`external_session_id`, `tool`, `state`, `resume_supported`. Extending
the same event to front-door tools (`tool: claude-desktop`,
`tool: claude-code`) is incremental, not a new concept.

### What pain it actually relieves

- Parallel front-door sessions become observable, not invisible
- Long-running investigations resumed by different agents have a
  thread to pick up rather than re-deriving from the event log
- The "what happened in the previous session" question gets a real
  answer keyed off a session id, not a reconstruction

## How these proposals relate

The three proposals are independent and can be accepted in any order.
None of them require the others. Their natural sequencing (lowest
risk to highest) is:

1. **Proposal 1 (templates)** — pure additive, no change to existing
   Runtime contracts beyond a new event type
2. **Proposal 2 (filters)** — touches `listRunnableTasks` and
   Coordinator config, but the change is bounded and well-contained
3. **Proposal 3 (sessions)** — touches more surfaces and stacks on
   DCP-AI13, so it benefits from being last

## Acceptance path

Each proposal that the team wants to pursue should:

1. Be sketched as a 1-page ADR draft under `docs/decisions/`
2. Reference the pain observation in its Motivation section
3. Reference the existing surface it extends, not a greenfield design
4. Land as a small implementation bundle (DCP-NN), not a multi-week
   effort

If a proposal does not survive the ADR draft because the cost
outweighs the pain, that is the right outcome — better to have the
question answered explicitly than to leave it open.

## Concerns deliberately not in this file

- The runtime-model differences between Routines and Datacore (cloud
  vs customer-owned, single-agent vs multi-role) are not in scope.
  See `docs/architecture/component-interaction-model.md` for the
  Datacore architecture this file assumes.
- General front-door usability work belongs in
  `docs/product/front-door-surface-implementation-plan.md`. This file
  proposes only the three Routines-inspired moves.
- Operator monitoring / health / scheduled checks against the live
  Runtime cannot be solved by Routines because Datacore runs on
  customer infrastructure unreachable from Anthropic's cloud. That
  use case belongs to GitHub Actions schedules or local cron, not
  Routines.

## Related resources

- `docs/architecture/open-structural-questions.md` — register of
  unresolved structural questions about the codebase shape
- `docs/architecture/component-interaction-model.md` — locked outer
  interaction model
- `docs/product/front-door-surface-implementation-plan.md` — current
  front-door usability bundle
- `docs/product/idea-to-product-lifecycle-target.md` — long-term
  product north star
- `services/runtime/docs/playbooks/team-of-specialists.md` — operating
  discipline these proposals would refine
