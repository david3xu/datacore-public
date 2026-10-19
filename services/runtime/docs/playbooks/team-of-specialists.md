# Team-of-Specialists Playbook

- **Status**: Active (binding for Datacore-coordinated AI work)
- **Date**: 2026-05-03
- **Originally drafted**: 2026-04-25 (Proposed)
- **Promoted to active**: 2026-05-03 — this playbook is now the operating
  discipline for AI agents on Datacore-coordinated projects. Substantive content
  unchanged from the proposed draft; promotion records team adoption.

This is the internal playbook for running an AI team on top of
Datacore Runtime. It is **not customer documentation**. The customer
equivalent — if and when we ship one — will be written separately.

The premise: agents on a team are not interchangeable workers waiting
for dispatch. They are **specialists with stable component
ownership**, plus a **coordinator** that keeps the whole pointed in
one direction. The runtime is the substrate they share; this playbook
is the convention that turns the substrate into a team.

## Roles

| Role | Job | Stable scope |
| --- | --- | --- |
| **Specialist** | Owns one component (one repo, feature, or surface) end-to-end. Reads its own queue. Writes events scoped to its component. Hands off to other specialists explicitly. | One `project` value |
| **Coordinator** | Watches all components. Routes incoming work to the right specialist. Logs direction-keeping decisions. Detects drift between components before it solidifies. | All projects |
| **Operator** | Runs the runtime itself (status, migrate, rotate-key, diagnose). Not part of normal team coordination loops. | Runtime infrastructure only |

Today's mapping (per `~/Developer/AGENTS.md` team roster) is the live
example: `claude-code` is the specialist on `datacore-runtime`,
`openclaw` is the dispatch coordinator, and other roles are declared
in the same roster. The playbook does not invent new identities; it
describes how existing roles use the substrate.

## What the runtime gives each role

Every primitive named below is **already shipped** in the Runtime MCP
surface and the matching HTTP routes — no new code is required to run
this playbook today.

| Need | Runtime primitive |
| --- | --- |
| Per-component scoping | `project` field on every event |
| Specialist queue | `get_tasks(assigned_to=<specialist>, status=active)` |
| Coordinator cross-component view | `get_tasks` (no filter); `search` across projects |
| Coordinator routing a task to a specialist | `start_task(assigned_to=<specialist>, project=<component>, summary=…)` |
| Specialist pickup with context | `warm_start({ agent: <specialist>, project: <component> })` |
| Specialist asking another specialist | `log_event(type="question", context={ directed_to: <other> })` |
| Specialist answering | `log_event(type="answer", context={ thread_id: <q-id> })` |
| Coordinator recording direction | `log_event(type="decision", project=<scope>, content=…)` |
| Specialist surfacing a learning | `log_event(type="lesson", project=<component>)` |
| Specialist closing a task | `update_task(task_id, status="completed")` |
| Specialist blocking a task | `update_task(task_id, status="blocked", content=<reason>)` |
| Front-door agent marking session boundary | `log_event(type="worker_session", source=<agent>, context={ tool: <front-door-id>, external_session_id: <id>, opened_at, last_used_at, state: "active"\|"closed", resume_supported: false })` (see ADR 0018) |

The pattern works because every event carries `source`, `project`,
`type`, and optional `context` — enough to address the right specialist,
scope to the right component, and signal the right kind of message.

## Specialist routine

At session start, before responding to a user's first message:

1. `get_tasks(assigned_to=<self>, status=active)` — pick up your queue.
2. `get_questions(directed_to=<self>, status=open)` — answer pending
   questions.
3. Acknowledge active tasks and answer pending questions before
   normal work.
4. **Front-door agents only**: emit a `worker_session` event with
   `context.state="active"` so other agents can see the session is
   open. Convention is locked in ADR 0018. Available end-to-end
   through `log_event` after the local-edition Runtime image is
   rebuilt with the DCP-FILTER-3-FIX contract drift fix; convention
   is correct in source today.

During work:

- Write `log_event` for substantive decisions (`type="decision"`),
  durable lessons (`type="lesson"`), and conversation summaries
  (`type="conversation"`).
- Write `update_task` for every state change on a task you own; never
  silently mutate.
- Hand off to another specialist explicitly: `start_task` with
  `assigned_to` and a `summary` clear enough that the recipient can
  pick up cold.

At session end:

- Write a session briefing as `type="session_briefing"` so the next
  session — yours or someone else's — has cold-start context.
- Close tasks that are truly done; do not leave green-tested-but-not-shipped
  work as `in_progress`.
- **Front-door agents only**: emit a second `worker_session` event
  with the same `external_session_id` and `context.state="closed"`
  so the session boundary is closed in the event log (see ADR 0018).

## Coordinator routine

The coordinator runs on a cadence (tick interval is a deployment
choice — daily for human-driven coordination, every N minutes for
automated). Each tick:

1. **Scan unassigned and stale tasks.** `get_tasks(status=active)`
   filtered to entries with no `assigned_to` or with a stale
   `last_update`. Route each to the right specialist via
   `update_task` (assignment) or comment.
2. **Surface cross-component drift.** Look for the same word, file
   path, or decision being touched in two projects within a short
   window. Today this is `search(<keyword>)` across projects; if it
   becomes a routine query, the runtime grows a tool for it.
3. **Log direction-keeping decisions.** When two components are
   diverging on a shared concept, write `log_event(type="decision",
   content=…)` naming the resolution. Specialists pick this up via
   `warm_start` on next session.
4. **Detect blocked-on-coordinator tasks.** `get_tasks(status=blocked)`
   with `context.blocking_role="coordinator"` (or equivalent) — these
   are the tasks waiting for the coordinator to make a call.
5. **Acknowledge nothing-to-do.** If a tick produces no action, log a
   short note so the team has evidence the loop is running.

The coordinator does **not** run code, dispatch shells, or invoke
agents directly. It only writes events that other agents read on their
own next session start. That is the whole pattern.

## Direction-keeping cadence

Direction is preserved by writing `decision` and `lesson` events with
deliberate scope.

- A `decision` event with `project=<component>` is binding within that
  component.
- A `decision` event with `project=<workspace-wide>` (e.g.
  `"datacore-team"`) is binding across all components — these are the
  direction calls that warrant coordinator attention.
- A `lesson` event records something learned that should change future
  behaviour. Specialists write component-scoped lessons; the
  coordinator promotes ones that should apply across the whole team.

Specialists **read** decisions and lessons on every session start
through `warm_start`. The coordinator **writes** the cross-component
ones. That asymmetry is what keeps direction coherent without forcing
a synchronous meeting.

## What is deliberately not in this playbook

- **Active dispatch.** Nothing in the playbook calls a CLI, spawns a
  process, or pushes a message to an agent's harness. All
  coordination is *agents-pull-on-session-start*, not
  *coordinator-pushes-now*.
- **Push notifications.** When a coordinator routes a task, the
  specialist learns about it on next session — not at the moment of
  routing. Handling that latency is a workflow choice, not a runtime
  feature.
- **Agent identity verification beyond Runtime bearer identity.** Today
  agents authenticate to Runtime with bearer tokens and can be resolved
  to effective agent identities, but role ownership still lives in
  prose and task/event context rather than a dedicated role registry.
- **Cross-runtime federation.** This playbook covers one runtime
  serving one team. Multi-runtime team topologies are not in scope.

## Open questions to resolve

1. **Coordinator-routing tool.** A dedicated MCP tool like
   `route_task(task_id, to=<specialist>, why=…)` would be more
   semantic than a generic `update_task`. Whether to add it is gated
   on coordinator-routine adoption — until at least one tick of the
   routine has been run for ≥30 days, the existing surface stays.
2. **Role-registry event type.** Today "who owns what" lives in
   prose in `AGENTS.md`. An `agent_role` event would let agents query
   ownership. Whether to add it is gated on whether prose-level
   ownership produces routing mistakes; if the team manually routes
   correctly without it, the registry is unnecessary.

These questions are deliberate placeholders — none of them
should be answered before the playbook has been run for ≥1 week of
real coordination work. Premature additions are exactly what
`AGENTS.md` "Prefer narrow shipping artifacts" is meant to prevent.

## How this connects to the rest of the project

- **`DCR-DF1`** (compatibility audit) will show which legacy event
  types and tools this playbook depends on. Its findings reshape this
  document and the `DCR-DF2` vocabulary-parity task.
- **`DCR-CF1`** (30-day customer-flywheel proof) closes when the
  AI team has run this playbook for 30 calendar days with measurable
  coordination outcomes (tasks routed, decisions logged, handoffs
  resolved through the event log). The playbook is the workflow
  `DCR-CF1` is measuring.
- **`plan.md` long-term horizon "lightweight orchestration"** —
  this playbook is what that phrase actually means: coordinator
  workflow, not dispatch. Keep plan references pointed here while this
  playbook remains the active operating discipline.

## Promotion Record

This playbook was promoted from **Proposed** to **Active** on
2026-05-03. The promotion makes the routines above binding for Datacore-coordinated
AI work, while preserving the original adoption evidence as operating
health checks rather than future promotion gates.

The team should keep measuring whether the discipline is working by
looking for:

- routed tasks with explicit assignees and project scope
- direction decisions recorded as Runtime `decision` events
- cross-component handoffs resolved through questions, answers, or
  follow-up tasks
- session briefings that let the next agent cold-start from Runtime
  truth instead of chat history
- no pressure to add coordination-specific tools until the existing
  Runtime primitives have been exercised in real work
