# Datacore Code Map

Last updated: 2026-06-13

## Purpose

This note is a practical source-tree guide for engineers who need to map
Datacore architecture onto the actual code.

Use it to answer three questions quickly:

1. where does each product responsibility live?
2. which files are the main entrypoints?
3. where should I start debugging a specific class of issue?

This note is a navigation aid. It does **not** replace:

- `plan.md` for cross-component sequencing and current status
- `docs/architecture/component-interaction-model.md` for product
  boundaries and interaction rules
- accepted ADRs in `docs/decisions/` for binding contract decisions

## Product model in one screen

Datacore is one product with three internal services:

- `services/runtime/` — data plane and system of record
- `services/coordinator/` — workflow plane for polling, claiming,
  dispatching, and observing work
- `services/gateway/` — control plane for governed model egress

Boundary rules that matter when reading code:

- Runtime owns truth for memory, task state, audit, search, and planning.
- Coordinator and Gateway are Runtime clients.
- Coordinator and Gateway do not call each other directly.
- Shared contracts and reusable cross-service code belong in
  `packages/*`, not ad hoc service-local copies.

## Read-first files

If you are new to the codebase, start here:

1. `README.md`
2. `plan.md`
3. `docs/architecture/component-interaction-model.md`
4. `services/runtime/src/app/runtime.ts`
5. `services/runtime/src/platform/contracts/endpoints.ts`
6. `services/runtime/src/app/server.ts`
7. `services/coordinator/src/app/runtime.ts`
8. `services/gateway/src/gateway/runtime.ts`
9. `packages/runtime-contracts/runtime-http-paths.ts`
10. `packages/runtime-client/index.ts`

## Runtime code map

Runtime is the product spine and the only system of record.

### Main entrypoints

- `services/runtime/src/index.ts` — process entry; selects CLI vs server
  startup
- `services/runtime/src/app/server.ts` — HTTP server startup and shutdown
- `services/runtime/src/app/runtime.ts` — main composition root for
  Runtime services and adapters

### Main directories

- `services/runtime/src/features/` — product behavior owned by Runtime
- `services/runtime/src/platform/` — contracts, identity, logging,
  config, validation, event vocabulary
- `services/runtime/src/transport/` — HTTP, CLI, and other delivery
  surfaces
- `services/runtime/src/adapters/` — storage and search backend adapters
- `services/runtime/src/admin/` — admin/release/diagnostic support

### Core feature areas

- `services/runtime/src/features/tasks/` — task lifecycle truth,
  actions, review, team state, claims-related behavior
- `services/runtime/src/features/shared/value-readers.ts` — shared
  context-field readers (`readOptionalString`, `readOptionalStringArray`)
  used across task, worker, and planning-ledger projection paths
- `services/runtime/src/features/memory/` — memory capture, reads,
  relevance projection integration
- `services/runtime/src/features/planning-ledgers/` — planning ledger
  lifecycle and revisions
- `services/runtime/src/features/context/` — context records
- `services/runtime/src/features/facts/` — fact storage and related
  flows
- `services/runtime/src/features/questions/` — questions and follow-up
  state
- `services/runtime/src/features/workers/` — worker registry/presence
- `services/runtime/src/features/workers/sessions/` — worker session
  state
- `services/runtime/src/features/front-door/` — front-door-specific
  actions, briefing, and ledger-task helpers
- `services/runtime/src/features/templates/` — workflow template loading
  and application

### Route authority

- `services/runtime/src/platform/contracts/endpoints.ts` — single source
  of truth for Runtime HTTP endpoint paths and route classification
- `packages/runtime-contracts/runtime-http-paths.ts` — shared exported
  HTTP path constants used across the monorepo
- `packages/runtime-contracts/runtime-mcp.ts` — shared Runtime MCP
  contract surface

## Coordinator code map

Coordinator is the workflow engine that consumes Runtime truth and turns
runnable work into worker execution.

### Main entrypoints

- `services/coordinator/src/index.ts` — process entry
- `services/coordinator/src/app/runtime.ts` — main app wiring, Runtime
  client creation, executor profile loading, poller startup, readiness
  setup

### Main directories

- `services/coordinator/src/poller/` — poll loop for runnable work
- `services/coordinator/src/claimer/` — atomic claim/release behavior
- `services/coordinator/src/router/` — task-to-executor routing
- `services/coordinator/src/executor/` — executor profiles and CLI
  execution
- `services/coordinator/src/audit/` — coordination audit emission and
  execution observation
- `services/coordinator/src/runtime/` — Runtime integration layer
- `services/coordinator/src/features/dispatch/` — dispatch logic,
  filters, retry state
- `services/coordinator/src/features/memory-compression/` — background
  scheduling for compression work derived from Runtime state
- `services/coordinator/src/features/worker-sessions/` — worker session
  selection logic
- `services/coordinator/src/http/` — HTTP admin/readiness surface
- `services/coordinator/src/health/` — readiness checks
- `services/coordinator/src/config/` — environment/config parsing
- `services/coordinator/src/admin/` — cutover/admin utilities

### What the composition root tells you

`services/coordinator/src/app/runtime.ts` is the fastest way to
understand Coordinator. It wires together:

- `RuntimeClient`
- executor profile loading and capability projection publication
- `TaskRouter`
- `CliExecutor`
- `TaskClaimer`
- audit emitter/observer
- retry-state reader
- worker-session selector
- `TaskPoller`
- readiness and HTTP health endpoints

## Gateway code map

Gateway is the controlled provider-egress layer. It enforces policy,
resolves caller identity through Runtime, calls upstream providers, and
writes governance/audit evidence back to Runtime.

### Main entrypoints

- `services/gateway/src/index.ts` — process entry
- `services/gateway/src/gateway/runtime.ts` — main app wiring and server
  startup

### Main directories

- `services/gateway/src/gateway/` — core request orchestration
- `services/gateway/src/policy/` — policy documents and policy engine
- `services/gateway/src/provider/` — provider adapter contract and
  implementations
- `services/gateway/src/auth/` — Runtime-backed identity resolution and
  cache
- `services/gateway/src/audit/` — audit/event emission back to Runtime
- `services/gateway/src/runtime/` — Runtime integration layer
- `services/gateway/src/http/` — HTTP server and handlers
- `services/gateway/src/health/` — readiness/health checks
- `services/gateway/src/config/` — environment/config parsing
- `services/gateway/src/platform/` — service-local platform helpers

### What the composition root tells you

`services/gateway/src/gateway/runtime.ts` is the fastest way to
understand Gateway. It wires together:

- `RuntimeClient`
- `GatewayPolicyEngine`
- provider adapter selection
- `RuntimeIdentityCache`
- `GatewayAuditEmitter`
- `GatewayService`
- health and HTTP server startup

## Shared packages map

These packages are the main cross-service surfaces.

### Contract and client packages

- `packages/runtime-contracts/` — Runtime wire contracts, HTTP path
  exports, MCP surface exports, capability projection types
- `packages/runtime-client/` — shared Runtime client consumed by
  Coordinator and Gateway
- `packages/platform-contracts/` — shared auth and audit-event contract
  assets
- `packages/lifecycle-vocabulary/` — shared lifecycle enums and
  vocabulary

### Support/tooling packages

- `packages/platform-test-support/` — shared test helpers and mock
  Runtime support
- `packages/operator-diagnostics/` — root install/docs/health/bootstrap/
  diagnostic/cutover automation
- `packages/memory-tools/` — memory capture/compression helpers and
  tooling
- `packages/worker-runtime/` — host-worker bridge shared runtime:
  `runtime-http.ts`, `task-events.ts`, `handoff-orchestrator.ts`; reads
  legacy handoff summary fields for compatibility
- `packages/observability/` — worker observability helpers:
  `litellm-cost-middleware.ts` (handoff injection), `dashboard-graph-contract.ts`
- `packages/script-boundary-guards/` — guards around script/package
  boundaries

## Where to debug specific problems

Use this as a fast routing table.

| Problem | Start here |
| --- | --- |
| Task not appearing, wrong state, review/closure issue | `services/runtime/src/features/tasks/` |
| Front-door action or briefing issue | `services/runtime/src/features/front-door/` |
| Planning ledger issue | `services/runtime/src/features/planning-ledgers/` |
| Memory/search issue | `services/runtime/src/features/memory/`, `services/runtime/src/adapters/` |
| HTTP or MCP route mismatch | `services/runtime/src/platform/contracts/endpoints.ts`, `services/runtime/src/transport/http/` |
| Coordinator not picking up work | `services/coordinator/src/poller/`, `services/coordinator/src/claimer/`, `services/coordinator/src/runtime/` |
| Wrong worker/executor chosen | `services/coordinator/src/router/`, `services/coordinator/src/executor/` |
| Gateway rejecting requests or provider call issue | `services/gateway/src/policy/`, `services/gateway/src/provider/`, `services/gateway/src/auth/`, `services/gateway/src/gateway/` |
| Cross-service contract drift | `packages/runtime-contracts/`, `packages/runtime-client/`, `packages/platform-contracts/` |

## Repo-root operator surfaces

When the problem is not in service logic but in platform execution,
bootstrap, or proof lanes, start at the repo root:

- `docker-compose.yml` — supported topology entrypoint
- `scripts/bootstrap-platform.sh` — supported bootstrap path
- `scripts/product-health.sh` — product health/release-readiness gate
- `scripts/check-docs.sh` — docs guard
- `scripts/front-door-proof.sh` — front-door workflow proof
- `scripts/full-platform-proof.sh` — staged three-service proof

## Fast verification commands

Use the narrowest relevant command first:

- Root install: `bun run install:workspace`
- Package lane: `bun run test:packages`
- Runtime static gate: `cd services/runtime && bun run check`
- Runtime DB-backed gate: `cd services/runtime && DATACORE_TEST_DATABASE_URL=... bun run check:db`
- Coordinator gate: `cd services/coordinator && bun run check`
- Gateway gate: `cd services/gateway && bun run check`
- Product gate: `bash scripts/product-health.sh --quick`

## Current-state caveat

This repo is the supported staging-shell source path and operator root,
but it is still a staging shell rather than the final live `datacore`
cutover.

That means:

- imported `services/*` are the supported implementation path here
- Runtime is the current truth anchor
- support claims still depend on compatibility manifests and proof gates
- `plan.md` remains the authority for current status
