# Claude Desktop Auto Workflow

Last updated: 2026-06-13

## Purpose

This is the `DCP-AUTO1-1` operating protocol for Claude Desktop as the
Datacore front door during multi-round implementation work.

It explains how Claude Desktop should drive repeated Runtime-backed
rounds with AI workers without inventing a second task store, planner,
or worker chat channel.

This document is intentionally operational. The architecture status and
blockers live in
[`docs/architecture/auto-workflow-current-state-and-blockers.md`](../architecture/auto-workflow-current-state-and-blockers.md).

## Core Rule

Claude Desktop owns the conversation with the human. Runtime owns the
shared workflow state. Coordinator owns worker wake/routing. Workers own
execution evidence.

So Claude Desktop should never treat chat history as truth. Each round
starts by reading Runtime and each state-changing step writes back to
Runtime.

## Round Loop

Use this loop for implementation, review, rework, and close work:

```text
1. Read Runtime state.
2. Decide whether the next move is human, planner, task, worker, review,
   rework, or close.
3. Write exactly one lifecycle-meaningful change.
4. Let Coordinator/worker activity happen through Runtime state.
5. Re-read Runtime.
6. Summarize progress or ask the human only for a real decision.
7. Repeat until Runtime says the work is complete or blocked.
```

The front door should expect multiple rounds. A single human prompt may
produce planning, implementation, question, review, rework, and closure
rounds.

## First Read For Every Round

Start each round with:

1. `front_door_briefing`
2. `get_planning_ledgers` when the work is open-ended or already has a
   linked ledger
3. `get_task_team_state` for the active task being advanced
4. `get_questions` for open directed questions
5. `search`, `get_facts`, or `warm_start` only when the briefing is not
   enough context

Do not advance a task based only on previous chat messages.

## Planning Ledger Use

Use the existing Runtime planning ledger. Do not create a side plan in
Claude Desktop memory or a markdown note that bypasses Runtime.

For the detailed ledger create/revise/link/close protocol, use
[`docs/operations/claude-desktop-planning-ledger-protocol.md`](claude-desktop-planning-ledger-protocol.md).

| Situation | Tool |
|---|---|
| New open-ended user request | `create_planning_ledger` |
| Understanding changed | `revise_planning_ledger` |
| A ledger item became a task | `link_planning_ledger` after task creation |
| Evidence, decision, review, rework, lesson, or worker session matters to the plan | `link_planning_ledger` |
| Goal is complete or abandoned | `close_planning_ledger` |

The ledger may propose work, but it does not route work. Runtime tasks
and Coordinator executor profiles still route work.

## Planner Reasoning Protocol

Use this protocol when a human request must become one or more Runtime
tasks. Apply it at the start of any new goal before calling any write
tool.

### Step 1 — Parse the scope

Answer these in one sentence each before writing anything:

- **What outcome does the human want?** (the goal)
- **What project does this belong to?** (ask if unknown — do not guess)
- **Single task or multi-task lifecycle?**
  - Single: one phase, one worker round (e.g., "fix this typo")
  - Multi: decompose into phased items (e.g., "implement feature X with review")

When the scope is genuinely ambiguous, ask the human one focused question
before proceeding. Do not create tasks for unclear goals.

### Step 2 — Check existing ledgers and tasks

```
front_door_briefing        → see active tasks and any open ledgers
get_planning_ledgers       → if open-ended or multi-round work
```

If an open ledger already covers the goal, revise it rather than creating
a duplicate. If an existing task is already in the right phase, advance
it rather than creating a new one.

### Step 3 — Decompose into ledger items (multi-task only)

For multi-task goals, write ledger items first, then promote them to
tasks. A typical lifecycle:

| Item | Phase | When to promote |
|---|---|---|
| `item-plan` | planning | After human confirms scope |
| `item-impl` | implementation | After plan is confirmed |
| `item-review` | review | After implementation is complete |

Only create items the work actually needs. A simple bug fix rarely needs
a separate planning item.

### Step 4 — Classify each task before creating it

For each item that becomes a task, resolve these fields:

| Field | Rule |
|---|---|
| `phase` | `planning`, `implementation`, `review`, `rework`, or `close` — match the item intent |
| `task_type` | Omit unless `workspace.new_repo` (new-repo creation) |
| `required_evidence` | `implementation` tasks: include `code_change` + any domain-specific evidence keys; `review` tasks: include `review_verdict` |
| `assigned_to` | Omit unless a specific worker is required; Coordinator selects from executor profiles otherwise |
| `decision_ref` | Include when the task implements an ADR or a specific design decision |
| `workspace_intent` | Required for `workspace.new_repo` tasks — must include `target_repo_path`, `target_github_repo`, `forbidden_paths` |

Ask the human for `target_repo_path` and `target_github_repo` before
creating a new-repo task when either is not already known. Never guess
local paths.

### Step 5 — Create tasks using the correct tool

| Situation | Preferred tool |
|---|---|
| First implementation task for a new goal | `start_lifecycle_work` (creates ledger + task in one call) |
| Subsequent tasks (review, rework, design) | `create_task_from_planning_ledger` |
| No ledger needed (trivial single task) | `start_task` directly |

Prefer `start_lifecycle_work` for the first implementation task. It
collapses ledger creation, ledger item, task creation, and ledger link
into one call — reducing the number of MCP round trips from four to one.

### Step 6 — Verify lifecycle readiness

After task creation, call:

```
get_task_team_state  →  check lifecycle_readiness.blockers
```

Common blockers and their fixes:

| Blocker | Fix |
|---|---|
| `missing_workspace_intent` | Add `workspace_intent` to the task via `update_task` |
| `unsafe_workspace_target` | Change `target_repo_path` to a path outside forbidden paths |
| `missing_decision_readiness` | Add `decision_ref` or link a design task |
| `missing_required_evidence` | Inform the worker what evidence is expected |
| `no_eligible_worker` | Check worker liveness via briefing; report to operator |

Report blockers to the human before calling `wake_worker`. Do not wake a
blocked task — the worker cannot make progress.

### Common request patterns

| Human says | Scope | Use |
|---|---|---|
| "implement X" | single implementation | `start_lifecycle_work` |
| "fix bug in X" | single implementation | `start_lifecycle_work` |
| "review/audit X" | single review | `create_task_from_planning_ledger` with `phase: review` |
| "plan the approach for X" | planning only | ledger item, wait for human confirmation before task |
| "create a new repo for X" | single implementation | `start_lifecycle_work` + `workspace_intent.kind: new_repo` |
| "implement X with review" | multi-task | decompose → `start_lifecycle_work` (impl) + `create_task_from_planning_ledger` (review) |
| "investigate X" | planning | ledger item + `start_task` with `phase: planning`; no implementation task yet |

## Task Creation

When work becomes executable, create or update Runtime tasks instead of
asking a worker through chat convention.

A task should be specific enough for Coordinator and Runtime readiness:

- `project`
- `task_id`
- `summary`
- `phase`
- `task_type` when specialized routing is required
- `assigned_to` only when a specific worker is required
- `review_for` for review tasks
- `rework_of` for rework tasks
- `decision_ref` or linked design/decision task for implementation
- `required_evidence` when close/review requires proof
- `workspace_intent` for fresh repository creation work

Use `create_task_from_planning_ledger` when an open ledger item becomes
executable. Fall back to `start_task` / `update_task` only when the
helper does not fit.

Fresh code-repository work must be represented as `task_type:
"workspace.new_repo"` with `workspace_intent.kind: "new_repo"`. The
intent must include:

- `target_repo_path`
- `target_github_repo`
- `forbidden_paths`

Ask the human for the target local path and GitHub `owner/repo` before
creating the task when either is unclear. Include the Datacore
control-plane repo path in `forbidden_paths`; do not create demo app repos
inside `datacore-platform` or its `.tmp/` tree. Runtime reports
`missing_workspace_intent` or `unsafe_workspace_target` until this
boundary is explicit, and the host worker bridge rejects unsafe dispatch
even if a task reaches Coordinator.

## Worker Wake And Routing

Claude Desktop must request worker action through Runtime, not by
trying to launch workers itself. For Datacore-managed lifecycle work,
directly launching Codex, Copilot, or another worker CLI is a bypass and
does not count as valid lifecycle execution unless Coordinator routed the
task and the worker writes evidence back to Runtime.

| Next move | Preferred write |
|---|---|
| Continue current assigned work | `wake_worker` |
| Delegate to a specific worker | `wake_worker` with `requested_assigned_to` |
| Send implementation to review | `send_to_review`, `prepare_review_flow`, or (Local Edition opt-in) Coordinator auto-dispatch when `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true` and evidence is satisfied |
| Request rework from a review task | `request_rework` |
| Lower-level lifecycle action | `request_task_action` |

After any write, read `front_door_health_of` or `get_task_team_state`.
If readiness says `leased`, wait and re-read later. If readiness says
`no_eligible_worker`, report the specific blocker instead of repeatedly
requesting wake. If `worker_launcher_preflight` says `blocked`, stop and
report the operator action required to start the host worker bridge or
launcher; do not start the worker CLI from Claude Desktop.

## Worker Communication

Workers do not chat peer-to-peer directly. They communicate through
Runtime records:

- `question` with `context.directed_to`
- `answer` with matching `context.thread_id`
- task progress updates
- task blockers
- evidence strings
- review verdicts
- decisions and lessons
- session briefings
- worker session events

Claude Desktop should check `get_questions` and task history before
asking the human or waking another worker.

## Evidence And Close

Before sending a task to review or close, verify the evidence path.

For the detailed implementation -> review -> rework/approve -> close
protocol, use
[`docs/operations/review-rework-close-protocol.md`](review-rework-close-protocol.md).

Workers follow
[`docs/operations/ai-worker-evidence-contract.md`](ai-worker-evidence-contract.md).
That contract defines how worker chat, stdout, Runtime task evidence,
review verdicts, blockers, and ledger evidence links relate.

Use `get_task_team_state` and respect these blockers:

- `missing_decision_readiness`
- `missing_workspace_intent`
- `missing_required_evidence`
- `missing_review_verdict`
- `active_rework`
- `unsafe_workspace_target`
- `task_blocked`
- `no_eligible_worker`

Do not mark a task complete just because a worker says it is done in
chat. The completion must satisfy Runtime readiness and required
evidence.

## Human Decision Boundary

Ask the human when the next step requires product judgment, not when the
platform already has enough information to continue.

Ask the human for:

- ambiguous product requirements
- competing design choices
- approval to change scope
- approval to release or cut over
- sensitive operational changes
- unresolved blocker ownership

Do not ask the human for:

- which MCP read tool to call
- whether to re-read Runtime after a write
- whether to route an eligible task once Runtime says it is ready
- whether to record obvious evidence already produced by a worker

## Round Outcomes

Each Claude Desktop round should end with one of these outcomes:

| Outcome | Meaning |
|---|---|
| `planned` | Ledger was created or revised. |
| `task_created` | A Runtime task now represents executable work. |
| `worker_requested` | Runtime has an action request and Coordinator can act if ready. |
| `waiting_on_worker` | Task is leased or recently dispatched; no human action needed. |
| `question_answered` | A Runtime question thread was answered. |
| `review_requested` | Review path is represented in Runtime. |
| `rework_requested` | Rework is represented in Runtime. |
| `blocked` | Runtime exposes a specific blocker. |
| `closed` | Runtime readiness and evidence allow closure. |

Prefer reporting one clear outcome rather than narrating every tool call.

## Minimal User-Facing Language

When reporting to the human, explain the Runtime state in product terms:

- "I created the plan and routed the implementation task."
- "The implementation worker is currently leased; I will check Runtime
  again before asking you for anything."
- "Review cannot start yet because required evidence is missing: `<name>`."
- "The reviewer requested rework, so I routed the rework task back to
  the implementer."
- "The work is closed in Runtime with the required evidence and review
  verdict recorded."

Avoid exposing internal mechanics unless the user asks.

## No-Overlap Rules

Do not add new state channels for this workflow:

- no Claude Desktop-only task list
- no sidecar planner document outside Runtime
- no peer-to-peer worker chat as workflow truth
- no Coordinator-owned lifecycle state
- no `ops/` command implementation for this workflow

Use the existing Runtime ledger, task, question, action, evidence, and
review surfaces.

## Implementation Status

This document started as the `DCP-AUTO1-1` documentation slice. The
current local implementation now carries the full `DCP-AUTO1` bundle,
with Local Edition proof wiring still requiring a packaged proof run
before release claims.

Implementation slices:

- `DCP-AUTO1-2`: landed locally — formalizes how this loop uses existing planning-ledger
  tools
- `DCP-AUTO1-3`: landed locally — `create_task_from_planning_ledger` creates a task from an open ledger item and links it back to the ledger
- `DCP-AUTO1-4`: landed locally — `docs/operations/ai-worker-evidence-contract.md` formalizes worker evidence requirements over existing Runtime gates
- `DCP-AUTO1-5`: landed locally — `docs/operations/review-rework-close-protocol.md` defines review/rework/close over existing Runtime and Coordinator gates
- `DCP-AUTO1-6`: landed locally — Coordinator prefers task-linked worker session resume, then falls back to project/agent/tool only when no task session exists
- `DCP-AUTO1-7`: landed locally — `bash scripts/prove-auto-workflow.sh --runtime-url <runtime-mcp-url> --token <token>` proves ledger -> task -> worker evidence -> review verdict -> lesson -> ledger close, and the Local Edition proof now runs it against the packaged Runtime surface
- `DCP-AUTO2-A (p2-planner-wire)`: landed — added the Planner Reasoning Protocol section: a six-step algorithm (parse → check existing → decompose → classify → create → verify) that reliably turns a natural language human request into correctly phased Runtime tasks using existing tools. Closes the 2-A gap from `docs/archive/product/completion-roadmap.md`.
