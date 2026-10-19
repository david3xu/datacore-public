# Datacore Coordinator

The **workflow plane** of the Datacore platform.

Imported into the `datacore-platform` staging shell under
`services/coordinator/` from source commit `e74a90d`. For current
staging-shell work, treat this in-repo path as the active implementation
surface.

For the supported staging-shell workflow during migration, use the root
docs in `datacore-platform/` first. This README is the imported
component-local implementation surface.

## Status

Implementation active.

The design-time skeleton phase is over. Runtime Platform-2 is now
closed, so Coordinator has a real contract to build against and this
repo is entering Platform-3 implementation.

Current completed slices in the working tree:

- `DCP-PL3-1` — lock MVP scope and replace the placeholder plan with a
  real implementation-control document
- `DCP-PL3-2` — poller reads runnable task candidates from a live
  Runtime
- `DCP-PL3-3` — claimer acquires Runtime task leases and handles lease
  expiry / re-claim outcomes
- `DCP-PL3-4` — router selects executor profiles and the first CLI
  executor adapter enforces env allowlist, timeout, and concurrency caps
- `DCP-PL3-5` — observer and audit emitter write dispatch / failure /
  escalation evidence back to Runtime and prove the claim event path
- `DCP-PL3-6` — end-to-end coordinator loop proves success / failure /
  timeout paths and the operator runbook exists
- `DCP-PL4-1` — `/health` and `/ready` now exist with real readiness
  semantics for Runtime auth and executor-registry loadability
- `DCP-PL4-2` — Runtime discovery is explicit config only, with
  startup validation and optional private-PKI CA trust
- `DCP-PL4-3` — executor retry budgets are enforced, escalation is
  sticky until task reset, and retries survive coordinator restarts
- `DCP-PL4-4` — Runtime + Coordinator compose quickstart is published
  and executable from a fresh checkout
- `DCP-PL4-5` — Runtime + Coordinator compatibility is CI-backed
  against the supported Runtime tuple
- **Wave-1 lifecycle (0.1.65)** — `ReviewAutoDispatcher` (opt-in),
  rework iteration limit with design escalation (opt-in), review
  follow-through `listTasks` scan cap fix (Runtime max **100**)

Current active next slice:

- `DCP-PL4-6` — internal dogfooding cutover from legacy ops platform;
  the repo now ships the host-bridge executor example, the Runtime-backed
  cutover report implementation plus command-family entrypoint
  (`bash scripts/coordinator-cutover-report.sh`), the fallback-log helper, and the rollback/archive procedure, but the
  seven-day internal run remains an operational proof window rather
  than a synthetic test

Verification model:

- `bun run check` proves Coordinator against a local mock Runtime over
  the published HTTP contract only; it does not import Runtime source
  internals
- `bun run runtime-compatibility-proof` is the real artifact-level
  integration proof against the supported Runtime image tuple

What is still not true: the broader operational cutover is not done
yet. The Runtime `0.1.2` + Coordinator `0.0.0` tuple is already a
supported row, but `DCP-PL4-6` still remains open as the seven-day
internal dogfooding / legacy-cutover proof window.

Current worker execution truth:

- Coordinator dispatches work to workers today
- Coordinator now has the internal `resume_if_possible` policy over
  Runtime-owned `worker_session` metadata for session-capable executor
  profiles
- Coordinator now ships the first concrete resumed-worker adapter for
  **Codex only**
- Coordinator now ships the public cross-component Codex continuity
  proof: `bun run codex-session-proof` drives two real sequential tasks
  through Runtime + Coordinator, proves `new_session` then `resumed`,
  and verifies a stale-session fallback back to `new_session`
- Coordinator now ships the operator recovery proof for that same
  Codex-only path: `bun run codex-session-ops-proof` proves operators
  can inspect the latest Runtime-owned worker session, mark it stale,
  and let the next task recover onto a new session

## What this component is

Coordinator does four things:

1. Discovers runnable work in Datacore Runtime
2. Claims that work atomically through Runtime's claim/lease contract
3. Chooses an executor, enforces a per-profile retry budget, and
   dispatches the work
4. Leaves structured audit evidence in Runtime: Runtime emits
   `coordination_claimed` on successful lease acquisition, and
   Coordinator emits `coordination_dispatched`,
   `coordination_failed`, and `coordination_escalated`

It is not a listener script, not a workflow programming language, not
a cron replacement, and not an extension of Runtime. Coordinator and
Gateway never call each other directly; both authenticate as themselves
against Runtime and may forward agent identity per ADR 0008.
It is also not a generic conversation-session manager for every worker
CLI. The only proof-backed resumed path today is **Codex only**.

## Supported Runtime Tuple

The current supported Runtime + Coordinator tuple is declared in
[compatibility/runtime-coordinator.json](./compatibility/runtime-coordinator.json).

Today that row is:

- Runtime `0.1.2`
- Coordinator `0.0.0`
- CI evidence:
  [coordinator-runtime-compatibility.yml](../../.github/workflows/coordinator-runtime-compatibility.yml)
  driving
  [scripts/runtime-compatibility-proof.sh](./scripts/runtime-compatibility-proof.sh)

## Where to read

| Topic | Source |
| --- | --- |
| Active implementation plan and roadmap | `plan.md` |
| Binding design (responsibility boundaries, executor model, runtime contracts) | `../../docs/architecture/component-interaction-model.md`, `../../docs/decisions/0010-platform-deploy-topology-and-component-discovery.md`, `../../docs/decisions/0012-task-lease-claim-contract.md`, and `docs/decisions/0001-coordinator-mvp-scope.md` |
| Cross-component ADRs | `../../docs/decisions/0008…0012` |
| Platform plan (cross-component build order + compatibility matrix) | `../../plan.md` |
| Universal agent rules | `AGENTS.md` (symlink to `~/Developer/AGENTS.md`) |
| Operator procedures | `docs/operations/operator-runbook.md`, `docs/operations/quickstart.md`; legacy cutover archived at `docs/archive/operations/coordinator-legacy-cutover.md` |

AI-team worker bundle:

- `docs/operations/ai-team-worker-bundle.md`
- executable proof: `bun run ai-team-bundle-proof`

## What lives here when implementation starts

- `src/` — Bun + TypeScript implementation (per platform doc default)
- `contracts/` — externally published interfaces
- `tests/` — including conformance tests against Runtime
- `docs/decisions/` — Coordinator-internal ADRs (cross-component ADRs
  stay at platform level)
- `plan.md` — implementation-level plan (slices, bundles, acceptance
  rules), mirroring `../runtime/plan.md`

Today the repo contains the first Coordinator ADR and the live
implementation plan. Code lands under the Platform-3 bundle.
