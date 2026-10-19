# Datacore Use Case — Lifecycle And Operations Flow

Last updated: 2026-04-29

## Purpose

This document defines the load-bearing software-team workflow for
Datacore.

It answers the practical architecture question:

**How do Claude Desktop or Claude Code, Runtime, Coordinator, Gateway,
and worker CLIs cooperate across a real software lifecycle?**

The goal is to keep the responsibilities explicit instead of leaving
them implicit in chat behavior.

## The software-team model

Datacore should feel like a real software team:

- the human talks to one front door
- the front door works over shared team state
- the platform wakes the right worker when action is needed
- lifecycle phases stay explicit and reviewable
- governance stays behind the scenes unless provider control is needed

Two role families matter:

- **front doors**:
  Claude Desktop, Claude Code, or another chosen MCP client
- **workers**:
  execution roles such as `codex-worker@gpt-6-luna` or
  `codex-review@gpt-6-luna`

Those roles are not the same. Front doors collaborate with the human.
Workers execute routed work behind Datacore.

## Lifecycle shape

The current Datacore lifecycle vocabulary is the 7-phase loop already
implemented in Runtime and Coordinator:

```text
problem -> research -> design -> implementation
  -> review -> rework -> completed
```

The broader product target may later add richer decision or lesson
stages, but the current managed lifecycle is the 7-phase loop above.

## Boundary model

### Front door

The front door is where the human talks.

Examples:

- Claude Desktop
- Claude Code

The front door should:

- understand the human request
- read/write Datacore state through Runtime
- create or update lifecycle tasks
- present progress, review outcomes, and next actions back to the human

The front door should not:

- become the long-term system of record
- replace Coordinator as the worker orchestration engine
- redefine lifecycle truth outside Runtime

### Runtime

Runtime is the system of record.

It owns:

- tasks
- lifecycle phase
- completion evidence
- memory
- facts
- questions
- worker registry / live presence read surfaces
- audit and event history

If the front door, Coordinator, and workers disagree, Runtime is the
truth surface they reconcile against.

### Coordinator

Coordinator is the workflow plane.

It owns:

- polling Runtime for runnable work
- claiming work atomically
- selecting the correct executor profile
- waking the worker CLI
- retry / timeout / escalation behavior
- writing coordination evidence back to Runtime

This is the service that should make “wake the implementer”, “send this
to review”, or “continue the refactor” actually happen in the worker
layer.

### Workers

Workers are execution roles, not the source of truth.

Examples of worker identities are `codex-worker@gpt-6-luna` and
`claude-worker@sonnet`. They identify execution roles, not wrapper commands.
The current hosted dcp2 roster is defined in
[`infra/hosted/dcp2-worker-fleet.json`](../../infra/hosted/dcp2-worker-fleet.json).

Workers do the job they were routed to do, then write progress or
result evidence back to Runtime.

They may become `live` when launched, but they do not own lifecycle
state.

### Gateway

Gateway is the governance/control plane.

It is not the lifecycle manager and not the human front door.

It owns:

- governed provider/model access
- policy checks
- usage / governance event recording
- provider-side control when outbound model traffic needs attribution
  or enforcement

## Main lifecycle workflow

```mermaid
sequenceDiagram
    participant H as Human
    participant F as Front Door<br/>Claude Desktop / Claude Code
    participant R as Runtime<br/>system of record
    participant C as Coordinator<br/>workflow plane
    participant W as Worker CLI<br/>Codex / Copilot
    participant G as Gateway<br/>governance plane

    H->>F: Continue feature / create task / request review
    F->>R: Read context, search history, create or update lifecycle task
    R-->>F: Shared state, phase, prior evidence, worker visibility
    Note over F,R: Front door reasons with Runtime state, not local chat memory alone

    C->>R: Poll runnable tasks
    R-->>C: Claimable task + lifecycle context
    C->>R: Claim task lease
    R-->>C: Lease granted
    C->>W: Wake matched worker profile
    Note over C,W: Coordinator decides who acts next

    W->>R: Write progress, evidence, completion, review outcome
    R-->>F: Updated lifecycle truth

    opt governed provider usage
        W->>G: Outbound provider/model call
        G->>R: Governance / usage events
    end

    F-->>H: Present new state, next step, or review result
```

## Practical human interpretation

A human should be able to say:

- “continue the feature”
- “wake the implementer”
- “send this to review”
- “what worker is active now?”

And the intended product behavior is:

- the front door translates that into Runtime state changes
- Coordinator wakes the right worker
- the worker writes results back to Runtime
- the front door reports the updated lifecycle state

So from the human point of view, Datacore behaves like a software-team
manager behind the chosen AI front door.

## What each part must answer

- **Front door**:
  what is the human asking for right now?
- **Runtime**:
  what is the current lifecycle truth?
- **Coordinator**:
  who should act next, and how do we wake them safely?
- **Worker**:
  what concrete execution or review result do I produce?
- **Gateway**:
  if external provider access happens, was it allowed and recorded?

## Locked expectations

- Front doors may initiate lifecycle work, but Runtime owns lifecycle
  truth.
- Coordinator may wake and route workers, but it does not become a
  second task database.
- Workers execute; they do not define truth.
- Gateway governs egress; it does not become the workflow engine.
- Human-facing tools should feel like one entry, not three internal
  services.

## Current implementation reality

What is already real:

- Runtime carries the 7-phase lifecycle vocabulary, linkage fields, and
  completion-evidence gate.
- Coordinator routes by phase and target agent, then wakes CLI workers
  through executor profiles.
- Runtime exposes worker discovery through MCP `get_workers` with
  explicit `registered` vs `live` semantics.
- Gateway can remain behind the scenes while Runtime + Coordinator run
  the lifecycle flow.

What is not fully closed yet:

- a Datacore-owned high-level front-door surface that turns natural
  prompts like “wake the reviewer” directly into a complete
  Coordinator wake/route action without relying on operator convention
- broader resumed worker continuity beyond the current Codex-only proof
- richer approval/reviewer workflow beyond the current phase-based loop
