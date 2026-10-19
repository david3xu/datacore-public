# Datacore Coordinator — Implementation Plan

This file is the **implementation-control document** for
`services/coordinator/`.

It owns:

- build order inside this repo
- slice / bundle definitions
- per-bundle acceptance criteria
- completion records once work lands

It does **not** replace the platform-level strategic plans:

- `../../plan.md` — cross-component sequencing
- `../../docs/architecture/component-interaction-model.md`
  plus accepted ADRs under `../../docs/decisions/`
  — binding platform design

## State today

Implementation trigger is now satisfied:

- Runtime Platform-2 is closed in `datacore-runtime`
- ADRs 0008 through 0012 are accepted and usable by Coordinator
- Coordinator may begin implementation against a real Runtime contract

This repo therefore moves from placeholder mode into active build mode.

## Build rules

Coordinator follows the same slice discipline as Runtime:

1. Build **thin vertical slices** that make one behavior observable
   end-to-end.
2. Prefer **tasks-only** work until the MVP proves itself. Question
   handling is explicitly deferred.
3. Keep Coordinator a **Runtime client**, not a Runtime extension.
4. Keep Gateway out of scope. Coordinator and Gateway never call each
   other directly.
5. Do not add local durable storage unless a later ADR explicitly
   authorizes it.
6. Default repo tests consume Runtime through the published HTTP
   contract only. Real Runtime artifact integration belongs in the
   compatibility proof, not sibling-source imports.
7. Treat worker execution as **dispatch-based** until the
   session-continuity bundle proves otherwise. If external worker
   session ids become part of the flow, they must be Runtime-owned
   state, not Coordinator-local files or hidden shell temp state.

## Source of truth

| Concern | Source |
| --- | --- |
| Component boundaries, executor model, runtime contract | `../../docs/architecture/component-interaction-model.md`, `../../docs/decisions/0010-platform-deploy-topology-and-component-discovery.md`, `../../docs/decisions/0012-task-lease-claim-contract.md`, and `docs/decisions/0001-coordinator-mvp-scope.md` |
| Cross-component identity / audit / topology / compatibility / claim semantics | Runtime ADRs 0008–0012 |
| Coordinator MVP scope | `docs/decisions/0001-coordinator-mvp-scope.md` |
| Cross-component sequencing | `../../plan.md` |
| Coordinator repo build order | this file |
| Host worker bridge topology | `docs/decisions/0015-host-worker-bridge-deploy-adapter.md` | Bridge is a deploy adapter invoked by `CliExecutor`, not a Coordinator-owned service plane |
| Operating discipline for AI agents on this team | `../runtime/docs/playbooks/team-of-specialists.md` | Specialist/coordinator/operator roles and session routines, binding for Datacore-coordinated AI work |

## Bundle map

The platform board already opened Platform-3 and Platform-4 as the
active Coordinator implementation bundles. This file mirrors those task
IDs so repo work and board work stay aligned.

### Platform-3 — Coordinator Core MVP

Goal: a task created in Runtime is polled, claimed exactly once,
dispatched to a CLI executor, and auditable from Runtime alone.

| Task | Outcome |
| --- | --- |
| `DCP-PL3-1` | MVP-scope ADR accepted; this implementation plan replaces the placeholder |
| `DCP-PL3-2` | Poller reads runnable task candidates from Runtime on a cadence |
| `DCP-PL3-3` | Claimer acquires and reacts to Runtime task leases |
| `DCP-PL3-4` | Router + CLI executor adapter dispatch work safely |
| `DCP-PL3-5` | Observer + audit emitter write `coordination_*` events back to Runtime |
| `DCP-PL3-6` | End-to-end MVP proof and operator runbook |

### Platform-4 — Coordinator Hardening + Topology Support

Goal: Runtime + Coordinator becomes a supportable topology rather than a
working lab path.

| Task | Outcome |
| --- | --- |
| `DCP-PL4-1` | `/health` and `/ready` with real readiness semantics |
| `DCP-PL4-2` | Explicit Runtime discovery and config validation per ADR 0010 |
| `DCP-PL4-3` | Bounded retry + `coordination_escalated` semantics |
| `DCP-PL4-4` | Compose topology and reproducible operator quickstart |
| `DCP-PL4-5` | Compatibility-matrix CI gate for Runtime + Coordinator |
| `DCP-PL4-6` | Internal dogfooding cutover from legacy ops platform |

### AI session continuity follow-on

Goal: preserve the current dispatch-based worker path while adding one
honest, proof-backed resumed-session path.

| Task | Outcome |
| --- | --- |
| `DCP-AI8` | `resume_if_possible` dispatch policy over Runtime-owned session metadata, with executor-profile contract (`session_policy`, `worker_tool`) and Runtime audit fields that record `resumed` vs `new_session` selection |
| `DCP-AI9` | Codex-only resume-capable worker adapter: first run creates a Codex thread id and appends `worker_session`; later run calls `codex exec resume <id>` and preserves the same Runtime-owned session id |
| `DCP-AI10` | Coordinator participates in the public two-dispatch continuity proof and records whether dispatch used `resumed` or `new_session`; stale-session fallback is proven in the same script |

This follow-on is now proven **Codex-only**. Other workers remain on
the dispatch path until they earn their own proof.

Verification:

- `bun test tests/static/no-runtime-source-imports.test.ts tests/integration/legacy-dispatch-wrapper.integration.test.ts tests/integration/codex-resume-worker.integration.test.ts tests/integration/coordinator-e2e.integration.test.ts`
- `bash scripts/codex-session-proof.sh`

## Execution order

Coordinator implementation proceeds in this order unless a later
accepted ADR says otherwise:

1. `DCP-PL3-1` — lock MVP scope and plan
2. `DCP-PL3-2` — poller
3. `DCP-PL3-3` — claimer
4. `DCP-PL3-4` — router + CLI executor
5. `DCP-PL3-5` — observer + audit emitter
6. `DCP-PL3-6` — end-to-end proof + operator docs
7. `DCP-PL4-*` — hardening only after Platform-3 is coherent

## Acceptance rules

### `DCP-PL3-1`

Done when all are true:

- `docs/decisions/0001-coordinator-mvp-scope.md` exists and is
  accepted
- it explicitly resolves platform open question #2 to **tasks-only
  first**
- it explicitly adopts Runtime ADR 0012 claim semantics rather than
  redefining them
- this file replaces the placeholder plan with the live bundle map

### Platform-3 closure

Platform-3 closes when:

- a Runtime task is claimed exactly once by Coordinator
- a configured CLI executor runs it without human relay
- success / timeout / failure all leave explicit `coordination_*`
  evidence in Runtime
- a repo-local e2e proves that flow
- an operator runbook exists for install, config, auth, observation,
  stuck-lease recovery, and token rotation

### Platform-4 closure

Platform-4 closes when:

- Runtime + Coordinator has health/readiness and explicit config
  discovery
- retry / escalation semantics are stable and auditable
- a fresh checkout can reproduce the topology
- the compatibility matrix row is CI-backed
- internal workflow runs through Coordinator long enough to retire the
  legacy workflow path

`DCP-PL4-6` has two parts:

- repo-local deliverables: AI-team executor profiles, cutover-report
  command, rollback/archive doc
- operational acceptance: seven consecutive real workflow days without
  legacy fallback

## Explicitly out of scope

Until a later accepted ADR says otherwise, this repo does **not** build:

- question handling
- webhook / HTTP executor adapters
- multi-instance Coordinator
- heartbeat-based lease renewal
- direct Gateway integration
- separate durable storage
- generic DAG / workflow-programming features
- ad-hoc worker-session persistence outside Runtime

## Completion record

### `DCP-PL3-1`

Status: completed in the current working tree.

Changes landing under this task:

- first accepted Coordinator ADR
- replacement of placeholder `plan.md`
- repo status updated from "design only" to "implementation started"

### `DCP-PL3-2`

Status: completed in the current working tree.

Changes landing under this task:

- Bun/TypeScript repo scaffold (`package.json`, `tsconfig.json`)
- coordinator config loader and structured logger

### `DCP-PL4-6`

Status: active in the current working tree.

Changes landing under this task:

- AI-team worker wrapper at `deploy/workers/ai-team/dispatch-to-ai-agent.sh`
  so Coordinator can drive the existing legacy launcher as a worker
  substrate
- host-bridge worker wrapper at
  `deploy/workers/ai-team/dispatch-via-host-bridge.sh`
  so Coordinator can drive the host worker bridge deploy adapter and mark tasks
  `in_progress` immediately on accepted wake
- example host-bridge executor registry at
  `deploy/ai-team/executors.host-bridge.example.json`
- `bun run cutover:report` via `src/admin/cutover/` plus the command-family
  entrypoint `bash scripts/coordinator-cutover-report.sh` for Runtime-backed
  seven-day dogfooding evidence
- `scripts/log-legacy-fallback.sh` so rollback/fallback incidents are
  recorded in the exact NDJSON shape consumed by the cutover report
- operator cutover, rollback, archive, and supersession doc at
  `docs/archive/operations/coordinator-legacy-cutover.md`

What still cannot be faked:

- the seven-day internal run itself is real operational time, not a
  unit test
- Runtime client task polling support
- poller service with cadence + bounded backoff snapshot behavior
- live integration coverage against Runtime for runnable-task polling

Verification:

- `bun run typecheck`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### `DCP-PL3-3`

Status: completed in the current working tree.

Changes landing under this task:

- `src/claimer/service.ts` claim/release layer over Runtime ADR 0012's
  shipped task-lease contract
- `src/runtime/client.ts` support for
  `POST /api/v1/tasks/claims` and
  `POST /api/v1/tasks/claims/release`
- contention handling that treats `409` as "busy" rather than a crash
- expired-lease handling that attempts re-claim and raises a clear
  coordinator-side error when the lease is lost
- live integration coverage for single-winner claim contention,
  expired-lease reacquisition, expired-lease loss, and best-effort
  inactive release

Verification:

- `bun run typecheck`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun test tests/integration/claimer.integration.test.ts`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### `DCP-PL3-4`

Status: completed in the current working tree.

Changes landing under this task:

- executor profile contract in `src/executor/contract.ts`
- `src/router/service.ts` routing by `target_agent` plus optional
  project filters
- first CLI executor adapter in `src/executor/cli.ts`
- strict env inheritance via `env_allowlist`
- hard timeout kill for runaway child processes
- per-profile `max_parallelism` gating
- integration coverage for route selection, env isolation, timeout
  termination, and concurrency-cap enforcement

Verification:

- `bun run typecheck`
- `bun test tests/integration/cli-executor.integration.test.ts`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### `DCP-PL3-5`

Status: completed in the current working tree.

Changes landing under this task:

- `src/audit/emitter.ts` emits `coordination_dispatched`,
  `coordination_failed`, and `coordination_escalated` through Runtime
  `POST /api/v1/events`
- `src/audit/observer.ts` classifies executor result / dispatch-error
  outcomes into failure and escalation audit writes
- `src/runtime/client.ts` now supports event append and event listing
- forwarded-identity audit path records worker-facing `source` plus
  coordinator `authenticated_agent_id` / `proxy_agent` context when the
  coordinator acts on behalf of the target worker
- integration coverage proves:
  - `coordination_claimed` exists from the Runtime claim path
  - `coordination_dispatched` lands with required context
  - failed execution yields `coordination_failed`
  - automation handoff yields `coordination_escalated`

Verification:

- `bun run typecheck`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun test tests/integration/audit.integration.test.ts`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### `DCP-PL3-6`

Status: completed in the current working tree.

Changes landing under this task:

- `src/features/dispatch/service.ts` wires the MVP execution loop:
  poll -> claim -> route -> dispatch -> observe
- `src/executor/config.ts` loads JSON CLI executor profiles for the
  shipped runtime path
- `src/index.ts` now boots the full coordinator loop rather than a
  poll-only stub
- `tests/integration/coordinator-e2e.integration.test.ts` proves:
  - success path: task is claimed, dispatched, and completed
  - failure path: task is claimed, dispatched, failed, and escalated
  - timeout path: task is claimed, dispatched, timed out, and escalated
- `docs/operations/operator-runbook.md` documents install, config,
  auth, event observation, stuck-lease recovery, and bearer-token
  rotation

Verification:

- `bun run typecheck`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun test tests/integration/coordinator-e2e.integration.test.ts`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### Platform-3 closure

Platform-3 is complete in the current working tree.

Closure proof:

- `DCP-PL3-1` through `DCP-PL3-6` all landed
- a Runtime task is polled, claimed exactly once, routed to a CLI
  executor, and observed end-to-end
- success, failure, and timeout all leave explicit Runtime evidence
- operator runbook exists for install, configuration, auth, event
  observation, stuck-lease recovery, and token rotation
- DB-backed verification passes:
  `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### `DCP-PL4-1`

Status: completed in the current working tree.

Changes landing under this task:

- `src/app/runtime.ts` now separates coordinator bootstrap from
  the CLI entrypoint
- `src/health/service.ts` defines lightweight health plus explicit
  readiness checks
- `src/http/server.ts` serves unauthenticated `GET /health` and
  `GET /ready`
- readiness requires:
  - Runtime authentication/reachability through a protected API call
  - a successfully loaded executor registry
- degraded executor loading no longer crashes the whole process before
  probes exist; it keeps `/ready` at `503` with detail instead
- `tests/integration/health.integration.test.ts` proves healthy,
  Runtime-down, and executor-registry-broken cases

Verification:

- `bun run typecheck`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun test tests/integration/health.integration.test.ts`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### `DCP-PL4-2`

Status: completed in the current working tree.

Changes landing under this task:

- `src/config/index.ts` validates explicit Runtime discovery inputs:
  - `DATACORE_RUNTIME_URL`
  - `DATACORE_RUNTIME_BEARER_TOKEN`
  - optional `DATACORE_RUNTIME_CA_CERT_PATH`
- optional CA trust is accepted only for `https://` Runtime URLs and
  must point to a readable non-empty certificate file
- `src/runtime/client.ts` passes the configured CA bundle into
  Bun `fetch(..., { tls: { ca } })`
- `src/app/runtime.ts` now propagates the validated CA path into
  Runtime client construction
- config-validation coverage added to
  `tests/integration/poller.integration.test.ts`

Verification:

- `bun run typecheck`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun test tests/integration/poller.integration.test.ts`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### `DCP-PL4-3`

Status: completed in the current working tree.

Changes landing under this task:

- executor profiles now accept `retry_budget` with a default of `3`
- `src/features/dispatch/retry-state.ts` derives retry state from Runtime by
  reading `coordination_failed` and `coordination_escalated` events
  since the task's latest lifecycle update
- `src/features/dispatch/service.ts` now retries below budget, escalates on
  budget exhaustion, suppresses later dispatch after escalation, and
  releases the lease after non-success outcomes so retries or manual
  resets do not wait for lease expiry
- a later task lifecycle update such as `status="rework"` or
  `status="assigned"` clears retry suppression because the retry window
  is keyed off Runtime task history rather than process-local state
- `tests/integration/coordinator-e2e.integration.test.ts` proves:
  - immediate escalation still works when `retry_budget=1`
  - bounded retry escalates only after budget exhaustion
  - a later `rework` update resets the retry budget to attempt 1
- `README.md` and `docs/operations/operator-runbook.md` now document
  the shipped retry and manual-reset semantics

Verification:

- `bun run typecheck`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun test tests/integration/coordinator-e2e.integration.test.ts`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

### `DCP-PL4-4`

Status: completed in the current working tree.

Changes landing under this task:

- `Dockerfile` now packages Coordinator for the supported local compose
  topology
- `deploy/compose/docker-compose.coordinator.yml` publishes the
  Runtime + Postgres + Coordinator topology with Coordinator kept
  optional behind a compose profile
- `deploy/compose/bootstrap-coordinator.sh` bootstraps Runtime,
  creates real coordinator/worker tokens through Runtime, writes
  `coordinator.env`, and starts Coordinator without vendor relay
- `deploy/compose/executors.quickstart.json` and
  `deploy/workers/compose/complete-task.sh` provide the first shipped
  quickstart executor path
- `docs/operations/quickstart.md` documents install, first-task
  green-path, observability checks, and teardown from a fresh checkout
- `scripts/quickstart-proof.sh` executes the same quickstart path
  end-to-end and root `.github/workflows/coordinator-quickstart-proof.yml`
  wires that proof into CI

Verification:

- `sh -n deploy/compose/bootstrap-coordinator.sh`
- `sh -n scripts/quickstart-proof.sh`
- `bash scripts/quickstart-proof.sh` with
  `DATACORE_RUNTIME_IMAGE=datacore:coordinator-quickstart` supplied via
  `deploy/compose/.env`, after building the sibling Runtime repo image
  locally

### `DCP-PL4-5`

Status: completed in the current working tree.

Changes landing under this task:

- `compatibility/runtime-coordinator.json` now declares the supported
  Runtime + Coordinator tuple for this repo
- root `.github/workflows/coordinator-runtime-compatibility.yml` reads
  that manifest and proves the tuple on every PR/push by running the
  Coordinator compatibility e2e against the declared Runtime image tag
- `scripts/runtime-compatibility-proof.sh` materializes the declared
  Runtime image into the existing quickstart/e2e path so the CI gate
  validates the shipped topology rather than a source-only shortcut
- `README.md` now points to the supported tuple and the workflow that
  proves it

Verification:

- `sh -n scripts/runtime-compatibility-proof.sh`
- `DATACORE_RUNTIME_COMPAT_IMAGE=datacore:coordinator-quickstart bash scripts/runtime-compatibility-proof.sh`
- `DATACORE_TEST_DATABASE_URL=postgres://datacore:ci-test-password@127.0.0.1:55432/datacore bun run check`

## When to update this file

Update this file when one of these becomes true:

- a `DCP-PL3-*` or `DCP-PL4-*` task changes status materially
- the execution order changes
- an accepted Coordinator ADR changes MVP scope
- Platform-3 or Platform-4 reaches its exit criterion
