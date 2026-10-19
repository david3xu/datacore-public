# ADR 0013 — Gateway Client-Entry Posture for AI Tools

- **Status**: Accepted
- **Date**: 2026-04-28
- **Supersedes**: none

## Context

Datacore Platform now has three components with distinct roles:

- Runtime is the shared memory/task/audit system of record.
- Coordinator is the workflow plane behind Runtime.
- Gateway is the governance/control plane for model egress.

User-facing discussion has repeatedly drifted toward treating Gateway
as if it might already be the normal entry point for AI tools such as
Claude Code, Codex, Gemini CLI, VS Code, or Cursor.

That is not yet supported truth.

What is currently true:

- Runtime already has the first real MCP/client connection path.
- The documented human model is "one front-door AI client -> Runtime".
- Gateway Slice 1 exists, but the Runtime + Gateway support row is not
  yet promoted.
- No client-specific Gateway wrapper/facade has been proven as a normal
  operator path.

Without an explicit decision, operators can easily misread "Gateway
governs model traffic" as "Gateway is where users should point their AI
tools first."

## Decision

Gateway remains a **behind-the-scenes governance layer**, not a
supported human-facing or AI-client-facing front door, for the current
Datacore product phase.

### Supported posture now

- The normal human/client entry remains:

```text
Human -> chosen front-door AI client -> Datacore Runtime
```

- Coordinator operates behind Runtime on shared task state.
- Gateway operates behind Runtime when governed model egress is needed.

### Not supported now

Datacore does **not** currently claim any of the following as supported
Gateway entry paths:

- Claude Code -> Gateway as the primary MCP endpoint
- Codex -> Gateway as the primary MCP endpoint
- Gemini CLI -> Gateway as the primary MCP endpoint
- VS Code / Cursor -> Gateway as the primary MCP endpoint
- a generic "all AI tools should point at Gateway first" posture

### Deferred work

The first client-facing Gateway wrapper/facade is deferred until all of
the following are true:

1. the Runtime + Gateway support row is genuinely supportable rather
   than merely local/provisional
2. one concrete target client is chosen
3. the wrapper/facade solves a real operator problem that Runtime-first
   entry does not already solve
4. one proof path exists for that exact client and wrapper

Until those conditions are met, Gateway stays an operator-managed
control-plane component behind the Runtime-first entry model.

## Why this shape

### Chosen because

- It matches the current implemented product truth.
- It prevents users from confusing governance with the primary entry
  surface.
- It keeps the first support story narrow: Runtime first, Coordinator
  behind it, Gateway optional behind both.
- It avoids creating a fake "client-facing Gateway" promise before a
  wrapper/facade and support row actually exist.

### Rejected now

- **Gateway as the default front door for all clients.** Rejected
  because neither product proof nor client-specific operator guidance
  exists yet.
- **Simultaneous Runtime-first and Gateway-first support claims.**
  Rejected because that would blur the operator story and overstate what
  the platform actually supports today.
- **Immediate wrapper/facade task creation without a chosen client.**
  Rejected as speculative feature-surface expansion.

## Consequences

### Positive

- Operators get a clear answer: connect AI tools to Runtime, not to
  Gateway, unless a future client-specific path is explicitly shipped.
- The docs can describe Gateway honestly as governance/control-plane
  infrastructure.
- The product keeps one stable mental model for AI-client entry while
  Gateway matures.

### Negative

- Users who want a single governed client-facing endpoint do not get it
  yet.
- Gateway adoption remains an operator/infrastructure step rather than a
  direct user setup story.

## Review triggers

Revisit this ADR if:

- the Runtime + Gateway compatibility row becomes supported
- a concrete client-facing Gateway wrapper/facade earns proof
- customer demand makes a governed first-hop entry surface load-bearing
- the platform intentionally moves from Runtime-first entry to a
  Gateway-fronted topology
