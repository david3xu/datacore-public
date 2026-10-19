# ADR 0002 — Legacy-Repo Reuse Policy: Quarry, Not Foundation

- **Status**: Accepted
- **Date**: 2026-04-24

## Context

Two legacy repositories — `../agentcore/` and `../datacore/` — contain
months of working code, lived-through design decisions, and tested
behaviors. Both will continue to run as the internal AI team's
operational stack. `datacore-runtime` is a clean-slate rebuild of the
same product shape, written fresh to keep product, deployment, and
backend concerns separable from commit one.

The question this ADR answers is: **when building `datacore-runtime`,
how should we relate to the two legacy repositories?**

Ignoring them throws away real proofs of what works. Importing them as
dependencies drags their structure and assumptions into the clean
slate within weeks and defeats the purpose of rebuilding.

## Decision

**Reuse behavior and proofs. Do not inherit structure and baggage.**

Legacy repositories are a *quarry* — useful material to extract,
reshape, and place inside `datacore-runtime`. They are not a
*foundation* — nothing inside `datacore-runtime` depends on them at
build time or runtime.

This decision has three facets, detailed below:

1. A **reuse-tier model** specifying *how* to reuse each thing
2. **Hard rules** defining what never crosses the boundary
3. A **safe porting pattern** enforcing the decision in practice

## Reuse-tier model

Every piece of legacy material falls into one of three tiers:

| Tier                   | What to take                                                                                             | What not to take                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Direct lift**        | Small pure helpers, query shaping, snippet logic, sanitization, event aggregation patterns               | Folder structure, package topology, legacy env aliases                                 |
| **Port with redesign** | Warm-start assembly model, task-board aggregation, storage / search adapter ideas                        | Current internal-agent assumptions, auto-trigger behavior, coupled MCP tool layer      |
| **Reference only**     | Product semantics, release bar, deployment posture, naming decisions                                     | Current repo layout, mixed ops/product concerns, "mode" framing                        |

Misclassifying a candidate is costly. A "direct lift" that should have
been "port with redesign" imports current assumptions. A "port" that
should have been "reference" rewrites things the new product does not
need.

## Hard rules

These are non-negotiable. Breaking any of them silently converts the
old architecture into the new architecture.

1. **No workspace linking.** `datacore-runtime` does not reference
   `agentcore/` or `datacore/` via `workspace:*`, relative path
   imports, or `file:../path` dependencies.
2. **No shared temporary package.** No "extract the common bit into a
   sibling package for now" bridge — that bridge becomes permanent
   coupling and accumulates compromises from both sides.
3. **No copying whole directories.** Copying a subdirectory wholesale
   brings its internal assumptions with it, untouched and unreviewed.
4. **No legacy env-alias passthrough.** New runtime env vars are new,
   even when they replace a legacy equivalent. Aliases accumulate.
5. **No auto-trigger coupling.** Legacy auto-triggers are specific to
   internal-agent workflow; v1 product behavior is explicit, not
   implicit.

## Safe porting pattern

When porting any candidate, follow these five steps in order:

1. **Define the new contract first** inside `datacore-runtime` —
   interface, types, expected behavior.
2. **Write golden tests and fixtures** from the current legacy
   behavior worth preserving, so the port has something concrete to
   satisfy.
3. **Port the minimum code** needed to pass those tests — not the full
   original implementation.
4. **Rename and simplify aggressively** while porting. Do not preserve
   legacy names or structure unless they already match the new contract.
5. **Drop anything** that exists only because of the old system's
   internal complexity.

The order matters. Writing tests before porting prevents the legacy
implementation from reshaping the new contract during the port.

## Current reuse inventory

The valuable material surveyed to date lives almost entirely in
`agentcore/`. `datacore/` is worth keeping as product-and-design
reference, not as a direct code source.

### `agentcore/src/search/search.ts`

- **Reusable**: haystack building, snippet generation, basic keyword
  search behavior.
- **Don't reuse**: the "read everything then filter" approach as a
  permanent implementation — `datacore-runtime` needs DB-native search
  via its adapter contract.

### `agentcore/src/domain/bronze/tasks.ts`

- **Reusable**: event-sourced task aggregation, board-vs-history split,
  merged-context idea.
- **Don't reuse**: current status and filter semantics as law — they
  match internal-agent needs, not the v1 product contract.

### `agentcore/src/domain/context/warm-start.ts`

- **Reusable**: layered assembly and budgeting pattern.
- **Don't reuse**: current agent-specific profiles and internal
  AI-team assumptions.

### `agentcore/src/storage/backend.ts`

- **Reusable**: the idea of a thin storage-interface boundary.
- **Don't reuse**: the current interface signature — it bakes in
  Gold / compaction concerns that may not be the v1 contract. See
  `docs/architecture/adapter-contract.md` for the target shape.

### `agentcore/src/storage/store.ts`

- **Reusable**: append-only discipline, sanitization, the
  "post-append hooks run after write" idea.
- **Don't reuse**: current fallback logic, env compatibility aliases,
  auto-trigger coupling, Azure-only branching.

This inventory will grow as porting happens. Append new candidates to
this ADR via a small PR; open a *new* ADR only if a candidate
challenges the tier model or the hard rules.

## Consequences

**Positive**:

- The clean-slate runtime stays the authority on what it is.
- Legacy repositories can evolve or retire without affecting
  `datacore-runtime`.
- Porting cost is visible up front (via the tier model and the safe
  pattern) rather than surfacing later as mysterious bugs.
- The boundary is testable: `datacore-runtime` contains zero
  references to legacy paths in its code.

**Negative**:

- Porting is slower than copying. Mitigated: most candidates fall into
  the direct-lift tier or small ports.
- Some behavior is re-derived rather than lifted. Accepted as the
  price of a clean contract.

**Neutral**:

- This ADR does not change the legacy repositories. They continue
  running in their current shape.

## Alternatives considered

1. **Extract a shared package** containing "common" code consumed by
   both the legacy repos and `datacore-runtime`. Rejected: "shared
   package" is how the old architecture quietly becomes the new
   architecture; the shared package accumulates compromises from both
   sides.
2. **Fork `agentcore/` as the starting point and modify in place.**
   Rejected: inherits the full structural problem this rebuild is
   trying to solve.
3. **Ignore the legacy repos entirely.** Rejected: throws away real
   proofs of what works and forces us to relearn lessons already paid
   for.
4. **Copy specific files wholesale and search-and-replace the paths.**
   Rejected: preserves internal assumptions invisibly and fails the
   "rename and simplify aggressively" step of the safe pattern.

## References

- `AGENTS.md` Core guardrails §1 ("keep the clean-slate boundary
  clean") is the repo-level, one-line enforcement of this ADR
- `docs/architecture/adapter-contract.md` — the contract any storage
  port must satisfy, independent of what the legacy storage looked like
- `docs/architecture/event-model.md` — the event envelope any ported
  event-log code must respect
- `docs/product/vision.md` — the "substrate, not framework" framing,
  which is the reason the legacy framework-style kernel is not a
  reuse target

## Review triggers

Revisit this ADR if any of the following becomes true:

- A legacy repository retires, making the quarry metaphor moot.
- Porting cost consistently exceeds rewriting cost, suggesting the
  reuse-tier model is wrong.
- A compelling case emerges for a single shared package between legacy
  and runtime (would indicate the boundary is failing in practice and
  needs either stronger enforcement or a different model).
