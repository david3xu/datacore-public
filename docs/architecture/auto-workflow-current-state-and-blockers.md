# Auto Workflow Current State and Blockers

Last updated: 2026-06-13 (Wave-1 lifecycle slices noted below)

## Purpose

This document answers one focused question:

**What part of the Claude Desktop -> Datacore -> AI worker auto workflow
actually works today, and what still prevents full automation?**

It is an implementation-grounded status note, not an ADR. It should be
updated or replaced when the front-door planner, worker evidence
contract, or Coordinator session-routing model changes materially.

## Short answer

The core automatic execution spine exists:

```text
Human asks Claude Desktop
  -> Claude Desktop calls Datacore MCP tools
  -> Runtime stores lifecycle truth
  -> Coordinator polls Runtime for runnable work
  -> Coordinator claims a task lease
  -> Coordinator selects one executor profile
  -> Coordinator dispatches the matching worker
  -> worker writes evidence back to Runtime
  -> Claude Desktop reads Runtime state and reports progress
```

The missing product layer is not the basic Coordinator loop. The main
missing layer is a hardened front-door workflow planner plus worker
evidence discipline:

```text
human natural language
  -> valid lifecycle plan
  -> correctly shaped tasks
  -> correct worker routing
  -> required evidence
  -> review / rework / close
```

Today, Datacore can run the machinery once the work is correctly
represented in Runtime. It does not yet fully automate turning an
arbitrary human ask into the correct lifecycle plan, task graph, review
requirements, and closure path.

## Wave-1 update (2026-06-13, Runtime **0.1.65**)

These slices closed part of the review/rework automation gap without
changing Runtime as system of record:

| Slice | What landed | Operator surface |
| --- | --- | --- |
| Gap 3 | Implementation tasks inherit default `required_evidence` at `startTask` when unset | Automatic on task create |
| Gap 10 | Runtime blocks evidence-incomplete completion; Coordinator `ReviewAutoDispatcher` auto-creates review tasks | Opt-in: `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true` |
| Gap 5 | Rework iteration limit with design-phase escalation | Opt-in: `DATACORE_REWORK_ITERATION_LIMIT` |
| Gap 7 | Structured handoff summary (`HandoffStructuredSummary`) | Shipped in Runtime 0.1.65; automatic producer retired in codebase remediation Stage 4 (2026-09-26). Legacy handoff summary fields remain readable. |
| Fix | Coordinator `listTasks` scan respects Runtime `limit` max **100** | Required for dispatcher poll health |

Live smoke (2026-06-13): impl without evidence → no review spawn;
impl with `code_node` evidence + complete → review auto-created in ~2s.

What remains from this document's original blocker list: front-door
planner automation (arbitrary NL → correct lifecycle plan), evidence vs
reasoning separation for reviewers, and full-platform compatibility
promotion.

Important overlap guard: Datacore already has a Runtime-owned planning
ledger from ADR 0020 / `DCP-LEDGER1`. The next auto-workflow work must
adopt and productize that existing ledger surface. It must not create a
second planner object, a second task model, or a second routing system.

## Current working behavior

### 1. Claude Desktop as front door

Claude Desktop can connect to Runtime through MCP and use the public
tool surface to:

- read task state with `get_tasks`
- read team/wake state with `get_task_team_state`
- create work with `start_task`
- update lifecycle state with `update_task`
- request routing intent with `wake_worker`, `send_to_review`,
  `request_rework`, or `request_task_action`
- record events with `log_event`
- read questions with `get_questions`
- read durable context with `search`, `get_facts`, and `warm_start`

Claude Desktop is the human-facing interface. It is not the lifecycle
system of record and should not become a second task database.

### 2. Runtime as lifecycle truth

Runtime owns the durable state that all actors reconcile against:

- tasks
- lifecycle phase and status
- task linkage such as review/rework relationships
- action requests
- task leases
- review verdicts
- required evidence/readiness blockers
- questions and answers
- worker registry and presence projections
- worker session events
- decisions, lessons, and session briefings

If Claude Desktop, Coordinator, and a worker disagree, Runtime is the
place to resolve the disagreement.

### 3. Coordinator as dispatcher

Coordinator does not own lifecycle truth. It reads Runtime state and
turns eligible work into execution:

1. poll Runtime for runnable tasks
2. read `get_task_team_state`
3. suppress dispatch if the task is leased or blocked
4. claim a task lease
5. apply front-door lifecycle action intent where applicable
6. route the task to exactly one executor profile
7. select a worker session if resume is enabled
8. execute the configured worker command
9. record dispatch/failure/escalation evidence back to Runtime

Coordinator is therefore the workflow plane, not the front door and not
the source of truth.

### 4. Workers as execution roles

Workers execute assigned work and write evidence back to Runtime. They
communicate with Claude Desktop and each other indirectly through
Runtime records:

- `question` events directed to another agent
- `answer` events linked by `thread_id`
- task updates and completion evidence
- decisions and lessons
- session briefings
- review verdicts
- worker session records

Workers do not currently have a peer-to-peer chat bus. The intentional
pattern is durable, auditable shared state.

## Multi-round implementation loop

Real software implementation should be multi-round. The target is not a
single prompt that silently finishes everything; it is a Claude Desktop
conversation that keeps returning to Runtime truth between worker
rounds.

A normal implementation loop should look like this:

```text
Round 1: human asks Claude Desktop for an outcome
Round 2: Claude Desktop creates or updates the Runtime lifecycle plan
Round 3: Coordinator wakes an implementation worker
Round 4: worker writes progress, blockers, questions, or evidence
Round 5: Claude Desktop reads Runtime and reports state to the human
Round 6: human or Claude Desktop answers decisions / updates plan
Round 7: Coordinator wakes reviewer or rework worker
Round 8: reviewer records verdict or worker records rework evidence
Round 9: Runtime gates close on required evidence and verdicts
Round 10: Claude Desktop summarizes final state from Runtime
```

Claude Desktop owns the human conversation. Runtime owns the shared
state between rounds. Coordinator owns worker wake/routing. Workers own
execution evidence. The auto-workflow product goal is to make those
rounds predictable and mostly self-driving, not to hide them.

## How workers are selected today

Worker selection is policy-directed, not free-form self-handoff.

Coordinator and Runtime use these inputs:

| Input | Owner | Purpose |
|---|---|---|
| `project` | Runtime task/event state | Keeps work scoped to the right workspace/project |
| `phase` | Runtime lifecycle state | Matches implementation, review, rework, etc. |
| `task_type` | Runtime task state | Routes specialized work such as memory compression |
| `assigned_to` | Runtime task state / action request | Pins work to a specific target agent when needed |
| worker registry | Runtime projection | Lists registered worker identities and advertised phase support |
| worker presence | Runtime projection | Shows best-effort live worker visibility |
| executor profiles | Coordinator config | Maps worker identity/capability to an actual command |
| task lease | Runtime storage | Prevents duplicate in-flight execution |

A task wakes automatically only when the combination produces exactly
one valid execution path.

## How worker sessions work today

Worker session continuity is best-effort and only applies when an
executor profile enables it.

The current pattern is:

```text
worker records worker_session event with optional task_id
  -> Runtime projects latest sessions from worker_session events
  -> Coordinator sees executor session_policy="resume_if_possible"
  -> Coordinator first asks Runtime for a session linked to the task_id
  -> if none exists, Coordinator falls back to project / owner agent / tool
  -> if the selected session is active and resume_supported, Coordinator passes resume env
  -> otherwise Coordinator starts a new session
```

Coordinator can pass these environment values to the worker command:

- `DATACORE_SESSION_DISPATCH_MODE`
- `DATACORE_EXTERNAL_SESSION_ID`
- `DATACORE_WORKER_SESSION_EVENT_ID`
- `DATACORE_WORKER_TOOL`
- `DATACORE_SESSION_FALLBACK_REASON`

Current behavior: session selection now prefers a session whose
`context.task_id` matches the current task, then falls back to the older
project / worker / tool lookup when no task-linked session exists. If a
task-linked session exists but is stale, closed, or resume-unsupported,
Coordinator starts a new session instead of silently crossing into a
different task's conversation.

## What prevents full auto workflow

### 1. Front-door intent is not yet a productized planner loop

Claude Desktop has the tools, and Runtime already has the planning
ledger primitive. What is still missing is the productized loop that
reliably uses those existing surfaces to convert:

```text
"build this feature"
```

into:

```text
problem statement
  -> research task
  -> design / decision task
  -> implementation task
  -> review task
  -> rework task if needed
  -> required evidence
  -> closure criteria
```

This is the largest automation gap.

### 2. Tasks must already be correctly shaped

Coordinator can only route work that Runtime can understand as runnable.
A task needs the right combination of:

- `project`
- `status`
- `phase`
- `task_type` when specialized routing is needed
- `assigned_to` when a specific worker is required
- lifecycle links such as `review_for` or `rework_of` when applicable
- no blocking lifecycle readiness failures

If the front door creates an under-specified task, Coordinator should
not guess.

### 3. Worker eligibility must match Runtime and Coordinator config

Runtime may say no worker is eligible when:

- the assigned worker is not registered
- no registered worker advertises the task phase
- review isolation excludes the only candidate
- the task is already leased
- lifecycle readiness blocks progression

Coordinator may still fail routing when:

- no executor profile matches the eligible worker
- more than one executor profile matches
- the executor profile is missing required environment
- the host bridge or launcher cannot be reached

When route lookup fails after Coordinator claims a task, Coordinator records
`coordination_escalated` and now also blocks the task with a Runtime
`task_block` containing the same `escalation_reason`. This keeps the
failure visible through front-door task reads instead of only coordinator
logs.

### 4. Worker launch is topology-dependent

For in-container workers, Coordinator can execute the command directly.

For host-side Codex/Copilot workers, Coordinator relies on the host
worker bridge or launcher path. That path must be installed, healthy,
and reachable from the Coordinator container.

The bridge is an adapter for host worker execution, not a new lifecycle
truth service.

### 5. Worker evidence is still discipline-dependent

A worker can edit files or run commands, but Datacore only knows what
happened if the worker writes evidence back to Runtime.

The worker must record things like:

- task progress
- completion evidence
- blockers
- review verdicts
- questions for another agent
- session briefing / lesson / decision events when appropriate

Without this, the code may change but the lifecycle remains blind.

### 6. Review and rework need stronger product closure

Runtime has review verdicts and readiness gates. Coordinator has
follow-through behavior for review verdicts. But the full product flow
still needs a stronger default path for:

```text
implementation complete
  -> review task created/routed
  -> reviewer verdict recorded
  -> rework routed if needed
  -> required evidence verified
  -> original task closed
  -> lesson captured when useful
```

Today this can be done with existing primitives, but it is not yet a
single hardened product workflow.

#### Current ownership split (review/handoff/dispatch/verdict)

The review/rework workflow is split across four concerns today, each
with a distinct owner. This split is intentional and is enforced by the
`no-double-review-spawn` invariant under
`services/runtime/tests/invariants/static/`:

| Concern | Current owner |
|---|---|
| Review task existence | Caller / lifecycle workflow seeds the review task explicitly |
| Review handoff | `send_to_review` records the handoff (does not create the task) |
| Review dispatch | Coordinator routes the existing `phase=review` task |
| Verdict follow-through | Coordinator handles `approved`, `rework_requested`, `escalated` |

Implications:

- `send_to_review` is a handoff tool, not a task factory. Merging task
  creation into the handoff would conflict with the documented
  reviewer-isolation model and Coordinator's precondition that review
  lifecycle actions require an existing review-phase task.
- The review task is expected to already exist with `phase=review` and
  `review_for=<impl_task_id>` before Coordinator dispatches it. Today
  the seeder is the front-door client; a future productized path may
  use the planned `start_lifecycle_work` MCP tool to seed it.
- Coordinator's verdict follow-through covers `approved` (advances the
  reviewed task to `phase=close`), `rework_requested` (moves the
  reviewed task to `status=rework, phase=rework`), and `escalated`
  (records `coordination_escalated` plus a Runtime `task_block`). All
  three paths have integration test coverage today.

If the product later wants `send_to_review` to create the review task
automatically, that is a separate model-change slice. It would need to
revise the Coordinator precondition, migrate all callers atomically or
behind a flag, and decide whether a new spawn event (e.g.,
`coordination_review_spawned`) is genuinely needed. Today's behavior is
documented here so future implementers do not re-open it as a
greenfield auto-spawn task.

### 7. Workers do not push each other live

A worker cannot directly wake another worker by private channel. It can
create Runtime records that make the next step visible:

- create/update a task for another worker
- ask a directed question
- record a blocker
- request review/rework through lifecycle actions

Coordinator/front-door then turns that Runtime state into routing.

This is intentional for auditability, but it means Datacore needs good
front-door and Coordinator loops to feel automatic.

## Target auto workflow

The target workflow is:

```text
1. Human asks Claude Desktop for outcome-oriented work.
2. Front-door planner reads Runtime context and creates a lifecycle plan.
3. Runtime stores the plan, tasks, evidence requirements, and links.
4. Coordinator sees runnable tasks and claims one at a time.
5. Coordinator routes each task to the right worker profile.
6. Worker executes and writes structured evidence back to Runtime.
7. Runtime gates review, rework, required evidence, and close.
8. Claude Desktop reports progress and asks the human only for real decisions.
9. Decisions and lessons are captured for the next session.
```

In that target, the human does not need to manually know which MCP tool,
worker, phase, or review transition to use.

## Recommended next product bundle

A focused bundle should improve automation without weakening Runtime
truth ownership.

### Bundle: front-door planner and evidence closure

Scope:

1. **Multi-round front-door loop**
   - landed locally: `docs/operations/claude-desktop-auto-workflow.md`
     defines the repeated Runtime-backed Claude Desktop loop
   - make Claude Desktop explicitly manage repeated Runtime-backed
     rounds with workers instead of assuming one prompt completes the
     whole implementation
   - define when Claude Desktop should ask the human, wake a worker,
     wait, summarize, or advance review/rework

2. **Planning-ledger adoption**
   - landed locally: `docs/operations/claude-desktop-planning-ledger-protocol.md`
     defines the Claude Desktop create/revise/link/close protocol for
     existing Runtime planning ledgers
   - reuse the existing Runtime-owned planning ledger from ADR 0020 /
     `DCP-LEDGER1` as the plan artifact
   - define the front-door usage contract for when to create, revise,
     link, and close ledgers during Claude Desktop rounds

3. **Task creation helper**
   - landed locally: Runtime MCP `create_task_from_planning_ledger`
     creates a task from an open ledger item and appends the ledger link
   - add a front-door tool or documented command that creates correctly
     shaped lifecycle tasks from a planner output
   - avoid making Claude Desktop infer every field manually

4. **Worker evidence contract**
   - landed locally: `docs/operations/ai-worker-evidence-contract.md`
     formalizes worker evidence over existing Runtime gates
   - define the minimum evidence a worker must write before a task can
     move to review or completion
   - make missing evidence visible through `get_task_team_state`

5. **Review/rework closure path**
   - landed locally: `docs/operations/review-rework-close-protocol.md`
     defines implementation -> review -> rework/approve -> close over
     existing Runtime and Coordinator gates
   - make implementation -> review -> rework/approve -> close a
     repeatable product workflow
   - keep review verdicts Runtime-owned

6. **Task-specific session resume**
   - landed locally: Coordinator asks Runtime for a task-linked worker
     session first
   - falls back to project/agent/tool only when no task session exists
   - does not cross-task fallback when the task-linked session is stale,
     closed, or resume-unsupported

7. **Local Edition proof**
   - landed locally: `proofs/auto-workflow/` proves the
     Claude Desktop-style flow over Runtime MCP tools
   - `proofs/local-edition/run.sh` now invokes that proof against
     the packaged Runtime surface

Non-goals:

- do not recreate the planning ledger or introduce a second planner
  artifact
- do not create peer-to-peer worker chat as a hidden state channel
- do not move lifecycle truth into Coordinator
- do not make the host bridge a lifecycle service
- do not bypass Runtime readiness gates for convenience

## Implementation placement

`DCP-AUTO1` should not make `scripts/` or `ops/` a dumping ground.
Place each change where its owner already lives:

| Concern | Home |
|---|---|
| Claude Desktop multi-round operating instructions | `docs/operations/claude-desktop-auto-workflow.md` |
| Claude Desktop planning-ledger protocol | `docs/operations/claude-desktop-planning-ledger-protocol.md` |
| Current-state / blocker architecture | `docs/architecture/` |
| Bundle tracking | `plan.md` |
| Front-door MCP contracts | `services/runtime/contracts/mcp/` |
| Front-door helper implementation | `services/runtime/src/features/front-door/` |
| Planning-ledger projection/link behavior | `services/runtime/src/features/planning-ledgers/` |
| Task lifecycle/evidence gates | `services/runtime/src/features/tasks/` |
| Worker evidence operating contract | `docs/operations/ai-worker-evidence-contract.md` |
| Review/rework/close operating protocol | `docs/operations/review-rework-close-protocol.md` |
| Worker session resume selection | `services/coordinator/src/features/worker-sessions/selector.ts` |
| Reusable client/contract code | `packages/runtime-client`, `packages/runtime-contracts`, or `packages/lifecycle-vocabulary` |
| Thin proof/operator entrypoint | `scripts/` |
| Proof implementation and fixtures | `proofs/auto-workflow/` |
| Ops-only non-command assets | `ops/` |

Rules:

- keep `scripts/` as stable, thin, user-facing entrypoints
- move reusable implementation logic to packages or service-owned code
- keep proof internals under `proofs/`
- use `ops/` only for operational assets, not product command logic
- do not introduce a new top-level module unless the directory target
  document is updated first

## Readiness checklist

The auto workflow should not be called complete until Local Edition can
prove this path end-to-end:

- [ ] Claude Desktop creates a lifecycle plan from a human ask
- [x] Runtime stores linked tasks with correct phases and evidence gates
- [x] Runtime exposes an eligible worker path for an implementation task in the packaged auto-workflow proof
- [x] worker records progress and completion evidence
- [x] Coordinator routes review to an isolated reviewer (opt-in auto-dispatcher, **0.1.65**)
- [x] reviewer records an explicit verdict
- [x] rework is routed automatically when required (opt-in iteration limit + design escalation, **0.1.65**)
- [x] approved work closes only after required evidence is present in the proof path
- [ ] Claude Desktop can summarize the state from Runtime without chat
      history
- [x] the proof is wired into the packaged Local Edition proof runner

## Bottom line

The current system already has the execution spine:

```text
Runtime truth -> Coordinator dispatch -> worker execution -> Runtime evidence
```

The remaining gap is the productized lifecycle brain at the front door
and the evidence discipline at the worker boundary:

```text
human intent -> valid lifecycle plan -> correctly shaped tasks -> verified close
```

That is the next meaningful automation layer.
