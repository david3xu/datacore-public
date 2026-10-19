# Datacore Codebase Distribution And Package Boundaries

Last updated: 2026-06-13

## Purpose

This note defines how Datacore should distribute code across the
monorepo as the platform grows beyond the current Runtime /
Coordinator / Gateway implementation slices.

Use it to answer four questions:

1. what is wrong with the current implementation shape?
2. what should be shared versus service-local?
3. where should package boundaries exist?
4. how should the current tree migrate without breaking ownership?

This note is architectural guidance for repo shape and internal package
boundaries. It does **not** replace:

- `plan.md` for sequencing and current status
- `docs/architecture/monorepo-directory-target.md` for the broader
  target tree
- accepted ADRs for lifecycle truth, topology, and compatibility

## Task bundle — `DCP-STR2`

This note is the implementation authority for the next engineering
structure follow-on:

- `DCP-STR2`

`DCP-STR1` reduced lifecycle contract drift inside the current service
trees. `DCP-STR2` is the next step: turn the old `services/shared/`
source-sharing approach into a real monorepo package layer without
moving service-owned behavior out of its owning service.

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR2-1` | Root workspace / build graph | Add a real root workspace manifest and establish `packages/` as a first-class internal package layer so shared code stops depending on sibling source reach-through. |
| `DCP-STR2-2` | Runtime contracts package | Move shared Runtime route/path constants, generated Runtime contract types, and pure wire-shape mappers into a dedicated internal package such as `packages/runtime-contracts`. |
| `DCP-STR2-3` | Runtime client package + consumer adoption | Publish one supported internal Runtime client package and migrate Coordinator and Gateway to consume it instead of maintaining large service-local HTTP client surfaces. |
| `DCP-STR2-4` | Runtime internal decomposition follow-on | Continue shrinking Runtime lifecycle and transport hotspots after `STR1`, keeping behavior in Runtime while splitting command, read-model, and lease concerns into smaller modules. |
| `DCP-STR2-5` | Test-support package + mock reduction | Replace the oversized Coordinator mock-Runtime surface with thinner package-owned fixtures/builders and shift more lifecycle-risk coverage onto real Runtime-backed integration tests. |
| `DCP-STR2-6` | Lifecycle vocabulary package + proof / docs | Publish a small shared lifecycle vocabulary package for stable cross-service enums, then add proof gates and docs/plan alignment so the new package boundary is executable rather than aspirational. |

## Implementation status

As of 2026-05-01, the bundle is implemented in the current repo shape:

- root workspace manifest exists at `package.json`
- package boundaries now live under:
  `packages/runtime-contracts`,
  `packages/runtime-client`,
  `packages/platform-test-support`,
  `packages/lifecycle-vocabulary`,
  `packages/observability`, and
  `packages/worker-runtime`
- Coordinator, Gateway, and Runtime now import the package-backed
  surfaces directly
- `services/shared/src/` is retired; shared service assets under
  `services/shared/` are now limited to cross-service JSON contracts
- service Dockerfiles and proof/bootstrap scripts now build from the
  repo root so workspace packages resolve inside containers the same way
  they do on the host

## Landed follow-on task bundle — `DCP-STR3`

Status: LANDED.

`DCP-STR2` made package boundaries real in source.
`DCP-STR3` made the workspace/package model authoritative in installs,
CI, release automation, and proof lanes, while continuing the next
Runtime-local decomposition pass.

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR3-1` | Workspace install / lock authority | Make the root workspace install path and root `bun.lock` the explicit dependency authority so supported installs no longer depend on stale nested `node_modules` or mixed lockfile assumptions. |
| `DCP-STR3-2` | CI dependency-install unification | Update CI lanes to install from the root workspace model instead of repeating service-local install drift across product-health and Runtime verification workflows. |
| `DCP-STR3-3` | Docker / release / proof build-context convergence | Make release, publish, proof, and packaging lanes build from the repo-root workspace graph rather than ad hoc per-service dependency snapshots or temporary build-context rewrites. |
| `DCP-STR3-4` | Internal dependency policy + repo guards | Enforce `workspace:*` for internal packages, ban fallback sibling-path dependency styles, and add repo-level proof that package-boundary rules stay executable. |
| `DCP-STR3-5` | Runtime decomposition pass 2 | Continue shrinking Runtime-local lifecycle and transport hotspots after `STR2`, especially by separating command, read-model, and lease concerns without exporting Runtime business logic into shared packages. |
| `DCP-STR3-6` | Proof / docs / status alignment | Land the workflow, operator, and plan/doc updates that make the root workspace automation model the documented and executable authority. |

## Acceptance rules for `DCP-STR3`

### `DCP-STR3-1` — workspace install / lock authority

Must do:

- make one supported install path explicit at the repo root
- make the root lockfile the supported dependency authority for the
  workspace
- remove stale nested-install assumptions from normal workflows

Must not do:

- keep two competing dependency-authority models alive by accident
- require manual cleanup knowledge as part of normal contributor setup

### `DCP-STR3-2` — CI dependency-install unification

Must do:

- align CI install behavior with the supported root workspace install
  model
- reduce duplicated per-service install drift in workflows

Must not do:

- let CI silently verify a different dependency graph than local or
  Docker-supported flows

### `DCP-STR3-3` — Docker / release / proof build-context convergence

Must do:

- make root-workspace package resolution the normal Docker/release/proof
  path
- eliminate temporary-context rewrites whose only purpose is to fake a
  package graph

Must not do:

- reintroduce service-local build assumptions that bypass the workspace
  model

### `DCP-STR3-4` — internal dependency policy + repo guards

Must do:

- enforce `workspace:*` for internal package dependencies
- add executable repo-level proof that service/package boundaries remain
  correct

Must not do:

- allow quiet fallback to `file:` links or sibling service imports for
  supported internal dependencies

### `DCP-STR3-5` — Runtime decomposition pass 2

Must do:

- continue splitting Runtime-local lifecycle and transport hotspots
- keep Runtime as the only lifecycle enforcement owner

Must not do:

- move Runtime business rules into shared packages
- mix large behavior changes into what should primarily be a structure
  pass

### `DCP-STR3-6` — proof / docs / status alignment

Must do:

- land workflow/docs status updates in the same change set as the
  executable automation changes
- provide proof that the new workspace automation model is actually the
  path CI and operators use

Must not do:

- leave root docs claiming one install/build authority while workflows
  use another

## Recommended implementation order for `DCP-STR3`

1. `DCP-STR3-1`
2. `DCP-STR3-2`
3. `DCP-STR3-3`
4. `DCP-STR3-4`
5. `DCP-STR3-5`
6. `DCP-STR3-6`

Reason:

- the supported install and lock model should be explicit before CI is
  changed to enforce it
- CI and Docker/release lanes should converge before the repo adds
  stronger policy guards
- the second Runtime-local decomposition pass is safer after the build
  and install graph is authoritative rather than transitional
- docs/proof alignment should close the bundle after the automation path
  is real

Current landed outcomes:

- supported installs, CI lanes, and Dockerfiles now converge on the
  root workspace graph and committed root `bun.lock`
- Runtime release/publish/upgrade automation now builds the current
  image from the repo root instead of synthesizing a temporary package
  graph
- repo-level Runtime static guards now enforce internal `workspace:*`
  dependency style plus workflow/Docker workspace authority
- Runtime task lifecycle code is further split across command,
  team-state, and lease helpers while keeping lifecycle ownership
  Runtime-local

## Landed follow-on task bundle — `DCP-STR4`

Status: LANDED.

This was the post-`DCP-STR3` engineering-structure follow-on.

`DCP-STR3` made the workspace/package model authoritative for code and
automation.
`DCP-STR4` closed the next remaining structure gap by turning the
platform-shared auth/audit JSON contracts into a package-backed
authority and converging Runtime/workflow/build paths onto that model.

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR4-1` | Platform contracts package | Publish a package such as `packages/platform-contracts` / `@datacore/platform-contracts` for the platform auth contract and platform audit-event schemas so shared contract ownership becomes a first-class package boundary. |
| `DCP-STR4-2` | Runtime contract-resolution decoupling | Rework Runtime validation, schema loading, and OpenAPI/reference wiring so executable Runtime paths no longer depend directly on repo-relative `services/shared/contracts` lookups while preserving a single contract authority. |
| `DCP-STR4-3` | Consumer and workflow adoption | Adopt the package-backed platform contract surface in Runtime, Coordinator, Gateway, and root workflows so manifests, path filters, and contract references align with the new ownership model. |
| `DCP-STR4-4` | Docker / bundle / proof asset convergence | Make Dockerfiles, publish/release proofs, and customer/operator packaging carry platform-shared contract assets from the package-backed surface rather than raw `services/shared/contracts` copies. |
| `DCP-STR4-5` | Shared-path retirement + repo guards | Narrow `services/shared/` to non-executable ownership records and add repo-level guards so new operational/code references cannot regress back to `services/shared/contracts` reach-through. |
| `DCP-STR4-6` | Proof / docs / status alignment | Update plan/docs/authority maps plus executable proof surfaces so the package-backed platform-contract model is the documented and verified source of truth. |

## Acceptance rules for `DCP-STR4`

### `DCP-STR4-1` — platform contracts package

Must do:

- create one explicit package-owned surface for the platform auth
  contract and platform audit-event schemas
- keep the shared contract set intentionally narrow

Must not do:

- move Runtime-only HTTP, MCP, or non-platform event contracts into the
  package
- turn the package into a generic helper dump

### `DCP-STR4-2` — Runtime contract-resolution decoupling

Must do:

- remove direct executable dependence on repo-relative
  `services/shared/contracts` lookups from Runtime validation/loading
  paths
- preserve one hand-authored contract authority for each shared schema

Must not do:

- create duplicated contract authorities across package and service
  trees
- weaken ADR 0003 ownership around hand-authored contract sources

### `DCP-STR4-3` — consumer and workflow adoption

Must do:

- make Runtime, Coordinator, Gateway, and root workflows point at the
  package-backed platform contract surface
- align dependency metadata and path-trigger assumptions with the new
  ownership model

Must not do:

- leave a mixed active model where some supported flows still treat
  `services/shared/contracts/` as the live source of truth

### `DCP-STR4-4` — Docker / bundle / proof asset convergence

Must do:

- make shipped/proved artifacts obtain platform-shared contract assets
  from the package-backed surface
- keep proof and release automation aligned with the same contract asset
  model used in code

Must not do:

- rely on ad hoc copies from `services/shared/contracts/` as the
  supported artifact path

### `DCP-STR4-5` — shared-path retirement + repo guards

Must do:

- add executable guards against new operational/code references to
  `services/shared/contracts`
- narrow `services/shared/` to durable ownership records, docs, or
  archival surfaces only

Must not do:

- break historical migration records that still need to mention the old
  path
- silently allow new live-path regressions

### `DCP-STR4-6` — proof / docs / status alignment

Must do:

- land authority-doc updates in the same change set as the executable
  move
- make the package-backed platform-contract surface the documented
  contributor/operator source of truth

Must not do:

- leave README/plan/ops docs claiming `services/shared/contracts/` is
  still the active supported path if the executable authority has moved

## Recommended implementation order for `DCP-STR4`

1. `DCP-STR4-1`
2. `DCP-STR4-2`
3. `DCP-STR4-3`
4. `DCP-STR4-4`
5. `DCP-STR4-5`
6. `DCP-STR4-6`

Reason:

- the package boundary should exist before Runtime rewires validation
  and contract loading around it
- consumer/workflow adoption should happen before Docker and proof lanes
  finalize the asset path
- repo guards and docs should close the bundle only after the new path
  is executable

Current landed outcomes:

- active platform-shared contracts now live under
  `packages/platform-contracts/contracts/`
- Runtime validation, OpenAPI references, and build-time contract assets
  now resolve through the package-backed surface rather than raw
  `services/shared/contracts` lookups
- Runtime, Coordinator, and Gateway workflow triggers now watch
  `packages/platform-contracts/**` as the live shared-contract surface
- `services/shared/contracts/` is reduced to a historical marker rather
  than an executable source path
- Runtime static guards now reject regressions back to the retired
  shared-contract path

## Landed follow-on task bundle — `DCP-STR5`

Status: LANDED.

This is the post-`DCP-STR4` engineering-structure follow-on.

`DCP-STR4` made platform-shared contracts package-backed.
`DCP-STR5` should remove the remaining repo-layout coupling around
those contracts by making the package publish one supported asset
surface and by converging Runtime, OpenAPI, tooling, and artifact paths
onto it.

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR5-1` | Contract asset manifest + exported package surface | Publish one supported package-owned way to enumerate and resolve platform contract assets so consumers stop hardcoding repo-relative `packages/platform-contracts/contracts/` paths. |
| `DCP-STR5-2` | Runtime contract-asset resolver adoption | Rework Runtime validation and contract-loading paths so platform-owned schemas resolve through the package surface while Runtime-owned contracts stay local to Runtime. |
| `DCP-STR5-3` | OpenAPI / schema-reference normalization | Remove deep repo-relative platform-schema `$ref` assumptions from the supported OpenAPI surface and replace them with a path-stable generation or materialization model. |
| `DCP-STR5-4` | Tooling / audit / generator adoption | Make audit, generator, and proof helpers use the same supported package contract surface rather than scraping the repo layout directly. |
| `DCP-STR5-5` | Distribution / Docker / release asset packaging | Ensure built images, publish/release lanes, and extracted artifacts carry platform contract assets through the supported package model rather than incidental raw source-tree copies. |
| `DCP-STR5-6` | Proof / docs / guard alignment | Replace path-coupled proof expectations and update docs/guards/status so the package surface becomes the executable contract-consumption authority. |

## Acceptance rules for `DCP-STR5`

### `DCP-STR5-1` — contract asset manifest + exported package surface

Must do:

- publish one supported package-owned contract asset surface for code,
  tooling, and build flows
- keep the hand-authored contract files under package ownership

Must not do:

- force consumers to hardcode repo-relative lookups into
  `packages/platform-contracts/contracts`
- create a second hand-maintained contract source tree

### `DCP-STR5-2` — Runtime contract-asset resolver adoption

Must do:

- make Runtime validation/loading obtain platform contract assets
  through the package surface
- preserve Runtime ownership of Runtime-local contracts under
  `services/runtime/contracts/`

Must not do:

- collapse Runtime-owned and platform-owned contracts into one
  filesystem assumption
- make compiled Runtime artifact resolution depend on workspace checkout
  shape

### `DCP-STR5-3` — OpenAPI / schema-reference normalization

Must do:

- remove supported OpenAPI dependence on deep repo-relative `$ref`
  walks into `packages/platform-contracts`
- keep one traceable path from OpenAPI/materialized schema output back
  to the hand-authored package authority

Must not do:

- hand-copy platform schema fragments into a second manually maintained
  OpenAPI authority
- require downstream generators to understand repo-root-relative path
  math

### `DCP-STR5-4` — tooling / audit / generator adoption

Must do:

- make audit/generator/proof helpers consume the supported package
  contract surface
- keep static verification cheap and usable without a running Runtime

Must not do:

- leave review/proof tooling scraping repo layout as the only supported
  contract verification path
- reintroduce platform-contract knowledge through ad hoc file walkers
  in each helper

### `DCP-STR5-5` — distribution / Docker / release asset packaging

Must do:

- make images, publish/release lanes, and extracted artifacts carry the
  platform contract assets through the supported package model
- make source and built-artifact resolution converge on the same
  declared contract surface

Must not do:

- depend on incidental raw source-tree copies as the supported shipping
  model
- make release/install paths rely on workspace-only relative lookups

### `DCP-STR5-6` — proof / docs / guard alignment

Must do:

- replace static proof expectations that encode the current
  repo-relative package contract paths
- update plan/docs/guard surfaces so the supported contract-consumption
  authority is the package surface

Must not do:

- leave repo guards asserting the old path-coupled model
- claim path-independent contract consumption before executable proof
  exists

## Recommended implementation order for `DCP-STR5`

1. `DCP-STR5-1`
2. `DCP-STR5-2`
3. `DCP-STR5-3`
4. `DCP-STR5-4`
5. `DCP-STR5-5`
6. `DCP-STR5-6`

Reason:

- publish the supported contract asset surface before Runtime and
  tooling adopt it
- normalize OpenAPI after the Runtime-side resolver model is explicit
- make packaging follow the declared asset surface rather than inventing
  a second one
- close with proof/docs only after the executable model is real

Current landed outcomes:

- `@datacore/platform-contracts/assets` now publishes the supported
  manifest/resolver surface for package-owned platform contract assets
- Runtime validation/loading consumes package-owned schemas through that
  surface while skipping generated OpenAPI mirror files as
  non-authoritative derivatives
- `contracts/http/openapi.yaml` now references generated local mirrors
  under `contracts/http/_generated/platform-audit-events/` rather than
  deep repo-relative package paths
- Runtime audit/generator/proof helpers now consume the supported
  package surface or the generated mirror model instead of scraping the
  repo layout directly
- the shipped Runtime image now exposes
  `DATACORE_PLATFORM_CONTRACTS_ROOT=/app/packages/platform-contracts/contracts`,
  and the artifact smoke lane verifies that package-root contract path
  plus the generated OpenAPI audit-schema mirror
- repo guards now assert path-independent package consumption rather
  than the old repo-relative package-path model

## Landed follow-on task bundle — `DCP-STR6`

Status: LANDED.

This was the post-`DCP-STR5` engineering-structure follow-on.

`DCP-STR5` removed the remaining repo-layout coupling around platform
contract consumption.
`DCP-STR6` should harden the internal package layer itself so the
workspace packages become maintainable first-class units with explicit
metadata, tests, and proof, rather than mostly source folders with
package names.

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR6-1` | Package-local metadata and contributor surfaces | Add minimal package-local `README.md`, `tsconfig.json`, and ownership notes so each internal package becomes a discoverable maintained unit rather than an implicit source folder. |
| `DCP-STR6-2` | Package export-surface hardening | Make internal package entrypoints explicit and auditable, reducing reliance on ad hoc `./src/*.ts` export wiring and keeping consumers on the declared surface only. |
| `DCP-STR6-3` | Package-local test lanes | Introduce package-owned tests for the shared package set so shared behavior stops being verified only through service-local suites. |
| `DCP-STR6-4` | Workspace proof / install integration | Teach root workspace scripts and CI lanes to include package-local checks so the package layer has an executable verification story at the same authority level as services. |
| `DCP-STR6-5` | Consumer and tooling convergence | Move remaining service/tool assumptions onto package-owned proofs and exported surfaces, shrinking service-local duplication around shared package behavior. |
| `DCP-STR6-6` | Docs / guards / status alignment | Update plan/docs/guards so the internal package layer is documented and enforced as a maintained first-class subsystem, not just an implementation convenience. |

## Acceptance rules for `DCP-STR6`

### `DCP-STR6-1` — package-local metadata and contributor surfaces

Must do:

- give each internal package a minimal contributor-facing description
  and ownership surface
- add package-local TypeScript/config surfaces where package behavior is
  meant to be maintained directly

Must not do:

- create package-local scaffolding that has no enforcement or owner
- treat undocumented source folders as “good enough” package surfaces

### `DCP-STR6-2` — package export-surface hardening

Must do:

- make the supported internal package entrypoints explicit and easy to
  audit
- keep consumers on package exports rather than package file layout

Must not do:

- silently expand the supported package surface through incidental files
- reintroduce `packages/*/src` reach-through as a supported pattern

### `DCP-STR6-3` — package-local test lanes

Must do:

- add package-owned tests for shared mappers, contracts, helpers, and
  client mechanics
- keep service-level integration tests focused on service behavior, not
  all shared-package detail

Must not do:

- duplicate every service test inside packages
- move service-owned behavior into packages just to make package tests
  larger

### `DCP-STR6-4` — workspace proof / install integration

Must do:

- make package-local checks runnable from the supported workspace entry
  points
- align CI/workspace verification with the package layer’s declared
  maintenance contract

Must not do:

- leave package-local checks as optional tribal knowledge
- add a second incompatible verification path just for packages

### `DCP-STR6-5` — consumer and tooling convergence

Must do:

- remove remaining service/tool duplication that exists only because
  packages lack their own proof surfaces
- keep shared behavior proved where it is owned

Must not do:

- create a mixed model where packages exist but services remain the only
  practical place to verify them

### `DCP-STR6-6` — docs / guards / status alignment

Must do:

- document the package layer as an actively maintained subsystem with
  executable guards
- land doc/status updates in the same change sets as the package
  hardening work

Must not do:

- claim packages are first-class units before package-local proof and
  contributor surfaces exist

## Recommended implementation order for `DCP-STR6`

1. `DCP-STR6-1`
2. `DCP-STR6-2`
3. `DCP-STR6-3`
4. `DCP-STR6-4`
5. `DCP-STR6-5`
6. `DCP-STR6-6`

Reason:

- package-local docs/config should exist before proving and enforcing
  them
- the declared package surface should harden before tests and consumers
  converge on it
- workspace/CI integration should follow once package-owned checks
  exist
- docs and guards should close only after the package layer is
  executable as a maintained unit

Current landed outcomes:

- `DCP-STR6-1` landed:
  each internal package now carries package-local `README.md` and
  `tsconfig.json` contributor surfaces, with Runtime static invariants
  enforcing their presence.
- `DCP-STR6-2` landed:
  internal package manifests now export package-root entrypoints instead
  of `./src/*.ts` directly, package-root entrypoint files delegate
  explicitly into `src/`, and Runtime static invariants verify that the
  root entrypoint set matches each package export map and package-local
  TypeScript maintenance surface.
- `DCP-STR6-3` landed:
  each internal package now owns a package-local `bun test` lane under
  `packages/*/tests`, covering shared vocabularies, contract mappers,
  contract-asset resolution, mock-runtime behavior, and Runtime client
  transport mechanics at the package boundary itself.
- `DCP-STR6-4` landed:
  the root workspace now exposes `bun run test:packages` as the
  supported package-check entrypoint, and `runtime-check` CI runs that
  package lane before the Runtime self-contained and DB-backed proof
  lanes.
- `DCP-STR6-5` landed:
  Coordinator integration tests now consume the package-backed mock
  Runtime directly from `@datacore/platform-test-support/mock-runtime`,
  and the duplicate Runtime-side platform-contract package-surface proof
  now lives only in the package-owned test lane so service suites keep
  integration coverage instead of package duplication.
- `DCP-STR6-6` landed:
  plan/docs/changelog/guards now record the package layer as a
  maintained subsystem with explicit package entrypoints, package-local
  tests, a root package-test workspace entrypoint, and CI/runtime
  invariants that enforce that model.

Verification:

- root: `bun run test:packages`
- root: `bash scripts/check-docs.sh`
- `services/runtime`: `bun run check`
- `services/runtime`: `bun test tests/invariants/static/package-exports.test.ts tests/invariants/static/package-test-lanes.test.ts`
- `services/coordinator`: `bun run typecheck`
- `services/gateway`: `bun run typecheck`

## Acceptance rules

### `DCP-STR2-1` — workspace layer

Must do:

- add a root workspace manifest
- give internal packages explicit names and ownership
- make service builds resolve shared code through the workspace graph

Must not do:

- change service roles
- require split-repo checkouts for internal packages

### `DCP-STR2-2` — Runtime contracts package

Must do:

- centralize Runtime route constants, generated wire types, and pure
  contract mappers
- keep Runtime published contracts as the authority

Must not do:

- move Runtime lifecycle rules into the package

### `DCP-STR2-3` — Runtime client package

Must do:

- centralize shared Runtime HTTP/MCP client mechanics
- reduce large service-local client duplication in Coordinator and
  Gateway
- keep service-specific orchestration/policy logic local

Must not do:

- collapse all service logic into one shared library

### `DCP-STR2-4` — Runtime hotspot reduction

Must do:

- continue splitting Runtime-local lifecycle and transport hotspots
- keep Runtime as the only lifecycle enforcement owner

Must not do:

- export Runtime business rules as shared package behavior

### `DCP-STR2-5` — test-support package

Must do:

- move reusable test fixtures/builders into an internal package
- reduce the amount of product behavior reimplemented in mocks
- increase real Runtime-backed integration evidence for high-risk paths

Must not do:

- eliminate fast local tests entirely

### `DCP-STR2-6` — vocabulary + proof

Must do:

- share only stable cross-service lifecycle enums
- add proof gates for package-boundary correctness
- land docs and plan updates in the same change

Must not do:

- create a second lifecycle authority outside Runtime

## Recommended implementation order

1. `DCP-STR2-1`
2. `DCP-STR2-2`
3. `DCP-STR2-3`
4. `DCP-STR2-4`
5. `DCP-STR2-5`
6. `DCP-STR2-6`

Reason:

- the workspace/package graph must exist before consumers can adopt it
- contracts should move before client implementations
- Runtime-local hotspot reduction is safer after the package boundaries
  are explicit
- proof/doc alignment should close the bundle after the structure is
  real

## Short answer

The current split into `services/runtime`, `services/coordinator`, and
`services/gateway` is correct.

The current weakness is that the **product boundary is stronger than the
code boundary**:

- Runtime still concentrates too much lifecycle behavior in one service
  file
- Coordinator and Gateway still consume shared code through relative
  source paths rather than a real internal package boundary
- tests still carry partial reimplementations of Runtime behavior
- some lifecycle vocabulary is still shared by convention rather than
  by package-level ownership

That shape can support the current slices, but it will scale poorly for
larger multi-team work.

## Current structural issues

### 1. Runtime lifecycle authority is still too concentrated

Runtime should remain the lifecycle truth owner, but too many concerns
still converge in `services/runtime/src/features/tasks/service.ts`:

- lifecycle gates
- evidence validation
- review verdict handling
- task-team-state read assembly
- lease handling
- task listing and replay-facing behavior

That concentration increases change risk and makes one file the de
facto merge hotspot for lifecycle work.

### 2. Shared code needed package ownership rather than filesystem reach-through

This gap is what `DCP-STR2` closed.

The old `services/shared/src/` phase was useful as an intermediate
step, but it was still a filesystem dependency rather than a real
package boundary. The current package layer replaces that with explicit
ownership under `packages/runtime-contracts`,
`packages/runtime-client`, `packages/platform-test-support`, and
`packages/lifecycle-vocabulary`.

### 3. Coordinator still carries a partial Runtime model

Coordinator correctly depends on published Runtime contracts, but it
still defines service-local Runtime task/event response types and local
task-selection rules. That means a Runtime contract or lifecycle change
still tends to fan out into Coordinator code changes rather than being
absorbed by one shared client layer.

### 4. Test support duplicates product behavior

`services/coordinator/tests/support/mock-runtime.ts` is valuable, but
it is large enough to behave like a second Runtime implementation.

For a bigger codebase, that creates three problems:

- contract drift between mock and real Runtime
- false confidence from green tests against stale behavior
- duplicated maintenance whenever lifecycle rules change

### 5. Lifecycle vocabulary is not fully package-owned

Runtime has the authoritative phase / action / verdict vocabulary, but
not every consumer imports that vocabulary through a stable shared code
surface. Gateway in particular still treats lifecycle context mostly as
loose optional strings.

### 6. The repo has no real workspace package layer yet

There is no root workspace manifest today. The repo has three service
`package.json` files, but no internal package graph that makes shared
dependencies first-class.

That is acceptable during migration, but it is not the right steady
state for a larger multi-service codebase.

## Boundary rule

The most important rule is:

**share contracts, clients, and vocabulary; do not share service-owned
behavior.**

That means:

- Runtime keeps lifecycle truth and enforcement
- Coordinator consumes Runtime contracts and orchestrates from Runtime
  truth
- Gateway consumes Runtime auth/audit contracts and remains governance
  infrastructure
- shared packages may expose types, path constants, serializers,
  generated clients, and test fixtures
- shared packages must not quietly move Runtime business rules into a
  cross-service library

## Recommended target shape

The next practical monorepo shape should keep the three services but add
a real package layer:

```text
datacore/
  services/
    runtime/
    coordinator/
    gateway/

  packages/
    runtime-contracts/
    runtime-client/
    lifecycle-vocabulary/
    platform-test-support/
```

### `packages/runtime-contracts`

Owns:

- generated TypeScript types from Runtime HTTP / MCP contracts
- path constants for published Runtime routes
- wire-shape mappers that are projections of Runtime contracts

Must not own:

- Runtime decision logic
- task readiness rules
- Coordinator routing behavior

### `packages/runtime-client`

Owns:

- reusable Runtime HTTP / MCP client primitives
- auth headers, error normalization, and response mapping
- one supported client contract for Coordinator, Gateway, and future
  front-door surfaces

This should replace service-local hand-built Runtime clients where the
behavior is the same.

### `packages/lifecycle-vocabulary`

Owns only the vocabulary that is genuinely cross-service and stable:

- task phases
- task actions
- review verdict enums
- lifecycle blocker category enums

This package should stay intentionally small. If a rule needs Runtime
state to evaluate, it belongs in Runtime, not here.

### `packages/platform-test-support`

Owns:

- contract-faithful fixtures
- response builders
- reusable fake payload generators
- minimal protocol-level mocks

It should **not** become a second full Runtime. Prefer test builders and
recorded fixtures over reimplementing more Runtime behavior in test code.

## Ownership rules by area

### Runtime

Runtime should own:

- lifecycle enforcement
- task replay semantics
- task-team-state assembly
- claim/lease rules
- review-verdict recording
- decision-readiness gates

Runtime should export:

- contracts
- generated types
- path constants
- read-model serializers where consumers need the projected shape

### Coordinator

Coordinator should own:

- polling
- claiming through Runtime contracts
- worker selection
- retries, escalation, and dispatch
- session-selection policy

Coordinator should not own:

- lifecycle readiness rules
- approval truth
- alternate task-team-state models

### Gateway

Gateway should own:

- caller identity resolution through Runtime
- policy enforcement
- provider adapter selection
- usage / governance audit emission

Gateway should not own:

- lifecycle truth
- worker routing
- its own lifecycle vocabulary beyond passive attribution fields

## Migration order

The migration should be incremental.

### Step 1. Add a real workspace layer

Create a root workspace manifest and move `services/shared/src` into
real internal packages under `packages/`.

Do this first so every later refactor lands on explicit package
boundaries rather than more relative imports.

### Step 2. Extract contract-only packages

Move these first because they have the lowest ownership risk:

- Runtime HTTP path constants
- generated Runtime response/request types
- pure wire-shape mappers

This should replace imports like `../../../shared/src/...`.

### Step 3. Replace service-local Runtime client shadows

Make Coordinator and Gateway consume one supported internal client
package rather than defining parallel Runtime response shapes.

The goal is not to share all logic. The goal is to centralize the
mechanical client work so service code can stay focused on orchestration
or governance.

### Step 4. Shrink Runtime lifecycle hotspots

After package boundaries exist, continue splitting
`services/runtime/src/features/tasks/service.ts` by responsibility:

- lifecycle write commands
- lifecycle read models
- lease operations
- review-verdict commands
- readiness evaluation

Keep those modules Runtime-local. Do **not** move them into shared
packages.

### Step 5. Reduce mock-Runtime scope

Replace the biggest chunks of `mock-runtime.ts` with:

- contract-level fixture builders
- minimal route stubs
- more real Runtime-backed integration tests for lifecycle paths

For the highest-risk paths, prefer real Runtime integration over larger
test doubles.

### Step 6. Tighten vocabulary sharing

Move the truly shared lifecycle enums into a small package and make
Gateway stop treating lifecycle metadata as arbitrary strings when the
platform already has canonical values.

## Practical rules for contributors

When adding a new cross-service field or route:

1. change the Runtime contract first
2. update the shared contract/client package
3. update consumers to import the package, not retype the shape
4. add at least one real integration proof on the consuming side

When adding a new lifecycle rule:

1. put enforcement in Runtime
2. expose readback through Runtime-owned surfaces
3. let Coordinator follow Runtime truth
4. keep Gateway passive unless the change is explicitly governance-only

When adding tests:

- prefer real Runtime-backed integration for lifecycle behavior
- use mocks for transport isolation, not as a second lifecycle engine

## Non-goals

This recommendation does **not** propose:

- merging Runtime, Coordinator, and Gateway into one service
- moving lifecycle enforcement out of Runtime
- turning `packages/` into a generic framework playground
- over-abstracting before the current migration and cutover work lands

## Practical conclusion

For a larger project, Datacore should stay a monorepo, but it should no
longer rely on service-to-service source imports and large test doubles
as the main distribution mechanism.

The steady-state model should be:

- services own behavior
- packages own contracts and reusable client/tooling surfaces
- Runtime remains lifecycle truth
- Coordinator and Gateway depend on Runtime through explicit internal
  packages rather than implicit filesystem reach-through
