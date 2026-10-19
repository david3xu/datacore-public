# ADR 0024 — Product-Led Rust-Core Cleanroom Branch

- **Status**: Accepted
- **Date**: 2026-06-25
- **Accepted-on**: 2026-06-25
- **Supersedes**: none
- **Relates to**: ADR 0002, ADR 0003, ADR 0014, `docs/architecture/product-led-cleanroom-branch-plan.md`, `docs/migration/cleanroom-branch-seed-checklist.md`, `docs/architecture/rust-ready-migration-roadmap.md`

## Context

Datacore is considering a fresh branch that uses the Rust migration as a product-led refactor instead of a big-bang rewrite. The current repository remains the staging-shell source of truth until the branch is created and validated.

The cleanroom branch must not copy all current implementation shape. It must preserve product truth, stable contracts, and the VS Code chat direction while avoiding empty future-use folders, duplicate contract sources, and a premature Rust Runtime rewrite.

## Decision

Create the cleanroom branch as a new branch in this repository when the seed checklist is satisfied:

```bash
git switch -c product-cleanroom-rust-core
```

The branch is product-led and chat-first:

1. **Front-door hierarchy** — VS Code Chat is the first-party product UI for the cleanroom branch. Claude Desktop, Claude Code, and MCP remain integration/operator front doors and must stay represented in boundary diagrams and contracts. VS Code does not replace MCP as the platform integration surface.
2. **Runtime language sequence** — seed `services/runtime/` as TypeScript to preserve the working M1-M3 product loop while chat, task, context, memory, and lifecycle contracts stabilize. Do not seed a Rust Runtime service skeleton.
3. **Rust entry point** — introduce Rust first through capability crates, initially `crates/domain/` and `crates/context/`, validated through shared fixtures. Rust Runtime, Coordinator, and Gateway service shells are deferred until their contracts stabilize.
4. **TypeScript-to-Rust boundary** — the seed has no production TypeScript-to-Rust calls. Rust crates are validation-only until a later accepted decision chooses the production boundary, such as sidecar, CLI, NAPI, WASM, or another explicit mechanism.
5. **Contract provenance** — seeded contracts must be extracted from or verified against the Runtime used by the first product loop. Contracts are product-level truth and must be consumed consistently by TypeScript and Rust validation.
6. **ADR lineage** — existing ADR numbering continues; do not reset to `0001`. Existing ADRs remain binding unless explicitly superseded. For the seed, carry forward at least ADR 0002, ADR 0003, ADR 0008, ADR 0009, ADR 0012, ADR 0014, ADR 0019, ADR 0020, ADR 0021, ADR 0022, and ADR 0023 as current constraints.
7. **Rust-roadmap relationship** — `docs/architecture/rust-ready-migration-roadmap.md` remains the current-repo Rust migration roadmap. The cleanroom branch intentionally starts Rust at `domain` and `context` because it is product-slice-first; Gateway, memory indexing, replay/projection, and supervisor Rust work remain valid later candidates.
8. **UI implementation posture** — reuse VS Code/platform primitives and mature presentation libraries for generic assistant behavior. Custom UI effort belongs to Datacore-specific linked tasks, live work status, evidence, blockers, approvals, and auditability.

## Consequences

- The first cleanroom commit is not a Rust service rewrite.
- `services/runtime/` stays TypeScript in the seed.
- Empty `services/coordinator/`, `services/gateway/`, and Rust Runtime service folders are not created on day one.
- `validation/contract-compatibility/`, `validation/chat-product-flow/`, and `validation/local-product-install/` are seed gates.
- Product docs may describe the cleanroom target, but documentation-map entries must mark target-state or current-repo scope clearly.
- A later ADR is required before Rust code enters the production Runtime path.

## Review Triggers

Revisit if:

- VS Code stops being the cleanroom branch's first-party product UI.
- Runtime contracts stabilize enough to justify a Rust Runtime service.
- TypeScript-to-Rust production integration is needed.
- MCP/Claude Desktop/Claude Code front-door responsibilities change.
- Contract fixtures cannot prove TypeScript and Rust agreement.

