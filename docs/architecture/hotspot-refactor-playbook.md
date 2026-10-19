# Datacore Hotspot Refactor Playbook

Last updated: 2026-05-09

## Purpose

This note defines a safe, repo-specific method for refactoring Datacore
hotspots without accidentally changing product behavior, service
boundaries, or operator-facing entrypoints.

Use it when a file or module has become hard to review because it mixes:

- multiple responsibilities
- frequent change pressure
- unclear ownership
- stable public entrypoints with unstable internals

This playbook is guidance for structural refactors. It does **not**
override:

- `plan.md` for cross-component sequencing and current status
- accepted ADRs under `docs/decisions/` for binding platform decisions
- `docs/architecture/component-interaction-model.md` for outer service
  boundaries
- `docs/architecture/codebase-distribution-and-package-boundaries.md`
  for package ownership rules
- `docs/architecture/operator-automation-and-script-boundaries.md`
  for shell versus TypeScript automation boundaries

## Core idea

Refactor a hotspot by keeping its public surface stable while turning the
large file into a thin router and extracting one coherent boundary at a
time.

Preferred extraction order:

1. pure utilities
2. declarative rules and constants
3. grouped behavior or checks
4. orchestration or runner logic
5. CLI, route, or shell wiring

The order is a default, not a law. Extract the clearest ownership seam
first.

## What counts as a hotspot here

A Datacore hotspot usually looks like one of these:

- a large service file under `services/runtime`, `services/coordinator`,
  or `services/gateway`
- a root `scripts/` entrypoint that has grown real policy or data logic
- a service-local helper that should instead be a package-backed shared
  surface
- a module that keeps taking unrelated edits because ownership is mixed

Good candidates have both:

- high change pressure
- unclear internal boundaries

## Public surfaces that should usually stay stable

Before moving internals, identify what must not drift.

Examples in this repo:

- package exports from `packages/*`
- Runtime HTTP or MCP behavior
- stable route or path constants
- stable shell command names under `scripts/`
- compatibility-manifest expectations
- proof or product-health entrypoints
- Docker or module execution paths that shipped images actually run

A structural refactor should normally preserve those surfaces unless the
change explicitly includes a contract update.

## Repo-specific non-negotiables

Structural cleanup must preserve these product truths:

- Runtime remains the only system of record.
- Coordinator and Gateway remain Runtime clients.
- Coordinator and Gateway do not call each other directly.
- Shared reusable code belongs in `packages/*`, not
  `services/shared/src`.
- Root shell scripts stay thin and delegate maintained logic to
  TypeScript.
- Runtime lifecycle enforcement stays Runtime-local rather than leaking
  into packages or shell.

## Refactor method

### 1. Pick one hotspot and name its owner

Decide whether the hotspot is owned by:

- one service under `services/*`
- a reusable package under `packages/*`
- an operator-tool family under `scripts/*` plus a package or local
  TypeScript module

If ownership is still unclear, do not start with cross-repo moves.
First shrink the file inside its current owner.

### 2. Freeze behavior before moving code

Add or strengthen characterization coverage around the current behavior.
Use the narrowest proof that protects the intended surface:

- focused `bun test <path>`
- package tests
- service-local tests
- contract or parity tests
- one smoke test through the real entrypoint when orchestration matters

Test current behavior, including ugly edge cases, before trying to make
it elegant.

### 3. Keep the public API or entrypoint stable

Keep the same:

- import path
- export names
- route entrypoint
- command name
- shell entrypoint
- container module path

The first structural pass should change internals more than interfaces.

### 4. Turn the hotspot into a thin router

The original file should become a delegating composition layer.
Prefer a file that mainly does:

- wiring
- adaptation
- composition
- delegation

Avoid leaving business rules in the router.

### 5. Extract one coherent boundary at a time

Recommended seam order:

#### Pure utilities

Extract only if they are deterministic helpers rather than hidden domain
rules.

Typical examples:

- parsers
- mappers
- normalizers
- string or object transforms

#### Declarative rules and constants

Good extraction targets:

- constants
- route maps
- allowed values
- policy tables
- schema-related configuration

Cross-service vocabulary belongs in packages only when it is truly
shared and stable.

#### Grouped behavior or checks

This is often the highest-value pass.

Typical examples:

- validators
- grouped policy checks
- lifecycle-readiness checks
- read-model projections
- audit-record builders

#### Orchestration or runner logic

Separate sequencing from rules.

Typical examples:

- poll -> claim -> dispatch flow
- request handling sequences
- proof lane composition
- artifact-build runners
- product-health lane orchestration

#### CLI, route, or shell wiring

Keep transport and command wiring thin and near the edge.

Examples:

- `src/index.ts`
- route-registration files
- root shell wrappers
- command-line parsing and env loading

## Placement rules during extraction

### Keep code in `services/*` when it is

- Runtime, Coordinator, or Gateway owned behavior
- service-local orchestration
- lifecycle or audit enforcement owned by one service
- policy that depends on one service's source of truth

### Move code to `packages/*` only when it is

- a stable shared contract
- a shared client surface
- shared lifecycle vocabulary
- reusable diagnostics or operator tooling
- reusable test support

### Keep `scripts/*` thin when it is

- env loading
- process setup
- stable operator command wrapping
- shell-native composition around TypeScript logic

### Do not do these during a structure pass

- add new maintained code under `services/shared/src`
- move Runtime business rules into shared packages just to make files
  smaller
- bury JSON, HTTP, or lifecycle policy in shell
- create Coordinator <-> Gateway shortcuts
- turn a structural refactor into a cross-component redesign by accident

## Dependency-direction rule

A refactor is successful only if it improves the dependency graph.

Preserve these directions:

- transport calls app wiring
- app calls features
- features depend on platform contracts and adapters
- platform does not import feature behavior
- shell wrappers call TypeScript modules rather than owning product logic
- shared packages expose stable APIs without importing back upward into
  service composition layers

If extracted modules need to import back up into the hotspot's old file,
stop and re-check the seam. That often means the split is cosmetic.

## Verification rule

After each extraction, run the narrowest relevant gate immediately.

### Fast focused lanes

- `bun test <path-to-test-file>`
- package-local `bun test`

### Workspace lane

- `bun run test:packages`

### Service lanes

- `cd services/runtime && bun run check`
- `cd services/coordinator && bun run check`
- `cd services/gateway && bun run check`

### DB-backed Runtime changes

Also run one of:

- `cd services/runtime && DATACORE_TEST_DATABASE_URL=... bun run test:db`
- `cd services/runtime && DATACORE_TEST_DATABASE_URL=... bun run check:db`

### Docs or operator-surface changes

Run as needed:

- `bash scripts/check-docs.sh`
- `bash scripts/product-health.sh --quick`

## Hotspot-specific guidance

### Runtime hotspots

Prefer extracting:

- command helpers
- read-model helpers
- lease or claim helpers
- validators
- endpoint-local orchestration helpers

Do not push Runtime lifecycle enforcement into packages.

If the refactor materially changes Runtime repo shape or product
contract, update `services/runtime/CHANGELOG.md` under `[Unreleased]`.

### Coordinator hotspots

Prefer extracting:

- polling helpers
- claim and dispatch orchestration helpers
- executor-profile matching
- Runtime client adaptation
- audit emission helpers

Keep Coordinator as a Runtime client rather than a second state owner.

### Gateway hotspots

Prefer extracting:

- auth checks
- provider adapter boundaries
- policy modules
- Runtime identity-resolution client logic
- audit emission helpers

Keep Gateway as governed egress and Runtime-backed audit truth.

### Script hotspots

Preferred end state:

- shell wrapper: env + process setup + `exec`
- TypeScript module or package: maintained logic + tests

Use `packages/operator-diagnostics` or `packages/memory-tools` when the
logic is stable and reused across multiple surfaces.

## When a hotspot refactor is done

A hotspot refactor is done when all of these are true:

- the original entrypoint is thin
- module ownership is obvious
- dependency direction is cleaner than before
- external behavior is unchanged unless intentionally updated
- relevant tests and checks are green
- drift protection exists for the important surface

## Review checklist summary

Use `docs/architecture/refactor-pr-review-checklist.md` as the short PR
and review companion for this playbook.
