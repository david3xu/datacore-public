# Datacore Component Interaction Model

Last updated: 2026-06-13

## Purpose

This is the locked-down outer interaction model for Datacore.

It defines:

- who talks to what
- which boundaries are contractual
- which flows are product-level invariants
- which role belongs to front doors versus workers

It does not freeze inner service implementation details.

## Outer Interaction Diagram

```mermaid
flowchart LR
    Human[Human User]
    Tool[Front Door AI Tool<br/>Claude Desktop / Claude Code]
    Runtime[Datacore Runtime<br/>system of record]
    Coordinator[Datacore Coordinator<br/>workflow plane]
    Worker[Worker CLI / Model Role<br/>Codex / Copilot / others]
    Gateway[Datacore Gateway<br/>egress governance]
    Provider[External Model Provider]
    Operator[Operator]

    Human --> Tool
    Tool -->|MCP / HTTP| Runtime
    Runtime -->|read runnable work / claim / update via published contract| Coordinator
    Coordinator -->|wake / dispatch / resume contract| Worker
    Worker -->|provider-bound calls| Gateway
    Gateway -->|governed upstream call| Provider
    Gateway -->|audit + governance events| Runtime
    Worker -->|task closure / events| Runtime
    Operator -->|compose / admin / proofs| Runtime
    Operator -->|compose / admin / proofs| Coordinator
    Operator -->|compose / admin / proofs| Gateway
```

## Locked Boundaries

These are product-level boundaries and should stay stable unless a plan
change or ADR says otherwise:

- Human interacts with a front-door AI tool, not directly with
  Datacore internals.
- Front-door AI tools and worker CLIs are different roles.
- AI tools connect to Datacore primarily through MCP; HTTP remains the
  admin and integration fallback.
- Runtime is the system of record for memory, task state, audit, and
  search.
- Coordinator is a Runtime client. It does not become a second source
  of truth.
- Coordinator is the service that wakes or resumes workers from Runtime
  task state.
- Gateway is a Runtime client. It does not replace Runtime as the audit
  store.
- Coordinator and Gateway do not call each other directly.
- Worker outcomes and governance evidence are written back to Runtime.

## Flexible Inner Areas

These areas should remain implementation-flexible:

- Runtime internal handler/service/adapter decomposition
- Coordinator polling loop structure and executor internals
- deploy-mode adapters such as `deploy/host-worker-bridge/`, which may be invoked by Coordinator executor profiles without becoming service planes
- Gateway policy engine/module layout
- script layout, helper naming, and internal package boundaries

## Contract Surfaces

The load-bearing surfaces across components are:

- Runtime HTTP contracts
- Runtime MCP contracts
- shared event vocabulary and event schemas
- compatibility manifests and proof scripts
- deploy-adapter contracts such as the host worker bridge dispatch and health schemas
- accepted ADRs for identity, audit, topology, and compatibility

## Current-State Caveat

This diagram shows the intended stable interaction model, not a claim
that every support row is already fully closed.

Today:

- `datacore-platform` is the live MCP-facing system; the legacy
  AI-team office at `~/Developer/datacore` is retired
- Claude Desktop / Claude Code as front doors is the intended product
  model, but the full “natural language -> automatic worker wake”
  surface is not yet fully productized
- Runtime release head in this repo is **`0.1.65`** (2026-06-13, Wave-1
  lifecycle correctness: evidence defaults, structured handoff, opt-in
  review auto-dispatch, rework iteration limit).
- Runtime + Gateway compatibility row is **`supported`** at externally
  tagged **`v0.1.14`** (`GET /api/v1/auth/resolve` shipped in
  `v0.1.3`, 2026-04-29; the `0.1.10`–`0.1.14` window externally tagged
  2026-05-31). In-tree head advances ahead of promoted support rows.
- full-platform support still depends on remaining proof gates
