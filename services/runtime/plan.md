# Datacore Runtime Implementation Plan

This file is the **committed implementation-control document** for
`datacore-runtime`.

It exists so implementation order, consistency rules, and slice
acceptance do **not** live only in session state. Session `plan.md`
files can mirror active work, but this file is the durable repo copy.

## What this file is and is not

- **Is:** the durable build order and implementation discipline for the
  runtime
- **Is:** the place to record slice sequencing once it is stable enough
  to matter across sessions
- **Is not:** customer documentation
- **Is not:** operator documentation
- **Is not:** a backlog of speculative future files

## The implementation control system

Consistency does not come from memory. It comes from a small set of
canonical artifacts:

| Concern | Source of truth | Changes when |
| --- | --- | --- |
| Locked names, repo shape, module boundaries | `README.md`, `docs/architecture/DIRECTORY.md`, `src/platform/contracts/endpoints.ts` | only with an ADR |
| Product shipping scope | `docs/product/v1-scope.md` | shipped scope changes |
| Product licensing and distribution posture | `docs/product/licensing-and-distribution.md` + ADR 0007 + `EULA.md` + `RELEASES/<version>.md` | commercial distribution stance or governing terms change |
| Shipping artifact shape | `Dockerfile` + ADR 0006 + `scripts/build-customer-bundle.ts` | the customer delivery artifact or packaging boundary changes |
| Event semantics | `docs/architecture/event-model.md` + `contracts/event-schemas/` + `../../packages/platform-contracts/contracts/audit-events/` + `src/platform/events/types.ts` | a slice adds or changes an event type |
| Shared numeric bounds | `src/platform/contracts/bounds.ts` (derived from contracts at startup) | a contract publishes a new bound |
| Public HTTP surface | `docs/architecture/api-surface.md` + `contracts/http/` + `src/platform/contracts/endpoints.ts` (registry) | a slice adds or changes a route |
| Public MCP surface | `docs/architecture/api-surface.md` + `contracts/mcp/` (loaded directly by runtime) | MCP transport work starts or changes |
| Architectural decisions | `docs/decisions/` (every Accepted ADR is binding within scope) | a Locked Name, contract authority, transport, or core guardrail changes |
| Cross-component platform plan | `../../plan.md` (centralized platform plan + imported service plans under `services/*/plan.md`) | a Runtime horizon shifts because the platform plan changed |
| Cross-component platform design and ADRs | `../../docs/architecture/component-interaction-model.md` + `../../docs/decisions/0008…0012` | cross-component identity, audit, topology, compatibility, or claim-contract rules change |
| Build order and slice sequencing | this file | a slice proves the order should change |
| Active execution details | Datacore task history + session state | every slice |
| Regression memory | `tests/`, `bun run audit drift`, CI gates in root `.github/workflows/runtime-check.yml` | every slice |

## Non-negotiable build rules

1. **Build vertical slices, not file batches.**
2. **Add only the minimum contracts each slice needs.**
3. **HTTP comes before MCP.** MCP is a later transport over the same
   feature services.
4. **Derived projections arrive only when earned.** Do not build them
   before scan-and-replay becomes an actual problem.
5. **No file-level TODO scaffolds.** Deferred work belongs in tasks, not
   empty files.
6. **Reuse legacy code as a quarry, not a foundation.** Port behavior and
   tests behind new contracts; do not import old structure.
7. **Every slice must end in running proof.** A slice is not complete
   until the path works end to end and has a regression test.
8. **Docs are updated only when a slice proves a durable rule change.**

## Verification-surface remediation task — `DCR-VS1`

`DCR-VS1` is a narrow proof-surface remediation task, not a new product
feature bundle.

It exists because the runtime was truthfully split into two kinds of
coverage:

- self-contained static/platform/integration checks that should run in a
  clean agent checkout
- DB-backed e2e/integration/runtime-invariant checks that require
  `DATACORE_TEST_DATABASE_URL`

The old default `bun test` contract mixed both lanes under one command,
which made `bun run check` fail immediately in clean environments even
when the self-contained verification surface was healthy.

### Task statement

| Task | Goal | Proof anchor |
| --- | --- | --- |
| `DCR-VS1` | Restore an honest local verification contract: keep `bun run check` self-contained, move DB-required suites under explicit `test:db` / `check:db`, and make root CI run both lanes | `bun run check` green without `DATACORE_TEST_DATABASE_URL`; root `.github/workflows/runtime-check.yml` runs self-contained lane plus `bun run test:db` with Postgres service |

### Acceptance

- `bun run check` stays the default clean-checkout proof surface:
  typecheck + audit drift + self-contained tests only.
- Every DB-backed suite remains executable and required, but under an
  explicit command (`bun run test:db` or `bun run check:db`) rather
  than hidden inside the default lane.
- Root CI uses the DB-backed lane so coverage is not silently dropped.
- Docs and agent instructions describe the two lanes consistently.

### Completion record

- `package.json` now splits the proof surface into self-contained
  `test` / `check` and explicit DB-backed `test:db` / `check:db`.
- Root `.github/workflows/runtime-check.yml` now runs `bun run check`
  first and then `bun run test:db` against Postgres-backed CI.
- Runtime docs and agent instructions now describe the split honestly.

## Ordered slice map

The committed slice order for v1 is:

| Slice | Goal | Main output |
| --- | --- | --- |
| 1 | `log_event` end to end | real HTTP append/read round-trip against Postgres |
| 2 | `search` end to end | Postgres FTS-backed search route |
| 3 | task lifecycle | start/update/complete/block/fail over events |
| 4 | derived facts/projections | tables and projection logic only when slice 3 needs them |
| 5 | `warm_start` | context assembly over the existing event/task substrate |
| 6 | MCP transport | `/mcp` over the same feature services already proven through HTTP |
| 7 | contract source-of-truth | registry + generated contracts + runtime validator + CI drift gates |

Slices after 6 follow the same rules: each new slice must justify which invariant it extends, which contract it changes, and which test proves it.

## Release-bar bundle — DCR-RB1 through DCR-RB6

After slices 1-7 and the post-Slice-7 hardening passes, the next
committed bundle was the **release-bar bundle**. This is intentionally
not a speculative Slice 8. It adds no new product surface. Its job was
to prove that the shipped v1 surface satisfies `SETUP.md` §6 from the
customer's point of view.

The bundle maps one-to-one to the six release-bar boxes:

| Task | Goal | Proof anchor |
| --- | --- | --- |
| DCR-RB1 | Customer install from `SETUP.md` with Docker Compose and no vendor help | local install path + release-bar box 1 |
| DCR-RB2 | Two MCP clients connected to one runtime with shared-state proof | release-bar box 2 |
| DCR-RB3 | Event write → search recovery → bounded audit read proof | release-bar box 3 + `GET /api/v1/events` verification |
| DCR-RB4 | Useful `warm_start` proof from real stored project history | release-bar box 4 |
| DCR-RB5 | Shared task handoff proof plus stale customer-doc cleanup | release-bar box 5 + `SETUP.md` truthfulness |
| DCR-RB6 | Privacy/custody proof for prompts, memory, logs, and secrets | release-bar box 6 |

### Completion record

The release-bar bundle is complete locally as of 2026-04-25.

- `scripts/release-bar.ts` is the executable six-box proof, run locally
  via `bun run release-bar`
- the proof uses the real customer-facing image and the shipped HTTP/MCP
  routes, not test-only shims
- the customer-facing docs (`README.md`, `SETUP.md`, `USER-GUIDE.md`,
  bundle guide) were updated to the release-bundle-first install path

### Bundle acceptance

The bundle is complete only when all of the following are true:

- `SETUP.md` remains truthful about the shipped runtime surface and the
  customer can follow it without vendor intervention.
- The six release-bar boxes are executable as one automated proof,
  locally via `bun run release-bar` and in CI via root
  `.github/workflows/runtime-release-bar.yml`.
- The proof uses the real customer-facing runtime image and routes,
  not test-only shims.
- No new feature route, tool, or contract is added under the label of
  this bundle.

## Release-closure bundle — DCR-RC1 through DCR-RC6

After the release-bar bundle proved the customer-visible six-box path,
the next committed bundle was the **release-closure bundle**. This is
still not a speculative new slice. Its job was to remove the last drift
between "locally proven" and "truthfully shippable as a published
artifact."

The bundle maps one-to-one to the release-closure tasks:

| Task | Goal | Proof anchor |
| --- | --- | --- |
| DCR-RC1 | Make `bun.lock` mandatory and remove stale no-lockfile paths | `Dockerfile` frozen-lockfile build + DB-backed `bun run check:db` / root `runtime-check` CI |
| DCR-RC2 | Align the canonical container image name and publish path | `package.json` release metadata + `bun run audit drift` |
| DCR-RC3 | Make runtime versioning single-source across shipped surfaces | `src/platform/contracts/runtime-identity.ts` + `bun run generate:contracts` |
| DCR-RC4 | Turn backup/restore into executable operator proof | `bun run backup-restore-proof` |
| DCR-RC5 | Add executable observability proof for `/health`, `/ready`, `/metrics`, and log shape | `bun run observability-proof` |
| DCR-RC6 | Verify the published-image release path before calling the runtime shippable | root `.github/workflows/runtime-publish.yml` + published-digest proof steps |

### Completion record

The release-closure bundle is complete locally as of 2026-04-25.

- `bun.lock` is mandatory in the build path and checked by the normal
  local `bun run check` surface plus the DB-backed root
  `runtime-check` CI lane
- runtime version and canonical image repository are single-source from
  `package.json` and wired through runtime identity, docs, and workflows
- `bun run backup-restore-proof` and `bun run observability-proof` are
  the executable operator proofs
- root `.github/workflows/runtime-publish.yml` is wired to verify the
  published image digest through the same release-bar, backup/restore,
  and observability proofs after push

The remaining step after local closure is operational rather than
implementation: a real tagged publish run against GitHub/GHCR must
succeed to create the external ship proof for a specific release.

### Bundle acceptance

The bundle is complete only when all of the following are true:

- Build reproducibility depends on a checked-in `bun.lock` and fails
  loud if the lockfile is missing or stale.
- The canonical image repository and service/runtime identity are
  single-source and drift-checked across code, docs, and workflows.
- Operator claims in `docs/operations/` are backed by executable
  proofs, not prose-only recovery or observability instructions.
- The publish workflow verifies the **published** image digest through
  the same release-bar, backup/restore, and observability proofs that
  are used locally.
- No new feature surface is added under the label of this bundle.

## First-customer-readiness bundle — DCR-FCR1 through DCR-FCR5

After the release-bar and release-closure bundles prove the runtime is
shippable, the **first-customer-readiness bundle** closes the gap
between "shippable" and "supportable for 30+ days without vendor
SSH or screenshares." Like RB and RC, it adds **no new product
feature surface**; it extends the operational surface a customer
needs to actually operate the runtime.

This bundle is a prerequisite for `DCR-CF1` (30-day customer-flywheel
proof) — without it, every customer issue forces a vendor screenshare
which kills both your time and the privacy story.

| Task | Goal | Proof anchor |
| --- | --- | --- |
| DCR-FCR1 | Operator CLI surface (`datacore status` / `migrate` / `export-events` / `rotate-key`) dispatching to the same feature services HTTP and MCP use | CLI binary embedded in image; integration test per subcommand against the compose stack; surface-parity-style invariant test asserts CLI subcommands map to a CLI registry |
| DCR-FCR2 | Self-service `datacore diagnose` produces a redacted bundle (runtime identity, schema version, recent events sample, health/ready snapshots, env keys with values masked, log tail) | Integration test asserts no secret value or event content appears verbatim; redaction rules documented in `docs/operations/` |
| DCR-FCR3 | Tested upgrade path between adjacent released versions | `bun run upgrade-proof` builds prior-released image, populates real data, applies new image to same Postgres volume, runs migrations, asserts data intact and release-bar still passes; runs in CI for every tagged release |
| DCR-FCR4 | Controlled-restart credential rotation procedure for `DATACORE_HTTP_API_KEY`, `DATACORE_ENCRYPTION_KEY`, and `POSTGRES_PASSWORD` | Documented runbook + `bun run rotate-proof` rotates each credential with a controlled runtime restart, asserts runtime health plus preserved data, publishes a bounded downtime claim, and explicitly records `DATACORE_ENCRYPTION_KEY` as reserved/not yet backing shipped at-rest encryption; `rotate-key` CLI from FCR1 wraps the procedure |
| DCR-FCR5 | Customer-readable `RELEASES/<version>.md` per tagged release, separate from engineering `CHANGELOG.md`, with mandatory customer-facing sections | Release-bar gate and customer-bundle generation fail if the current release note file is missing or if any of `Added`, `Changed`, `Removed`, `Security`, or `Upgrade procedure` is empty |

### Bundle acceptance

- Each task ships **executable proof**, not prose-only.
- The bundle adds **no new product feature surface** (consistent with
  RB and RC).
- A customer can complete one full operational cycle — install →
  diagnose an issue → upgrade to the next minor release → rotate
  credentials — without vendor intervention. This is what unblocks
  `DCR-CF1`.
- `bun run check` remains green for the self-contained lane, and any
  DB-backed coverage needed by the new operational surface remains green
  through `bun run check:db` / root CI, so CLI cannot drift away from
  its registry the way HTTP and MCP cannot.

### Completion record so far

- `DCR-FCR1` is complete locally: the shipped `datacore` binary now
  exposes the operator CLI surface with parity tests and compose-stack
  proof.
- `DCR-FCR2` is complete locally: `datacore diagnose` emits a redacted
  support bundle, with integration coverage proving raw secrets and raw
  event content do not leak.
- `DCR-FCR3` is complete locally once `bun run upgrade-proof` is green:
  the adjacent-version upgrade path is proven against the same Postgres
  volume and wired into tagged-release CI.

### Explicitly out of scope for this bundle

- New product features deepening memory / context / tasks — belongs
  to a future feature bundle.
- Second backend or adapter contract — belongs to the
  backend-orthogonality bundle below.
- Managed control plane / SaaS tier — long-term horizon only,
  requires evidence and a superseding ADR.

## Internal-dogfooding bundle — DCR-DF1 through DCR-DF6

The **internal-dogfooding bundle** is the migration path from the legacy
AI-team Datacore office (`~/Developer/datacore/`) into this runtime. It
is not a blind parity port. `DCR-DF1` audited the real legacy usage and
showed that the gap is narrower than the original migration draft
assumed.

This bundle depends on the first-customer-readiness bundle because DF3
reuses the exported-event operational surface from `DCR-FCR1`. It can
run in parallel with backend-orthogonality because the migration work is
about office behavior and compatibility, not second-backend validation.

| Task | Goal | Proof anchor |
| --- | --- | --- |
| DCR-DF1 | Compatibility audit of real legacy usage | `docs/archive/runtime-migration/df1-audit.md` with use counts, keep/map/drop calls, and answers to the migration design questions |
| DCR-DF2 | Narrow runtime parity slice: add `conversation`, `session_briefing`, `get_questions`, and make the `deep_search` posture explicit | `bun run check` green; contracts, surface parity, and docs updated; the `deep_search` path is either implemented or documented as a cutover gate |
| DCR-DF3 | Snapshot import primitive from legacy into runtime, with synonym normalization, `project` backfill, and anomaly quarantine | import proof against a fresh runtime instance with translated-event counts and query/projection parity checks |
| DCR-DF4 | Compatibility bridge that preserves legacy write ergonomics without widening runtime product surface | one-agent bridge soak with zero unexplained write divergence and no unsupported-tool dead ends |
| DCR-DF5 | Multi-agent dual-write soak and parity checks on the supported migrated surface | 30-day drift checks with equivalent results for the supported read/write surface |
| DCR-DF6 | Read cutover to runtime for the supported surface, with legacy left read-only/archive for rollback and any explicitly deferred capability | 30-day regression-free cutover and startup docs/configs updated to the runtime endpoint |

### Bundle acceptance

- `DCR-DF1` is complete before any follow-on DF task opens.
- New runtime surface in `DCR-DF2` is limited to the audited real gaps:
  `conversation`, `session_briefing`, `get_questions`, and the explicit
  `deep_search` decision.
- Legacy compatibility synonyms belong in DF3/DF4 translation code, not
  in the commercial runtime contract.
- No team data is lost during the migration path. Legacy remains the
  system of record until DF6 closes, then becomes a read-only archive.
- `DCR-CF1` closes only when the dogfooding path has produced the
  sustained real-usage evidence the product story claims.

### Completion record so far

- `DCR-DF1` is complete: the audit artifact is
  `docs/archive/runtime-migration/df1-audit.md`, and it narrowed the true gap to four
  items instead of the broader legacy surface.
- `DCR-DF2` is complete: runtime now accepts `conversation` and
  `session_briefing`, MCP now exposes `get_questions`, and the docs make
  the `deep_search` cutover gate explicit.
- `DCR-DF3` is complete locally: `src/admin/migration/legacy-import.ts`
  plus `scripts/import-legacy-snapshot.ts` provide the one-shot import
  path, `tests/integration/legacy-import.integration.test.ts` proves
  idempotent rerun plus task/search/facts/question parity, and
  `docs/archive/runtime-migration/df3-import.md` records the normalization and
  backfill rules.
- `DCR-DF4` implementation is now landed locally:
  `src/admin/migration/legacy-bridge.ts` plus
  `scripts/legacy-bridge.ts` translate the culled legacy helper writes
  into runtime events/tasks without widening the public surface, and
  `tests/integration/legacy-bridge.integration.test.ts` proves the
  representative one-agent workflow. The real seven-day bridge soak is
  still the remaining acceptance gate before DF4 can be called closed.

## Backend-orthogonality bundle — DCR-BO1 through DCR-BO5

The **backend-orthogonality bundle** turns the "deployment mode and
backend choice are orthogonal" design promise (ADR 0001) from
narrative into runtime fact. Today only the Postgres backend is
wired; the SQLite, Cosmos, blob, and Azure-AI-Search adapter
directories are deliberate `.gitkeep` reservations. Until at least
one second backend passes the same e2e proofs as Postgres, the
orthogonality is unverified.

This bundle anchors the mid-term horizon's orthogonality goal. It is
ordered after first-customer-readiness because the export/import
primitives FCR1 ships are the foundation for the cross-backend
migration proof in BO5.

| Task | Goal | Proof anchor |
| --- | --- | --- |
| DCR-BO1 | Adapter contract formalization — exported `StorageAdapter` interface in `src/adapters/storage/contract.ts` covering append, list events, search, project facts, rebuild facts, and append-only enforcement | Postgres adapter is type-checked against the interface; invariant test asserts the interface is the only place adapter signatures are defined; `docs/architecture/adapter-contract.md` documents it |
| DCR-BO2 | Adapter conformance test suite — same end-to-end scenarios for every backend (append, read-back, search, projection rebuild, append-only enforcement, transactional event-with-projection) | `tests/adapters/conformance/` runs each scenario against any registered adapter; Postgres passes today; suite is part of the DB-backed `bun run check:db` / root CI lane |
| DCR-BO3 | SQLite second-backend implementation passing the BO2 conformance suite end to end | `src/adapters/storage/sqlite/` replaces the `.gitkeep`; one slice-style e2e runs against `deploy/compose/docker-compose.sqlite.example.yml`; search uses SQLite FTS5; append-only enforced via trigger equivalent to `datacore_prevent_event_mutation` |
| DCR-BO4 | Backend selection via `DATACORE_STORAGE_BACKEND` and `DATACORE_SEARCH_BACKEND` config; unknown values rejected at config validation, not at first request | Config validation enum sourced from the adapter registry; integration test boots Postgres-backed and SQLite-backed variants from the same image; release-bar runs against both backends in CI |
| DCR-BO5 | Cross-backend migration proof. The export half ships under FCR1; this task adds `datacore import-events` (idempotent replay) plus the end-to-end equality proof | `bun run cross-backend-migration-proof` exports from a populated Postgres-backed stack, imports into a fresh SQLite-backed stack, runs facts rebuild, and asserts equality of event log and projected facts; runbook in `docs/operations/backend-migration.md` |

### Bundle acceptance

- The Postgres adapter remains the v1 default; nothing about
  customer-facing defaults changes.
- Both backends pass the **same** conformance suite (BO2). Skipping
  scenarios per backend is forbidden.
- `release-bar` runs against both backends in CI. A change that
  green-tests Postgres but breaks SQLite must fail CI.
- The bundle adds no new HTTP route, MCP tool, or feature surface;
  it only proves the existing surface works against a second
  backend.
- Cosmos and Azure-AI-Search remain reservations until a separate
  bundle justifies them under the same conformance discipline.

### Explicitly out of scope for this bundle

- Cosmos backend / Azure-AI-Search backend — these are v1.1+ enterprise-tier
  candidates per `DIRECTORY.md`; this bundle proves the contract,
  not every backend it can host.
- Multi-backend simultaneous operation (one runtime talking to two
  backends at once). The contract is "one backend per runtime"; the
  migration path in BO5 is the answer to "I picked the wrong one."
- Backend-specific feature parity beyond the conformance suite. If
  Postgres FTS supports something SQLite FTS5 doesn't, the feature
  surface adapts to the lowest common denominator or earns its own
  ADR.

## Horizons

### Platform-1 contract gate

The fresh Coordinator/Gateway design is not an implementation shortcut
around Runtime discipline. Before any component repo or Runtime slice
claims "platform" behavior beyond standalone Runtime, the contract set
must be explicit:

- ADR 0008 — **Accepted**: per-agent identity and forwarded auth
- ADR 0009 — **Accepted**: platform audit vocabulary
- ADR 0010 — **Accepted**: deploy topology and component discovery
- ADR 0011 — **Accepted**: independent versioning and compatibility
  matrix
No Coordinator or Gateway implementation work should be treated as committed product work until ADR 0009 through ADR 0011 are accepted or superseded in the same change.

The platform-level plan that owns the cross-component build order is `../../plan.md`. Runtime horizons in this file must stay consistent with that plan; if the two diverge, the platform plan is authoritative for cross-component sequencing and this file is authoritative for Runtime-internal sequencing.

### Platform-2 Runtime prerequisites

Platform-2 is now closed in the Runtime repo. Landed work:

- `DCR-IDENTITY-1` closed: per-agent token source-match e2e, forwarded-agent rejection without scope, no-route-bypass invariant, published `../../packages/platform-contracts/contracts/auth/_auth.json`, and OpenAPI auth/403 updates
- the eight platform audit event schemas from ADR 0009 are published under `../../packages/platform-contracts/contracts/audit-events/`
- `src/platform/events/types.ts` now includes the `coordination_*` and `gateway_*` families
- one e2e proves a Coordinator-style event append and one proves a Gateway-style event append through the shared Ajv append path
- the atomic task-first claim/lease HTTP+MCP surface is shipped, and ADR 0012 records the chosen semantics: expiry + optional explicit release, no heartbeat in v1

Task IDs for Platform-2 are created on the Datacore task board when the slice opens; they are not invented in advance. The acceptance gate is that ADRs 0009 / 0010 / 0011 move from Proposed to Accepted in the same set of changes, with any amendments captured.

This file is procedural; horizons sit here to give the slice and bundle work a shared reference frame, not to replace it. **Horizons name what must become true; the slice and bundle sections name what must be built.** A horizon does not bind slice rules — it informs which bundle opens next.

Promotion between horizons follows the same discipline as promotion to `docs/`: a horizon advances when its predecessor is *proven*, not when it is wished forward. Speculative items beyond the long-term horizon do not belong in this file; they live as Datacore tasks until evidence demands they move here.

### Short-term — *ship-readiness* (locally complete)

Goal: a customer can install Datacore from the published artifact and satisfy `SETUP.md` §6 without vendor intervention.

Completed work:

- `DCR-SEC1` — GHCR visibility verified private

- `DCR-SEC2` — compiled shipping image is the default customer artifact; `/app/src` is omitted from the final image

- `DCR-UX1` — `bun run init` / `scripts/first-boot.sh` provide the one-command first boot and keep generated secrets aligned

- `DCR-RB1` … `DCR-RB6` — release-bar bundle completed locally

- `DCR-RC1` … `DCR-RC6` — release-closure bundle completed locally Remaining release operation:

- run a real tagged publish workflow and record the published digest as the external ship proof for that release

Exit criterion: a real tagged release publishes the private commercial artifact, the workflow verifies the published digest through the same proof scripts used locally, and the published image contains no readable TypeScript source.

### Mid-term — *empirical value and orthogonality*

Goal: the design promise of "deployment mode and backend choice are orthogonal" becomes a runtime fact, and every value-prop claim (token savings, multi-agent handoff, cumulative learning) is backed by one real customer's 30 days of activity rather than narrative.

Anchor work:

- `DCR-FCR1` … `DCR-FCR5` — first-customer-readiness bundle (above); prerequisite for `DCR-CF1`
- `DCR-CF1` — 30-day customer-flywheel proof; depends on RB and FCR bundles closing
- `DCR-BO1` … `DCR-BO5` — backend-orthogonality bundle (above); turns the orthogonality promise into runtime fact via SQLite as the second backend
- The compiled shipping image from ADR 0006 remains the default shipped artifact; interpret-mode is reserved for development
- Operator metrics deepen beyond the observability proof into
  customer-facing dashboards over `/metrics`

Mid-term Runtime work proceeds **concurrently with Coordinator's buildout**
in `../coordinator/`, not before
or after. The
Runtime + Coordinator topology row in the platform compatibility
matrix at `../../plan.md` becomes `supported`
only when Runtime CI validates that exact row, which requires both
Coordinator MVP and Runtime mid-term work to have produced their
pieces.

Exit criterion: at least one customer (or internal pilot) has run
Datacore for 30+ calendar days, accumulated meaningful event volume
across at least two MCP clients, and produced a written readout of
which features earned their next 30 days; both Postgres and SQLite
backends pass `release-bar` in CI on every PR.

### Long-term — *durability and ecosystem*

Goal: Datacore becomes the default customer-hosted shared-memory
layer for MCP-native AI teams. This horizon is intentionally
under-specified — items advance into it only when mid-term evidence
demands them.

Candidate work, in evidence-required order:

- A second feature beyond memory / context / tasks. Likely candidates
  remain evaluation/audit tooling and additional feature deepening,
  but the choice is gated on which the first customers ask for, not
  on which is intellectually appealing. The "lightweight
  orchestration" candidate has been promoted out of Runtime-internal
  long-term and into the platform plan as **Datacore Coordinator**
  (see `../coordinator/plan.md`);
  Runtime's role for that work is to expose the claim/lease and audit
  surface in Platform-2, not to host workflow logic itself.
- Optional managed control plane for customers who want vendor-issued
  upgrades without losing the customer-hosted data boundary.
- Framework-kernel split. `DIRECTORY.md` already records that this is
  a Phase 2+ decision contingent on paying customers demanding
  extensibility; this horizon is the only place that condition can
  fire.
- Reference deployments in regulated verticals where the
  customer-hosted posture is the procurement unlock.

What is **not** on this horizon and should not drift onto it without
an ADR: a public-source open-core release, a vendor-hosted SaaS tier,
or a plugin marketplace. Each is explicitly excluded by the current
product shape (see `README.md` and `DIRECTORY.md`'s "intentionally
not doing" list); reversing any of them requires a superseding ADR
in the same change.

## Slice 1 — `log_event` end to end

### Goal

Prove the runtime can accept an authenticated HTTP request, validate it, assign server-owned envelope fields, persist the event to Postgres, and read it back.

### Minimum contract artifacts

- `contracts/event-schemas/_envelope.json`
- `contracts/event-schemas/note.json`
- `contracts/http/_error.json`
- minimal OpenAPI covering:
  - `POST /api/v1/events`
  - `GET /api/v1/events`

### Minimum runtime files

- `src/platform/config/index.ts`
- `src/platform/events/envelope.ts`
- `src/adapters/storage/postgres/index.ts`
- `src/adapters/storage/postgres/schema.sql`
- `src/features/memory/service.ts`
- `src/features/memory/handlers.ts`
- `src/transport/http/index.ts`
- `src/app/server.ts`
- `src/index.ts`

### Required behavior

- bearer token auth via `DATACORE_HTTP_API_KEY`
- `POST /api/v1/events` accepts a `note` event payload
- runtime assigns `event_id` and `timestamp`
- event is inserted into Postgres
- `GET /api/v1/events` returns bounded recent-event results
- all failures use the shared error envelope

### Acceptance criteria

- `POST /api/v1/events` returns `201` with assigned `event_id` and `timestamp`
- unauthorized requests return `401`
- malformed payloads return the documented error shape
- a direct SQL read confirms the inserted row
- `GET /api/v1/events` can read back the inserted event
- one end-to-end test proves the full round-trip against the Compose stack

## Slice 2 — `search`

### Goal

Add keyword search over the same event log using the Postgres backend.

### Minimum additions

- search contract additions in `contracts/http/`
- search service and handler
- Postgres FTS indexing/query path
- e2e proving append then search

### Acceptance criteria

- `GET /api/v1/search` returns the inserted `note`
- search remains project-scoped by default
- results use the shared error envelope on failure

## Slice 3 — task lifecycle

### Goal

Implement shared task state as event-driven lifecycle operations before introducing projection tables.

### Minimum additions

- task event schemas:
  - `task_start`
  - `task_update`
  - `task_complete`
  - `task_block`
  - `task_fail`
- task routes and feature services
- scan-and-replay task reads
- e2e for open → update → complete/block/fail

### Acceptance criteria

- lifecycle routes write the correct event types
- `GET /api/v1/tasks` reflects current state from the event log
- task history is reconstructable from events alone

## Slice 4 — derived facts and projections

### Goal

Introduce derived tables only after slices 1–3 prove where replay alone is too slow or too awkward.

### Minimum additions

- entity/projection contract additions
- projection writes from existing events
- read paths that benefit from projection
- rebuild path from the event log

### Acceptance criteria

- projected state is rebuildable from events
- the event log remains the sole source of truth
- projection introduction does not change existing external contracts

## Slice 5 — `warm_start`

### Goal

Assemble useful prior-work context on top of the already-proven event and task substrate.

### Minimum additions

- `warm_start` route contract
- context assembly feature service
- optional model-adapter hook only if needed for the shipped behavior
- e2e proving useful prior-work assembly from real stored events

### Acceptance criteria

- warm-start works with the existing storage contract
- no transport-specific logic leaks into feature assembly

## Slice 6 — MCP transport

### Goal

Expose the existing feature services through MCP on `/mcp` without rewriting business logic.

### Minimum additions

- MCP tool definitions in `contracts/mcp/`
- transport adapter for `/mcp`
- parity coverage between HTTP and MCP for the shipped features

### Acceptance criteria

- MCP calls the same underlying services as HTTP
- no feature logic is duplicated between the transports
- tool schemas match the behavior already proven through HTTP

## Slice 7 — contract source-of-truth

### Goal

Make the runtime the single authority for the HTTP and MCP surface. Generate every published contract from it, validate every request against the same generated schemas, and fail CI when the generated artifacts disagree with the registry.

Implements ADR 0003. Resolves H3, M3, L2, and L5 from `docs/archive/reviews/issues/slices-1-6-issues.md` structurally, not pointwise.

### Progress

Slice 7 is complete as of 2026-04-24. ADR 0003 moved from Proposed to
Accepted with amendments reflecting the shipped shape (see the ADR's
"Accepted implementation" section).

**Shipped:**

- Event-type vocabulary lives in `src/platform/events/types.ts` only;
  `envelope.ts`, `transport/mcp/index.ts`, and `features/tasks/service.ts`
  import it. (Resolves M3.)
- Every HTTP and MCP validation path goes through a single Ajv-backed
  service (`src/platform/contracts/schema-validation.ts`). No second
  validator engine. `assertAllowedObjectFields` deleted. (Resolves H3,
  L2, and the "one validator" goal.)
- `contracts/mcp/*.json` is the authoritative MCP tool set. The runtime
  loads those files and exposes them through both `tools/list` and
  `tools/call`. The surface-parity test asserts both directions.
- `tests/platform/surface-parity.test.ts` gates HTTP and MCP surface
  drift. `bun run audit drift` runs the same checks plus
  `generate:contracts --check`, covering runtime ↔ OpenAPI, runtime ↔
  contracts/mcp, vocabulary single-source, and api-surface.md staleness.
- `scripts/generate-contracts.ts` regenerates both the MCP tool table
  and the HTTP route table in `docs/architecture/api-surface.md` from
  `contracts/mcp/*.json` and `src/platform/contracts/endpoints.ts`; the
  `--check` flag is called by `audit drift` in CI.
- Postgres events table enforces append-only via the
  `datacore_prevent_event_mutation` trigger with a session-scoped
  `datacore.allow_event_mutation = 'on'` maintenance override. (Resolves
  H2.)
- Event append + facts projection is atomic in one transaction.
  (Resolves H1.)
- MCP surface now includes task coordination (`start_task`,
  `update_task`, `get_tasks`). (Resolves H4.)

**Explicitly out of scope (per Accepted implementation notes):**

- A TypeScript HTTP-route registry emitting `contracts/http/openapi.yaml`.
  OpenAPI stays hand-authored; drift is caught structurally by
  surface-parity + `audit drift`.
- An MCP tool registry in TypeScript emitting `contracts/mcp/*.json`.
  Those files are themselves the source of truth; the runtime loads
  them directly.

### Invariant this extends

`plan.md` §"Slices after 6 follow the same rules: each new slice must
justify which invariant it extends, which contract it changes, and
which test proves it."

- **Invariant extended:** every published contract is a projection of
  the runtime, not a parallel authored artifact.
- **Contract changed:** `contracts/http/openapi.yaml` and
  `contracts/mcp/*.json` become generated files; their content may
  shift on first generation.
- **Test that proves it:** CI drift gate runs generation and fails on
  non-empty diff; reflection test asserts runtime routes and MCP
  tools equal the registry.

### Minimum additions

- `src/platform/contracts/http-registry.ts` — HTTP route definitions:
  path, method, auth, request schema, response schemas, handler
  binding.
- `src/platform/contracts/mcp-registry.ts` — MCP tool definitions:
  name, input schema, output schema, service binding.
- `src/platform/contracts/vocab.ts` — shared domain vocabularies
  (supported event types, lifecycle statuses, limit bounds, default
  port, service/version strings). Replaces the inline
  `SUPPORTED_EVENT_TYPES` sets in `envelope.ts` and
  `transport/mcp/index.ts`.
- `src/platform/validation/index.ts` — compiled ajv (or equivalent)
  validator shared by HTTP handlers and MCP `tools/call`. Replaces
  `assertAllowedObjectFields` and the ad-hoc `readString` /
  `readInteger` family in the MCP dispatcher.
- `scripts/generate-contracts.ts` — reads the registries, writes
  `contracts/http/openapi.yaml` and `contracts/mcp/*.json`, and
  regenerates the route tables inside
  `docs/architecture/api-surface.md` between fenced markers.
- CI step: `bun run generate:contracts && git diff --exit-code
  contracts/ docs/architecture/api-surface.md`.
- Reflection test `tests/platform/surface-parity.test.ts`: asserts
  every route reachable through the HTTP handler and every tool
  returned by MCP `tools/list` is registered, and nothing extra.

### Required behavior

- Every HTTP request is validated against the registered request
  schema before any service method runs. Validation failures return
  the documented 422 error envelope.
- Every MCP `tools/call` payload is validated against the registered
  tool `inputSchema` before dispatch. Validation failures return a
  JSON-RPC tool-error with the documented detail shape.
- `/mcp` is published in the generated `openapi.yaml` (resolving L5)
  with a reference to the generated MCP tool contracts.
- No production file under `src/` re-declares an event type, a
  lifecycle status, a limit bound, or a default port. Any such value
  is imported from `vocab.ts`.
- Generation is deterministic: running `generate:contracts` twice
  yields byte-identical output.

### Acceptance criteria

- `bun run generate:contracts` produces `contracts/http/openapi.yaml`
  and `contracts/mcp/*.json` that exactly match the committed files
  (CI gate is green on a fresh clone).
- A new e2e proves that an HTTP request with an unknown top-level
  field is rejected against the *generated* schema, not against an
  ad-hoc helper — i.e. removing `assertAllowedObjectFields` and
  relying on the validator alone keeps the test green.
- A new e2e proves that an event-envelope field constrained only in
  the published schema (e.g. `context.status` against its enum in
  `_task-context.json`) is now rejected at append.
- `tests/platform/surface-parity.test.ts` passes: the HTTP router's
  effective route set equals the registry; the MCP `tools/list` set
  equals the registry.
- The `SUPPORTED_EVENT_TYPES` identifier exists exactly once in the
  codebase (`grep -rn SUPPORTED_EVENT_TYPES src/ | wc -l` equals 1
  for the export and N for imports).
- `docs/architecture/api-surface.md` route tables are byte-identical
  between human edit and regeneration; CI gate catches drift.
- `CHANGELOG.md` "Pending for v1.0.0" loses no commitments; the
  slice-7 entries land under "Runtime slices".
- ADR 0003 moves from Proposed to Accepted.

### Explicitly out of scope for Slice 7

- Adding new HTTP routes or MCP tools. Slice 7 restructures the
  authority; it does not expand the surface. Task-over-MCP (H4) is a
  separate slice whose acceptance is *only* adding two or three
  entries to the MCP registry, which is itself the proof that the
  new model works.
- Rewriting `contracts/event-schemas/*.json`. These stay authored per
  ADR 0003 Consequences → Neutral.

## Per-slice execution loop

For every slice:

1. Read the current invariants (`README.md`, `DIRECTORY.md`, `v1-scope.md`, accepted ADRs in `docs/decisions/`, relevant contracts).
2. Open a Datacore task with explicit acceptance criteria.
3. Add only the contracts required for that slice.
4. Implement one vertical path through platform → adapter → feature → transport.
5. Add or extend tests that prove the slice end to end.
6. Close the task only after the proof is green.
7. Update docs or ADRs only if the slice changed a durable rule.

## When to update this file

Update this file only when one of these becomes true:

- the committed slice order changes
- a slice acceptance rule changes permanently
- a new cross-slice implementation rule is learned
- a later slice proves an earlier assumption wrong

If a note is only useful to the current session, keep it in session
state. If it should survive across sessions and contributors, put it
here.
