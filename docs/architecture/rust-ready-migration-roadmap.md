# Rust-Ready Migration Roadmap

Last updated: 2026-06-24

## Purpose

This roadmap defines how Datacore should become Rust-ready without pausing product delivery for a full rewrite.

The goal is not "rewrite Datacore in Rust." The goal is:

> Design Datacore now so Rust can own production AI-infrastructure hot paths later without changing user-facing APIs, Runtime truth, or the product model.

The migration should also be treated as a **structured audit and refactor program**. Every Rust-ready boundary is a chance to inspect Datacore's current contracts, coupling, ownership, error handling, observability, and support posture before any component is rewritten.

## Strategic position

Rust is increasingly credible for production AI infrastructure where latency, memory safety, concurrency, predictable deployment, and cost control matter. LiteLLM's Rust gateway direction, Hugging Face Tokenizers, Qdrant, and Candle all support the broader pattern:

- Python remains strong for research, experimentation, and user-facing ML APIs.
- TypeScript remains strong for product velocity, VS Code extension work, and web/control surfaces.
- Rust is becoming a preferred substrate for gateways, routing, tokenization, indexing, replay, serving, and other infrastructure hot paths.

For Datacore, the right target is a hybrid architecture:

> TypeScript for product iteration and UI/control surfaces; Rust for contract-bounded infrastructure engines and hot-path services.

## Guiding principles

1. **Contract-first, language-flexible.** Public HTTP, MCP, event, task, audit, and evidence contracts must remain language-neutral.
2. **Runtime remains the source of truth.** Rust components can accelerate or govern work, but they do not create a competing truth store.
3. **Append-only events are the safest language boundary.** Rust services should consume and emit Runtime-compatible events rather than share TypeScript object internals.
4. **No hidden Bun coupling across service boundaries.** Bun/TypeScript helpers are fine inside a service, but cross-component protocols must be JSON/schema/HTTP/event based.
5. **Rust migration should be staged by boundary, not by file tree.** Replace or add one bounded execution substrate at a time.
6. **User-facing APIs stay stable.** The VS Code extension, front-door clients, and operators should not care whether a component is TypeScript or Rust internally.
7. **ADR before irreversible migration.** Moving a major Runtime, Coordinator, or Gateway responsibility to Rust needs an accepted ADR.
8. **Audit before porting.** A Rust migration slice starts by proving the current behavior, ownership, contracts, and failure modes; code movement comes after the audit.

## Migration as audit and refactor

Rust-readiness is valuable even before any Rust code ships because it forces Datacore to make implicit boundaries explicit.

Each migration candidate should produce an audit record covering:

| Audit area | Question |
| --- | --- |
| Ownership | Which service owns this behavior: Runtime, Coordinator, Gateway, or package? |
| Contract | Is the public input/output schema documented and enforced? |
| State | Is Runtime still the only source of truth? |
| Coupling | Does the behavior depend on TypeScript/Bun internals across a boundary? |
| Evidence | What events, audit records, and task evidence prove this behavior happened? |
| Error model | Are failures explicit, typed, and visible to operators/users? |
| Observability | Can the VS Code extension and product-health surfaces show status without reading logs? |
| Compatibility | What must remain stable for existing clients and future Rust components? |
| Rollback | Can operators return to the TypeScript implementation if the Rust component fails? |

The expected outcome is not only faster infrastructure. It is a cleaner Datacore architecture:

- clearer service ownership
- tighter public contracts
- fewer hidden TypeScript-only dependencies
- better diagnostics and support bundles
- stronger compatibility proofs
- more reliable worker/gateway/memory observability

If an audit finds unclear ownership or unstable contracts, fix that first in TypeScript before porting the behavior to Rust.

## Module exploration guide

Every Rust migration slice should start with a module exploration pass. The purpose is to understand the current Datacore behavior before designing the Rust boundary, so migration does not lose features or introduce contract drift.

Use this exploration order:

1. **Authority docs.** Read `README.md`, `plan.md`, `docs/documentation-map.md`, accepted ADRs under `docs/decisions/`, and the service-local `AGENTS.md` / `CLAUDE.md` files when working inside `services/*`.
2. **Product boundary.** Identify whether the behavior belongs to Runtime, Coordinator, Gateway, `packages/*`, root scripts, or the future VS Code extension.
3. **Public contracts.** Find the HTTP, MCP, JSON Schema, OpenAPI, event, audit, task, and evidence contracts that describe the behavior.
4. **Entrypoints.** Find the service entrypoint and composition root before reading leaf code.
5. **Feature path.** Trace the request path from transport -> app -> feature -> platform/adapters -> storage or external provider.
6. **Tests and proofs.** Find the existing unit, integration, e2e, compatibility, product-health, and proof scripts that guard the behavior.
7. **Observability.** Find the events, audit records, logs, health/readiness checks, and evidence that make the behavior visible to operators and future VS Code UI.
8. **Failure modes.** Identify how the current implementation handles invalid input, auth failure, provider failure, storage failure, stale claims, missing evidence, and degraded mode.
9. **Support status.** Check the compatibility matrix and `plan.md` before claiming any Rust-backed path is supported.

Fast navigation anchors:

| Area | Start here |
| --- | --- |
| Runtime composition | `services/runtime/src/index.ts`, `services/runtime/src/app/server.ts`, `services/runtime/src/app/runtime.ts` |
| Runtime route authority | `services/runtime/src/platform/contracts/endpoints.ts`, `packages/runtime-contracts/runtime-http-paths.ts`, `packages/runtime-contracts/runtime-mcp.ts` |
| Runtime event vocabulary | `services/runtime/src/platform/events/types.ts` |
| Runtime contract validation | `services/runtime/src/platform/contracts/schema-validation.ts` |
| Runtime HTTP OpenAPI | `services/runtime/contracts/http/openapi.yaml` |
| Runtime MCP contracts | `services/runtime/contracts/mcp/*.json` |
| Coordinator composition | `services/coordinator/src/index.ts`, `services/coordinator/src/app/runtime.ts` |
| Gateway composition | `services/gateway/src/index.ts`, `services/gateway/src/gateway/runtime.ts` |
| Shared Runtime client/contracts | `packages/runtime-client/index.ts`, `packages/runtime-contracts/`, `packages/platform-contracts/` |
| Product proof surface | root `scripts/`, `proofs/`, `.github/workflows/`, `docker-compose.yml`, compatibility manifests |

## No-feature-loss and drift-prevention checklist

Before any Rust prototype replaces or shadows TypeScript behavior, create an equivalence checklist for the slice.

Required checklist:

| Check | Requirement |
| --- | --- |
| Contract inventory | List every public contract touched by the behavior and its source-of-truth file. |
| Behavior inventory | List every user/operator-visible behavior the current implementation supports. |
| Event inventory | List Runtime events, audit events, evidence keys, and lifecycle states emitted or consumed. |
| Error inventory | List current error responses, degraded modes, retries, and operator-visible failures. |
| Data inventory | List storage reads/writes, projections, indexes, and derived state. |
| Test inventory | List existing tests/proofs that must pass unchanged. |
| Golden fixtures | Add or identify fixtures that both TypeScript and Rust implementations must satisfy. |
| Shadow comparison | For dual-run phases, compare TypeScript and Rust outputs for the same inputs. |
| Compatibility status | State whether the Rust path is prototype, experimental, shadow-only, supported, or default. |
| Rollback path | Document how to return to the TypeScript implementation without data or contract loss. |

Drift prevention rules:

- Do not duplicate contract definitions in Rust by hand when a generated or schema-backed source exists.
- Do not let Rust emit new event names, lifecycle states, or evidence keys without updating the Runtime source of truth first.
- Do not change VS Code extension behavior to depend on Rust-specific response fields unless those fields are accepted product contracts.
- Do not accept a Rust implementation that passes happy-path tests but loses audit, evidence, degraded-mode, or rollback behavior.
- Do not promote a Rust component if it changes user-facing semantics without an ADR and compatibility evidence.

Equivalence proof should compare:

| Surface | Compare |
| --- | --- |
| API responses | status codes, response shape, validation errors, auth errors |
| Events/evidence | event type, payload shape, source, task linkage, audit metadata |
| State transitions | task/lifecycle status before and after the operation |
| Observability | health/readiness, logs, metrics if present, VS Code-visible status |
| Failure behavior | retries, degraded mode, blocked state, operator message |
| Resource behavior | startup, shutdown, cancellation, timeout, memory/latency where relevant |

The minimum rule:

> A Rust migration slice is not complete until it proves behavioral equivalence or explicitly documents intentional differences through ADR/plan updates.

## Three-level migration model

Rust migration work should be planned and reviewed at three levels. A slice should not jump directly from high-level intent to coding.

```text
Top level:    product architecture and support posture
Middle level: component boundary and executable skeleton
Bottom level: implementation, tests, equivalence, and rollout
```

### Top level - migration design

Purpose: decide whether a capability should become Rust-ready and what product contract must remain stable.

Artifacts:

| Artifact | Content |
| --- | --- |
| ADR or design note | Why Rust is appropriate, what remains TypeScript, and what user-facing behavior must not change |
| Contract inventory | HTTP, MCP, event, audit, task, evidence, OpenAPI, and JSON Schema surfaces affected |
| Ownership map | Runtime, Coordinator, Gateway, packages, extension, scripts, or proof ownership |
| Support posture | prototype, experimental, shadow-only, supported, or default |
| Rollback plan | How operators return to the TypeScript path |

Top-level questions:

1. What problem does the Rust boundary solve?
2. Which service owns the behavior?
3. What contracts must remain stable?
4. What behavior is explicitly out of scope?
5. What support claim is allowed?

Exit criteria:

- Boundary ownership is clear.
- Public contracts are identified.
- Intentional behavior changes, if any, are documented.
- The migration can be implemented without changing the VS Code extension product model.

### Middle level - component skeleton

Purpose: create the Rust-ready execution shape before porting full behavior.

Artifacts:

| Artifact | Content |
| --- | --- |
| Component skeleton | Minimal service/module with health, config, startup/shutdown, and typed contract boundary |
| Generated or validated types | Rust-facing types derived from schemas or explicitly checked against schemas |
| Adapter boundary | How the Rust component reads Runtime truth and writes Runtime-compatible events/evidence |
| Compatibility harness | Fixtures or tests shared with the TypeScript implementation |
| Diagnostics hooks | Version, capability, implementation kind, readiness, and failure visibility |

Middle-level skeleton requirements:

1. Start and stop cleanly.
2. Expose health/readiness where applicable.
3. Load configuration without hidden local assumptions.
4. Accept only contract-shaped input.
5. Emit only Runtime-compatible output.
6. Report typed, visible errors.
7. Support shadow/dual-run comparison where useful.

Exit criteria:

- The skeleton can run without owning product truth.
- The skeleton proves the boundary shape before the full port.
- The TypeScript path remains the default until equivalence is proven.
- Product diagnostics can distinguish TypeScript, Rust, and mixed implementations without changing normal UX.

### Bottom level - coding and equivalence

Purpose: implement behavior inside the agreed boundary and prove no feature loss or drift.

Artifacts:

| Artifact | Content |
| --- | --- |
| Ported implementation | Rust code inside the approved component boundary |
| Golden fixtures | Inputs and expected outputs shared with the TypeScript path |
| Equivalence tests | API, event, evidence, state, error, and observability comparisons |
| Proof command | Script or test lane that validates the migration slice |
| Documentation update | Operator/developer notes only when support posture or usage changes |

Bottom-level coding rules:

1. Implement one behavior slice at a time.
2. Keep TypeScript and Rust outputs comparable for the same inputs.
3. Preserve validation errors, auth errors, degraded modes, evidence, and audit records.
4. Do not introduce Rust-only public fields unless the contract source of truth is updated first.
5. Do not promote the Rust path until the existing relevant TypeScript tests/proofs still pass.
6. Add a rollback check when the Rust path becomes operator-selectable.

Exit criteria:

- Existing relevant tests/proofs pass.
- New equivalence tests pass.
- Product-health or compatibility proof covers the promoted path when support status changes.
- Rollback to TypeScript is documented and tested for operator-selectable components.

## Slice template

Use this template for each Rust migration slice:

```text
Slice name:
Target component:
Current TypeScript owner:
Rust boundary:
User-facing behavior preserved:
Contracts touched:
Events/evidence touched:
Failure modes preserved:
Observability exposed:
Tests/proofs reused:
New equivalence fixtures:
Support posture:
Rollback path:
ADR/plan/doc updates:
```

The template forces every slice to connect top-level design, middle-level skeleton, and bottom-level coding before implementation starts.

## Rust learning and developer-readiness roadmap

Rust is a new implementation language for Datacore, so migration quality depends on developer readiness as much as architecture. Do not let the first production Rust component also be the team's first serious Rust learning exercise.

The learning path should be staged:

| Stage | Goal | Datacore outcome |
| --- | --- | --- |
| 1. Rust fundamentals | Ownership, borrowing, lifetimes, `Result`, traits, modules, testing | Developers can read and review Rust without guessing |
| 2. Async/service Rust | `tokio`, HTTP servers/clients, cancellation, timeouts, structured errors | Developers can build reliable Gateway/supervisor services |
| 3. Serialization/contracts | `serde`, JSON Schema/OpenAPI bindings, backward-compatible enums and structs | Rust components preserve Datacore contract semantics |
| 4. Observability | tracing, metrics, health/readiness, structured logs | Rust services are visible to product-health and VS Code diagnostics |
| 5. Reliability patterns | retries, backoff, bounded queues, graceful shutdown, resource limits | Rust components fail predictably under pressure |
| 6. Datacore-specific integration | Runtime events, task lifecycle, evidence, audit, compatibility proofs | Rust components behave like Datacore components, not standalone demos |

Minimum learning requirements before production Rust:

1. A developer can explain ownership/borrowing tradeoffs in the component under review.
2. Every Rust component uses explicit `Result` errors; no broad panic-driven control flow.
3. Async tasks have cancellation, timeout, and shutdown behavior.
4. Serialization types are tested against Datacore fixtures.
5. Observability is added with the same seriousness as the business logic.
6. Code review includes at least one reviewer comfortable with Rust correctness and one reviewer comfortable with Datacore contracts.

## Rust code-quality bar

Rust code should not be accepted just because it compiles. The quality bar is:

| Area | Requirement |
| --- | --- |
| Error handling | Use typed errors and explicit propagation; avoid `unwrap()` / `expect()` outside tests or startup invariants |
| Contracts | Use schema-backed/generated/validated types where available; no silent shape drift |
| Async | Bound concurrency; handle cancellation, timeout, and graceful shutdown |
| Observability | Emit structured logs/traces and health/readiness state from the first skeleton |
| Tests | Include unit tests, contract fixture tests, and equivalence tests against the TypeScript path |
| Unsafe Rust | Do not use `unsafe` without an ADR-level justification |
| Dependencies | Keep dependencies narrow and infrastructure-appropriate; avoid pulling in large frameworks without a reason |
| Configuration | No hidden local defaults that bypass Datacore environment/config conventions |
| Security | Validate inputs, preserve auth/identity semantics, and avoid logging secrets/tokens |
| Review | Review both Rust correctness and Datacore product-contract correctness |

Recommended early practice projects before production migration:

1. A Rust contract-fixture validator that reads Datacore JSON examples and validates typed deserialization.
2. A Rust health/readiness skeleton service with structured logs and graceful shutdown.
3. A Rust shadow comparator that compares TypeScript and Rust outputs for static fixtures.
4. A minimal Rust Gateway mock path that accepts a governed request shape and emits Runtime-compatible audit evidence.

These practice projects should live behind experimental/prototype status until they satisfy the same contract, observability, and support expectations as production Datacore code.

## Target language posture

| Surface | Target posture |
| --- | --- |
| VS Code extension | TypeScript |
| Dashboard / product UX | TypeScript |
| Runtime API and lifecycle truth | TypeScript now, language-neutral contract boundary |
| Runtime event replay / projections | Rust-ready engine boundary |
| Runtime search / semantic memory indexing | Rust-ready component boundary |
| Coordinator orchestration | TypeScript first; Rust-capable worker supervisor boundary |
| Gateway routing / auth / rate limit / policy hot path | Strong Rust target |
| Provider adapters | Mixed; Rust for hot path, TypeScript acceptable for product iteration |
| Context optimization / compression / retrieval cache | Later Rust research candidate behind Runtime/Gateway governance |
| CLI/setup scripts | Thin shell + TypeScript packages; Rust only for stable binaries if needed |
| Shared contracts | JSON Schema / OpenAPI / generated bindings for TypeScript and Rust |

## Phase 0 - Rust-readiness design guardrails

Goal: make future Rust adoption possible before any rewrite starts.

Scope:

- Identify all cross-service boundaries that must remain language-neutral.
- Ensure Runtime HTTP, MCP, task, event, evidence, and audit contracts are schema-backed.
- Avoid adding new shared product logic under TypeScript-only service internals when it is really a cross-component contract.
- Document Rust-ready seams in architecture docs and future ADRs.
- Create an audit checklist for every Rust candidate boundary.
- Classify current seams as:
  - ready for Rust prototype
  - needs contract cleanup
  - needs ownership cleanup
  - not a migration target

Definition of done:

- New product features can be described through stable contracts rather than TypeScript object sharing.
- The team can point to clear seams where Rust components could be introduced later.
- Each candidate boundary has an explicit audit/refactor status before implementation starts.

## Phase 1 - Contract generation for Rust consumers

Goal: make Rust a first-class possible consumer of Datacore contracts.

Scope:

- Keep JSON Schema and OpenAPI as the language-neutral authority.
- Audit which contracts are hand-authored, generated, runtime-enforced, or duplicated.
- Add or plan generated Rust types for:
  - event envelopes
  - task views
  - evidence records
  - audit events
  - Gateway policy requests/responses
- Define compatibility rules for generated bindings.
- Remove or mark stale duplicate contract declarations before generating new bindings.

Definition of done:

- A Rust prototype can compile against generated or hand-validated Datacore contract types without copying TypeScript-only definitions.
- Contract generation does not paper over drift; it exposes and reduces drift.

## Phase 2 - Gateway Rust boundary design

Goal: design Gateway so the hot path can move to Rust cleanly.

Why Gateway first:

- It is the most obvious AI-infrastructure hot path.
- It owns routing, auth, allow/deny policy, rate limits, provider fanout, and model-usage evidence.
- It benefits directly from low overhead, low memory, predictable binaries, and concurrency safety.

Scope:

- Define a Gateway execution boundary:
  - inbound request shape
  - identity/auth context
  - policy decision shape
  - provider dispatch shape
  - governance/audit event output
- Keep Runtime-backed audit and identity contracts stable.
- Audit current Gateway behavior:
  - routing ownership
  - identity/auth inputs
  - policy decisions
  - provider error handling
  - audit durability
  - operator-visible degraded modes
- Decide whether Rust Gateway begins as:
  - a sidecar service,
  - a replacement Gateway binary,
  - or a Rust hot-path module behind the existing TypeScript Gateway.

Definition of done:

- A future Rust Gateway can be implemented without changing Runtime contracts or VS Code extension behavior.
- Current Gateway responsibilities are documented clearly enough that a Rust implementation can be reviewed for behavioral equivalence.

## Phase 3 - Rust Gateway prototype

Goal: prove the first Rust component behind the same Datacore product contract.

Scope:

- Implement a minimal Rust Gateway path for:
  - health/readiness
  - identity validation input
  - allow/deny policy decision
  - one provider dispatch path or mock provider
  - Runtime audit event writeback
- Keep the existing TypeScript Gateway as the reference implementation until compatibility is proven.

Definition of done:

- Rust Gateway prototype passes the same compatibility expectations as the TypeScript Gateway for the chosen slice.
- Operators can switch between TypeScript and Rust Gateway without changing Runtime or extension UX.

## Phase 4 - Memory/indexing Rust boundary

Goal: make Datacore's durable memory layer ready for a Rust indexing/search engine.

Scope:

- Define event-to-index input contracts.
- Audit current memory/search behavior for:
  - result shape
  - ranking assumptions
  - event replay determinism
  - stale index behavior
  - operator diagnostics
- Define index result contracts:
  - facts
  - lessons
  - prior decisions
  - handoff notes
  - task-linked evidence
- Keep Runtime as the event source of truth.
- Treat Rust index/search as a projection, not a competing store of record.

Definition of done:

- A Rust memory indexer can rebuild from Runtime events and expose results through Runtime-compatible APIs.
- The migration clarifies which memory data is canonical Runtime truth and which data is derived projection/index state.

## Phase 5 - Replay/projection Rust engine design

Goal: prepare Runtime replay and projection for a possible Rust engine.

Scope:

- Identify projection inputs and outputs.
- Document deterministic replay requirements.
- Keep append-time projection and replay semantics equivalent.
- Define how a Rust projection engine reports errors and evidence back to Runtime.
- Audit projection code for hidden ordering assumptions, duplicate value readers, and undocumented recovery behavior.

Definition of done:

- Runtime projections have a language-neutral execution contract.
- A Rust replay/projection engine can be tested against the same fixture set as the TypeScript path.
- Projection refactors improve determinism even if the Rust engine is deferred.

## Phase 6 - Worker supervisor Rust boundary

Goal: prepare Coordinator worker execution for stronger process isolation and observability.

Scope:

- Define worker process lifecycle contracts:
  - spawn
  - heartbeat
  - cancellation
  - timeout
  - stdout/stderr capture
  - artifact/evidence reporting
- Keep Coordinator as workflow owner unless an ADR changes that.
- Allow a Rust supervisor to be introduced as an execution substrate behind Coordinator.
- Audit worker execution for:
  - cancellation behavior
  - timeout behavior
  - heartbeat semantics
  - log/artifact capture
  - evidence writeback
  - stalled-worker visibility

Definition of done:

- Worker execution can be supervised by a Rust component without changing task lifecycle semantics.
- Existing worker execution semantics become easier to support and explain even before Rust supervision exists.

## Phase 7 - Compatibility matrix and dual-run proof

Goal: prove Rust and TypeScript components can coexist safely.

Scope:

- Add compatibility rows when Rust components become real product surfaces.
- Define dual-run or shadow-run proofs where useful:
  - TypeScript Gateway vs Rust Gateway
  - TypeScript projection vs Rust projection
  - TypeScript indexing vs Rust indexing
- Compare output equivalence, error behavior, audit events, and operator UX.

Definition of done:

- Rust-backed components are promoted only with compatibility evidence.
- Support status is explicit and not implied by runnable code.

## Phase 8 - Gradual promotion

Goal: promote Rust components only when their boundaries and evidence are mature.

Promotion path:

1. Prototype.
2. Experimental optional component.
3. Shadow-run proof.
4. Compatibility row.
5. Supported component for a specific topology.
6. Default component only after operator docs and rollback paths are proven.

Definition of done:

- Rust migration improves infrastructure posture without breaking Datacore's product story or support honesty.

## Later research candidate - governed context optimization engine

The Headroom validation under `docs/product/vscode-client/research/headroom/` suggests a later Rust candidate: a governed context optimization engine for token accounting, compression, cache/retrieve, and exact-detail preservation. This is not a near-term product commitment and must not bypass Runtime truth, Gateway governance, or the VS Code chat-only front-door constraints.

Borrowable ideas for a future Rust design:

1. Keep adapter surfaces separate from the core engine: Runtime contract adapter, Gateway/provider adapter, optional MCP adapter, local cache adapter, and eval harness should have distinct ownership.
2. Make token and cost accounting first-class operator-visible output, not hidden optimizer internals.
3. Keep any MCP/tool surface small, schema-backed, and explicit about retrieval semantics.
4. Define a single filesystem/state contract for local cache, telemetry, stats, and deletion behavior before storing originals.
5. Treat evals as product infrastructure with direct, passthrough, and optimized arms so optimization is measured against an unchanged baseline.

High-level organization lessons from Headroom's source layout:

| Headroom pattern | Datacore Rust-roadmap lesson |
| --- | --- |
| Runtime package, SDK, native/Rust code, proxy, MCP, docs, tests, e2e, benchmarks, and agent evals are visibly separated | Keep future Rust work organized by owned surface, not by incidental implementation files |
| TypeScript SDK lives under its own package with package-local scripts | Keep Datacore client SDKs and generated bindings package-scoped; do not mix them into service internals |
| Rust/native code has a distinct crate area instead of being scattered through the Python runtime | Put Rust engines behind explicit crate/workspace boundaries with stable schema inputs and outputs |
| Proxy/provider routing is separated from core compression/cache logic | Keep Gateway/provider adapters separate from any context optimization engine so governance remains reviewable |
| MCP tools are a small adapter over the same core capability | Treat MCP as an adapter surface, not the owner of product truth or optimization policy |
| Benchmarks and agent evals are first-class directories, not ad hoc scripts | Promote Datacore eval/proof harnesses alongside the Rust slice from the start |

For Datacore, a future Rust context-optimization prototype should therefore look more like a bounded component family than a single utility:

```text
packages/runtime-contracts/     # language-neutral source contracts
packages/<rust-bindings>/        # generated/validated Rust-facing bindings, if promoted
crates/context-optimizer/        # core compression/accounting/retrieval engine
crates/context-cache/            # local cache/state backend, if separated
services/gateway/...             # Gateway-owned adapter or sidecar boundary
services/runtime/...             # Runtime-owned events/audit/projection integration
proofs/context-optimization/     # direct vs passthrough vs optimized equivalence proofs
docs/product/.../research/...    # non-binding comparator research until promoted
```

This is illustrative, not a committed directory plan. Any real layout should be approved through the normal ADR/plan path and should reuse the existing Bun workspace/package conventions where TypeScript remains the right owner.

Rust-specific boundary questions before prototyping:

| Question | Required answer before implementation |
| --- | --- |
| Ownership | Is this a Runtime projection, a Gateway-governed egress helper, or a separate optional engine behind both? |
| Truth | Which state is canonical Runtime truth, and which state is derived cache/index/projection? |
| Storage | Are full originals stored locally; if so, what are the TTL, deletion, export, encryption, and workspace-scope semantics? |
| Retrieval | How does a model or worker retrieve exact omitted details, and how is retrieval failure surfaced? |
| Evidence | What audit events prove compression, retrieval, cache miss, deletion, and fallback decisions? |
| Safety | Which payloads must never be compressed or must be losslessly retrieved before lifecycle/review/Gateway decisions? |
| Evaluation | Which Datacore-specific fixtures prove line numbers, identifiers, stack traces, config values, failing tests, patch hunks, task evidence, and handoff notes survive optimization? |
| Rollback | Can operators disable optimization and return to direct/passthrough behavior without data or contract loss? |

Non-negotiable constraints:

- Do not describe reversible compression as a correctness guarantee. It is only acceptable if exact originals can be governed, retrieved, audited, and deleted.
- Do not introduce a broad provider proxy into the VS Code front door. Any provider egress remains Gateway-owned.
- Do not silently compress or omit correctness-critical task evidence, review evidence, lifecycle blockers, audit events, or Gateway-governed payloads.
- Do not store plaintext originals without explicit Datacore retention, workspace scoping, deletion, and support-bundle rules.
- Do not promote this path before Datacore-specific exact-detail evals pass against realistic coding-agent and lifecycle workloads.

## Recommended first ADR

Create an ADR before implementing major Rust work.

Suggested ADR title:

> Rust-ready component boundaries for Datacore infrastructure hot paths

ADR should decide:

- Rust is allowed for bounded infrastructure components.
- Runtime remains source of truth.
- Cross-language boundaries use schemas, HTTP, events, and generated bindings.
- Gateway is the first preferred Rust target.
- Rust components must emit Runtime-compatible audit/evidence.
- Support status requires compatibility proof.
- Migration work is also an audit/refactor process: ambiguous ownership, duplicated contracts, or hidden implementation coupling must be fixed before porting.

## First practical milestone

The first practical milestone should be:

> A minimal Rust Gateway prototype that can accept one governed request path, apply a policy decision, call or mock a provider, and write Runtime-compatible audit evidence.

This proves the Rust-ready architecture without requiring a full Datacore rewrite.

## Non-goals

- Do not rewrite the VS Code extension in Rust.
- Do not rewrite Runtime before the product UX is usable.
- Do not fork Datacore truth into a Rust-owned store.
- Do not replace stable contracts with language-specific object sharing.
- Do not claim Rust-backed production support before compatibility and rollback evidence exists.
