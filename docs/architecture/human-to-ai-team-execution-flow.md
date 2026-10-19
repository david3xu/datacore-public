# Human To AI-Team Execution Flow

Last updated: 2026-05-17

## Purpose

This note traces the current implementation path from a human request in
Claude Desktop to AI-team worker execution through Datacore.

It is current-state architecture, not a target-state promise. It explains
what is real in the codebase today, where Runtime owns truth, where
Coordinator automates execution, and where the front door still depends
on the human or primary agent to shape a vague idea into explicit tasks.
The flow is project-scoped but not project-specific: `ai-team` is only a
dogfood/demo project name, not a platform constraint.

## Short Version

The implemented execution spine is:

```text
Human
  -> Claude Desktop
  -> Datacore MCP bridge
  -> Runtime MCP tool
  -> Runtime task/event truth
  -> Coordinator poll/claim/route
  -> CLI executor
  -> host worker bridge
  -> Codex/Copilot worker
  -> Runtime task/event update
  -> Claude Desktop readback
```

The platform can already automate task dispatch and lifecycle
follow-through once work is represented in Runtime. It does not yet turn
every vague product idea into a full autonomous software-development
program without front-door task shaping.

A new task-scoped front-door read now narrows one important gap:
`front_door_next_action_of` lets the front door ask Runtime who should
act next, what Runtime thinks the next valid step is, and which actions
are currently allowed versus blocked for a specific task.

## 1. Claude Desktop Connects To Runtime

Claude Desktop uses a normal MCP server entry named `datacore`.

The repo-backed Local Edition path writes that MCP entry with
`scripts/claude-desktop-config/write.sh`. The generated entry points to
`scripts/claude-desktop-datacore-mcp.sh`, which runs `mcp-remote` against
Runtime's `/mcp` endpoint and injects the Claude Desktop bearer token.

Current boundary:

- Claude Desktop is the human-facing front door.
- Runtime MCP is the supported product surface for front-door state and
  lifecycle writes.
- Gateway is not the Claude Desktop front door in this implementation.

## 2. Runtime Publishes The Tool Surface

Runtime owns the MCP tool registry and scope table. The load-bearing
front-door tools are:

- `front_door_briefing`
- `front_door_health_of`
- `front_door_next_action_of`
- `start_task`
- `update_task`
- `request_task_action`
- `wake_worker`
- `send_to_review`
- `request_rework`
- `record_review_verdict`
- `get_task_team_state`
- `get_workers`
- `warm_start`
- `log_event`

The MCP dispatcher validates tool arguments against the published
contracts, checks the authenticated agent scopes, and then calls Runtime
feature services. That means lifecycle control is not hidden in prompt
convention; it is mediated by Runtime contracts.

> **Bundle scoping.** The tool list above is the Runtime-side MCP
> vocabulary, not what every agent identity sees. Tools are role-scoped:
> for example, `log_event`, `update_task`, and `send_to_review` belong to
> worker/lifecycle-operator bundles and are **not** in the `front_door`
> bundle that Claude Desktop uses. The authoritative bundle-to-tool map
> is in `services/runtime/src/platform/contracts/mcp-tools.ts`; the
> operational reference for front-door agents is
> `docs/operations/front-door-mcp-tool-surface.md`.

## 3. The Front Door Reads Before Acting

For a human question such as "what is next?" or "continue this idea",
the front-door agent should start with `front_door_briefing`.

`front_door_briefing` assembles:

- active tasks grouped by phase
- project context
- recent decisions
- recent lessons
- worker registry and heartbeat-aware live presence
- per-task team state
- lifecycle blockers
- next-step hints

For a specific task, the front door can use `front_door_health_of`,
`front_door_next_action_of`, or `get_task_team_state` to read the same
Runtime-owned wake and lifecycle truth without inferring from chat
history. `front_door_next_action_of` is the task-scoped read for
recommended next actor/action plus allowed and blocked actions, and it
now also carries `workflow_failure_summary` when Runtime can identify
whether the current failure belongs to Runtime lifecycle truth or
Coordinator dispatch/routing evidence.

## 4. A New Idea Becomes Runtime Work

A vague human idea is not automatically a runnable worker job until the
front door records explicit Runtime truth.

Today the front door can record that truth by:

- writing notes, questions, decisions, or lessons with `log_event`
- creating design or decision tasks with `start_task`
- creating implementation, review, rework, or close tasks with explicit
  task context
- requesting continuation, delegation, review, or rework with the
  higher-level front-door wrappers

Implementation work has an important Runtime gate: a task in the
`implementation` phase cannot become runnable unless it has a
`decision_ref` or links to prior `design` or `decision` task truth.

This means a good new-idea path is:

```text
human idea
  -> front door records problem/research/design context
  -> front door records or links a decision
  -> front door creates implementation task with decision/design linkage
  -> front door asks Datacore to wake work through Runtime
```

## 5. Runtime Enforces Lifecycle Truth

Runtime is the system of record for task state, lifecycle phase, linkage,
evidence, review verdicts, lessons, and audit.

The current managed lifecycle gates include:

- implementation readiness: implementation work needs a decision or
  design linkage before it becomes runnable
- completion evidence: tasks declaring `required_evidence` cannot be
  completed until evidence entries are present
- review verdict: review tasks need explicit `approved`,
  `rework_requested`, or `escalated` verdict truth for managed
  follow-through
- close lesson: close-phase tasks cannot complete until a linked
  `lesson` event exists for the same task

Runtime exposes these gates through `task_team_state.lifecycle_readiness`
so Claude Desktop can explain blockers to the human.

## 6. Coordinator Wakes Runnable Work

Coordinator is the workflow plane. It does not own lifecycle truth.

Coordinator repeatedly:

1. polls Runtime for runnable task candidates
2. reads Runtime `task-team-state`
3. suppresses work already leased or already escalated
4. claims the task lease in Runtime
5. applies Runtime action requests such as delegation
6. routes by project, phase, task type, and assignee
7. records `coordination_dispatched` evidence
8. executes a configured CLI worker command
9. records failure, escalation, or completion-observation evidence
10. releases the lease when work did not complete cleanly

If Runtime says no eligible worker exists, Coordinator records visible
escalation instead of silently doing nothing.

## 7. The Host Worker Bridge Launches AI Workers

For the hosted dcp2 profile, Coordinator writes a pull-dispatch intent for
the host worker bridge. The bridge runs on the operator host because that is
where the official Codex CLI login and project workspaces are available.

The host worker bridge:

- polls Runtime for hosted pull-dispatch intents (push-mode profiles may still
  use the `/dispatch` endpoint)
- builds a Datacore task prompt for the target worker agent
- launches the configured official CLI; the hosted dcp2 roster currently uses
  `codex` with its native provider login
- records heartbeat-aware live presence while the CLI is available
- reports dispatch outcomes to Runtime

Coordinator and Runtime retain the task lifecycle. Hosted pull dispatch does
not require Coordinator to spawn a local wrapper or make an inbound request to
the host.

The hosted dcp2 fleet uses the proof-backed Codex session-continuity path:
Codex prompts include a session-capture step, and later dispatches can
resume an active Codex thread. The roster and executor settings are generated
from [`infra/hosted/dcp2-worker-fleet.json`](../../infra/hosted/dcp2-worker-fleet.json).

## 8. The Worker Uses Runtime To Finish Work

The worker prompt instructs the worker to:

1. call `warm_start` for the task
2. perform the assigned work
3. update Runtime when complete, blocked, failed, or when review verdict
   is ready

Worker results therefore flow back through Runtime, not through a hidden
Coordinator-local database.

Typical worker writes are:

- `update_task(status=in_progress)` when work starts
- `update_task(status=completed)` with evidence when implementation is
  done
- `record_review_verdict` for review outcomes
- `update_task(status=blocked)` when a blocker is real
- `log_event(type=lesson)` before close completion

## 9. Review, Rework, Close, And Readback

When a review verdict exists in Runtime, Coordinator follows Runtime
truth:

- `rework_requested` moves the reviewed task into rework and completes
  the review task
- `approved` moves the reviewed task toward close and completes the
  review task
- `escalated` blocks the review task and records escalation evidence

Close is not just a status flip. Runtime requires linked lesson capture
before a close-phase task can complete.

After any action, Claude Desktop should read `front_door_briefing`,
`front_door_next_action_of`, `front_door_health_of`, `get_task_team_state`,
or `get_tasks` to show the human the current Runtime truth and the next
valid step.

## What Is Automatic Today

Automatic and implemented:

- MCP front-door reads and lifecycle writes
- Runtime lifecycle validation and blocker reporting
- Coordinator polling, claiming, routing, dispatching, retry/escalation,
  and review-verdict follow-through
- local host-bridge dispatch into Codex/Copilot-style workers
- Codex-only session capture/resume
- worker presence as a heartbeat-aware launcher signal
- audit and task updates returning to Runtime

Not automatic yet:

- full autonomous problem/specification/backlog creation from a vague idea
- first-class discussion or design object workflow above task/event truth
- native branch, PR, merge, and code-host review discipline
- rich reviewer assignment beyond phase-aware routing and reviewer
  isolation
- general worker-fleet session continuity beyond the Codex proof-backed
  path
- release, packaging, upgrade, and support workflow as lifecycle-native
  stages

## Executable Proof

Run the current executable proof with:

```bash
bash scripts/prove-human-ai-team-flow.sh
```

Run it against any project by setting the proof project explicitly:

```bash
DATACORE_PROOF_PROJECT=software-lifecycle bash scripts/prove-human-ai-team-flow.sh
```

The wrapper runs `scripts/front-door-proof.sh`, then validates the proof
artifacts as a human-to-AI-team execution trace. It writes a compact
summary to `.tmp/human-to-ai-team-flow/summary.json`.

For a fast local check after the full proof has already run, reuse the
existing front-door proof artifacts:

```bash
bash scripts/prove-human-ai-team-flow.sh --skip-front-door-proof
```

## Operational Rule

Before diagnosing a live loop, inventory the local platform without
restarting anything:

```bash
bash scripts/platform-live-inventory.sh --require-core
```

That checks Runtime, Coordinator, Gateway, provider, and the host worker
bridge from configured URLs and primary compose container ports.

If the human asks Claude Desktop to continue work, the front-door agent
should not guess from conversation history alone. It should:

1. call `front_door_briefing`
2. identify the task or missing task
3. create or update Runtime truth if needed
4. use `wake_worker`, `send_to_review`, `request_rework`, or the lower
   level Runtime lifecycle tools
5. read Runtime state back to the human
