# Datacore Platform Usage Flow

Last updated: 2026-04-29

## Purpose

This document answers the high-level product question:

**How does a human actually use Datacore without needing to think about
its internal services?**

The short answer is:

- the human talks to one front-door AI tool
- that front door works against Datacore Runtime
- Coordinator wakes and routes workers behind Runtime
- Gateway governs provider/model traffic when policy control is needed

Datacore is therefore not the chat UI itself. It is the operating layer
behind the chosen AI front door.

## The product in one sentence

Datacore is one product with three internal services and one user-facing
entry at a time.

The intended mental model is:

- **front doors**: Claude Desktop, Claude Code, and later other MCP
  clients
- **system of record**: Runtime
- **workflow plane**: Coordinator
- **governance plane**: Gateway
- **workers**: CLI/model roles that Coordinator wakes to do execution
  work

## The outer interaction model

```text
Human
  |
  v
Front Door AI Tool
(Claude Desktop / Claude Code)
  |
  v
Datacore Runtime
  |- tasks
  |- lifecycle phase
  |- memory
  |- facts / questions
  |- audit history
  |- worker registry
  |
  +--> Datacore Coordinator
  |      |- polls runnable work
  |      |- claims tasks
  |      |- wakes / routes workers
  |      |- writes execution evidence back to Runtime
  |
  +--> Datacore Gateway
         |- enforces provider policy
         |- governs model egress
         |- records usage / governance events back to Runtime
```

The human should experience one team-facing entry, not three separate
service consoles.

## Role boundaries

### Front door

The front door is where the human talks.

Examples:

- Claude Desktop
- Claude Code

The front door should:

- understand the user's request
- read and write shared Datacore state through Runtime
- create or update lifecycle tasks
- use Runtime-owned read surfaces such as `front_door_briefing` and
  `front_door_next_action_of` to explain what is happening and what
  should happen next
- present progress, next steps, and review outcomes back to the user

The front door should not:

- become a second task database
- replace Coordinator as the worker orchestration engine
- replace Gateway as the governance layer

### Runtime

Runtime is the platform truth surface.

It owns:

- lifecycle task state
- phase transitions
- completion evidence
- memory and search
- facts and questions
- audit and event history
- worker registration and live-presence read surfaces

If the front door, a worker, and Coordinator disagree, Runtime is the
place they reconcile against.

### Coordinator

Coordinator is the workflow plane.

It owns:

- polling Runtime for runnable work
- claiming work atomically
- matching work to the correct worker profile
- waking, resuming, or rerouting worker CLIs
- timeout, retry, escalation, and lease behavior
- writing coordination evidence back to Runtime

Coordinator is what should make these requests real:

- "wake the implementer"
- "send this to review"
- "continue the refactor"

### Workers

Workers are execution roles, not the source of truth.

Examples:

- `codex-worker@gpt-6.1-sol`
- `codex-worker@gpt-6-luna`
- `codex-review@gpt-6.1-sol`
- `codex-review@gpt-6-luna`

Workers do the assigned job, then write evidence back to Runtime.

Workers are not the human entry surface and should not own lifecycle
state.

### Gateway

Gateway is the governance plane.

It is not the lifecycle manager and not the human front door.

It owns:

- governed provider/model access
- policy checks
- identity resolution for outbound calls
- usage and governance event recording

Gateway matters when Datacore needs attributed, policy-controlled model
egress. It should stay behind the scenes for normal team interaction.

## Typical human experience

From the human point of view, the normal usage model should feel like
this:

1. Open Claude Desktop or Claude Code.
2. Ask for work to continue, review, or delegate.
3. The front door reads Datacore state from Runtime.
4. For a task-specific next-step question, the front door can read
   `front_door_next_action_of` to see Runtime-backed recommended next
   actor/action plus allowed and blocked actions. When Runtime can
   identify the current failure owner, that same read also includes a
   `workflow_failure_summary` explaining whether the blocker is owned by
   Runtime lifecycle truth or Coordinator dispatch/routing evidence.
5. If work should be routed, Coordinator wakes the right worker.
6. If provider calls need governance, Gateway controls and records them.
7. The front door reports the updated lifecycle state back to the human.

So the human sees one AI teammate surface, while Datacore runs the
shared software-team machinery behind it.

## Lifecycle workflow

The authoritative lifecycle workflow note is
[docs/architecture/use-case-lifecycle-operations-flow.md](architecture/use-case-lifecycle-operations-flow.md).

That document defines the real software-team sequence:

- human request at the front door
- Runtime as lifecycle truth
- Coordinator waking and routing workers
- workers writing evidence back to Runtime
- Gateway governing provider usage when needed

The current managed lifecycle loop is:

```text
problem -> research -> design -> implementation
  -> review -> rework -> completed
```

## Current support reality

This document describes the intended stable usage model, not a claim
that every product surface is equally mature today.

Current reality remains:

- `datacore-platform` is the live MCP-facing system; the legacy
  AI-team office at `~/Developer/datacore` is retired
- Runtime is the current truth anchor
- Coordinator is real and running, but the natural-language
  "front door -> automatic wake the right worker" product surface still
  needs more closure
- Gateway is real and running, but remains a behind-the-scenes
  governance layer rather than the user entry path

## What the user should not need to care about

The user should not need to know:

- which internal port Runtime is on
- whether Coordinator used lease, resume, or retry logic
- which internal service Gateway used for a provider policy check

Those are product internals. What the user should care about is:

- what is the current task state?
- what phase are we in?
- who is working now?
- what happened last?
- what should happen next?

## Read next

- [docs/architecture/use-case-lifecycle-operations-flow.md](architecture/use-case-lifecycle-operations-flow.md)
- [docs/architecture/component-interaction-model.md](architecture/component-interaction-model.md)
- [docs/operations/install-to-usage-guide.md](operations/install-to-usage-guide.md)
- [docs/ai-client-support-matrix.md](ai-client-support-matrix.md)
