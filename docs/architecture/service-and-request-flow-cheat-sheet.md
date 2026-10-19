# Datacore Service and Request-Flow Cheat Sheet

Last updated: 2026-05-09

## Purpose

This is a one-page developer cheat sheet for quickly answering:

- what each Datacore service is for
- how a typical request flows through the product
- where a code change most likely belongs
- which architectural mistakes to avoid

Use this as a fast orientation aid. For binding authority, use:

- `plan.md`
- `docs/architecture/component-interaction-model.md`
- accepted ADRs under `docs/decisions/`

## The shortest useful mental model

- **Runtime owns truth**
- **Coordinator moves work**
- **Gateway governs model egress**
- **Packages hold shared cross-service code**
- **Coordinator and Gateway do not call each other directly**

## Service-by-service mental model

### Runtime — data plane / system of record

Runtime is the only authoritative source of product truth.

Owns:

- canonical state
- lifecycle truth and enforcement
- task and planning-ledger records
- identities and Runtime-backed auth resolution
- published contracts and route ownership
- authoritative read/write behavior

Use Runtime when the change is about:

- what is true
- what is allowed
- what must be stored durably
- what users or other services should read as canonical state

Quick rule:

> If there must be one official answer, it belongs in Runtime.

### Coordinator — workflow plane

Coordinator is the service that wakes runnable work and pushes it forward.

Owns:

- polling for runnable work
- claiming and releasing work leases
- dispatch and executor/profile routing
- observe / retry / escalation behavior
- worker execution flow that follows Runtime truth

Use Coordinator when the change is about:

- how work gets picked up
- how execution is routed
- how retries, observation, or escalation happen

Quick rule:

> If Runtime already knows the truth and you are changing how the system acts on it, it belongs in Coordinator.

### Gateway — control / governance plane

Gateway is the behind-the-scenes governance layer for model/provider access.

Owns:

- provider adapters
- model egress mediation
- allow/deny policy behavior
- governed usage handling
- audit/usage emission through Runtime

Use Gateway when the change is about:

- controlling outbound model/provider access
- provider-specific integration behavior
- governance and usage policy around model egress

Quick rule:

> If the problem is model/provider governance, it belongs in Gateway.

### Packages — shared cross-service code

`packages/*` is where reusable cross-service code belongs.

Owns:

- shared contracts
- shared clients
- shared vocabularies/enums
- diagnostics and test support
- reusable boundary-safe helpers

Quick rule:

> If more than one service needs it and it is not owned by one service's internal implementation, move it to a package.

## Request-flow mental model

Typical product flow:

1. **Front door talks to Runtime**
   - usually MCP via Runtime; HTTP is the admin/integration fallback
2. **Runtime records truth**
   - validates input, resolves identity, persists authoritative state
3. **Runtime exposes runnable work**
   - tasks or lifecycle state become eligible for execution
4. **Coordinator claims and dispatches work**
   - polls, claims, routes, and starts execution
5. **Workers/executors do the work**
   - execution happens through Coordinator-owned dispatch paths
6. **Gateway governs model egress when needed**
   - mediates provider access and emits governed usage/audit behavior through Runtime
7. **Runtime validates and persists the outcome**
   - accepts or rejects resulting state transitions
8. **Front door reads back Runtime truth**
   - status, blockers, evidence, and history come from Runtime

Shortest version:

> ask -> record -> claim -> execute -> validate -> read back

## Developer decision guide

### Put the change in Runtime when it affects:

- canonical state
- lifecycle rules or enforcement
- durable records
- public contracts/endpoints
- identity/auth truth
- official read surfaces
- task completion/readiness rules

### Put the change in Coordinator when it affects:

- polling
- claim/release consumption
- dispatch logic
- executor profiles/adapters
- retry/backoff/escalation
- execution observation

### Put the change in Gateway when it affects:

- provider adapters
- outbound model access control
- allow/deny behavior
- governance policies for model usage
- model-usage audit metadata

### Put the change in `packages/*` when it affects:

- shared schemas/contracts
- shared service clients
- cross-service vocabulary
- common diagnostics or test support

## Anti-pattern checklist

Avoid these mistakes:

- treating Coordinator as a second source of truth
- treating Gateway as the main AI-client front door
- allowing Coordinator and Gateway to call each other directly
- storing canonical lifecycle meaning outside Runtime
- hardcoding public contract paths outside owned contract surfaces
- putting reusable cross-service logic in the wrong service
- putting too much reusable logic into root shell scripts

## Fast PR review questions

Before coding or reviewing, ask:

1. Who owns the truth for this change?
2. Is this changing truth, motion, or governance?
3. Am I creating a second source of truth?
4. Should this live in a shared package instead?
5. Does this preserve Runtime-first boundaries?

## Related authority docs

- `README.md`
- `plan.md`
- `docs/documentation-map.md`
- `docs/architecture/component-interaction-model.md`
- `docs/architecture/human-to-ai-team-execution-flow.md`
- `docs/architecture/use-case-lifecycle-operations-flow.md`
- `docs/decisions/`
