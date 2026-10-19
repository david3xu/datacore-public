> Public source snapshot: [ADR 0030](docs/decisions/0030-mit-public-source-snapshot.md) governs licensing. Private operating records are excluded; references to past deployments do not establish readiness of this copy.

# Datacore Platform Plan

This is the **centralized plan-of-record** for the Datacore platform
across all three components. It owns build sequencing that no single
component repo can own alone.

For active service plans, see:
- `services/runtime/plan.md`
- `services/coordinator/plan.md`
- `services/gateway/plan.md`

For binding design (component boundaries, responsibilities, contracts),
see `docs/architecture/component-interaction-model.md` and accepted ADRs
under `docs/decisions/`.

## What this file is and is not

- **Is**: the durable cross-component build order, horizon definitions,
  and integration milestones.
- **Is**: the home of the platform compatibility matrix until a
  dedicated platform-versioning repo exists.
- **Is not**: a design document. Design intent lives in
  `docs/architecture/component-interaction-model.md` and accepted ADRs.
- **Is not**: an implementation plan for any single component. Each
  component's plan owns that view.
- **Is not**: customer documentation.

## Components in scope

| Component | Layer | State today | Source path |
| --- | --- | --- | --- |
| Datacore Runtime | Data plane | In-tree release head **`0.1.65`** (2026-06-13, Wave-1 lifecycle correctness); `services/runtime/RELEASES/0.1.10.md` through `0.1.65.md` written. The `0.1.10`–`0.1.14` window was externally tagged 2026-05-31 (`DCP-MIG15`); Local Edition bundles ship from this repo. | `services/runtime/` |
| Datacore Coordinator | Workflow plane | Implementation active; Wave-1 lifecycle slices shipped in **`0.1.65`** (opt-in review auto-dispatcher, rework iteration limit, `listTasks` scan cap fix). Platform-4 dogfooding cutover (`DCP-PL4-6`) remains open. | `services/coordinator/` |
| Datacore Gateway | Control plane | Implementation active; Slice 1 shipped locally. Runtime + Gateway compatibility row is **`supported`** at externally tagged **`v0.1.14`**; in-tree Runtime head is **`0.1.65`**. Full-platform row still **`unsupported`**. | `services/gateway/` |

## Cross-component contracts

Required-evidence coverage accepts either an exact required key or
`<key>: <nonempty detail>`. Runtime completion and front-door review-handoff
coverage share that matcher; substantiation and graph/event verification remain
separate gates.

The platform binds the components only through these contracts. They
are the **integration surface**; everything else is component-internal.

Host-worker dispatch now requires Datacore MCP startup and supports an explicit
per-model Codex effort. The shared `coordination_dispatched` audit contract
accepts `none/low/medium/high/xhigh/max` so launch metadata can preserve that
choice. The expanded contract must be deployed to Runtime before enabling a
new effort value on a hosted bridge; source checks alone are not rollout proof.

| Contract | Authority | Contract status | Implementation evidence |
| --- | --- | --- | --- |
| Per-agent identity and forwarded auth | ADR 0008 | Accepted | Shipped in Runtime `[Unreleased]`: platform auth contract now owned at `packages/platform-contracts/contracts/auth/_auth.json`, no-auth-bypass invariant coverage, forwarded-identity OpenAPI surface, per-route 403s |
| Platform audit event vocabulary | ADR 0009 | Accepted | Shipped in Runtime `[Unreleased]`: eight platform audit event schemas now owned at `packages/platform-contracts/contracts/audit-events/`; `coordination_*` and `gateway_*` families in `src/platform/events/types.ts` |
| Deploy topology and component discovery | ADR 0010 | Accepted | Forwarded-identity proven on Runtime write path; Coordinator-side config validation per ADR 0010 scheduled in `DCP-PL4-2` |
| Independent versioning and compatibility matrix | ADR 0011 | Accepted | Matrix declared below; Runtime + Coordinator evidence lives under root `.github/workflows/coordinator-runtime-compatibility.yml`, Runtime + Gateway evidence under root `.github/workflows/gateway-runtime-compatibility.yml`, and the full-platform row is proven from the root by `.github/workflows/full-platform-compatibility.yml` |
| Atomic claim/lease for runnable work | ADR 0012 | Accepted | Shipped in Runtime `[Unreleased]`: HTTP `POST /api/v1/tasks/claims` + `…/release`, MCP `claim_task` + `release_task_claim`; consumed by Coordinator `DCP-PL3-3` |
| AI-client entry posture for Gateway | ADR 0013 | Accepted | Gateway remains a behind-the-scenes governance layer, not a supported AI-client front door; Runtime-first entry remains the documented operator posture until a future client-specific Gateway wrapper/facade is separately proven |
| Audit durability under Runtime outage (Gateway dependency) | open at platform level | Component-level commitment | Gateway component plan commits to bounded retry with visible degraded mode for v1; no platform ADR yet |
| Software lifecycle model (AI-team lifecycle management) | `DCP-LC1-*` bundle (interim — promote to ADR if scope hardens) | Implemented in working tree; proof green | Runtime: `phase` enum + linkage + evidence schema + completion-discipline contract gate landed locally (LC1-1, LC1-2); Coordinator: phase-aware routing with reviewer-isolation by profile landed locally (LC1-4); Gateway: passive phase-tagged and task-tagged lifecycle usage attribution landed under `DCP-LC2-1`; end-to-end LC1 and LC2 proof surfaces are green; current worker continuity proof is Codex-only under `DCP-AI7`…`DCP-AI12`. Generic worker lifecycle still remains dispatch-based beyond the basic LC1 loop. Implementation contract: `docs/software-development-lifecycle-target.md` |
| Operator automation and script boundaries | `DCP-STR7-1` through `DCP-STR7-6` | Closed | Root scripts remain stable operator entrypoints; reusable logic now has package owners, the remaining package candidates were reviewed, and the script-boundary guards enforce the ownership lines. Design and closure evidence: `docs/architecture/operator-automation-and-script-boundaries.md` |
| Runtime-owned planning ledger | ADR 0020 + `DCP-LEDGER1-*` bundle | Accepted; landed locally; proof green | Adds a Runtime-owned, revisioned planning ledger for open-ended work. It does not replace policy-directed routing, task lifecycle truth, claims/leases, review verdicts, or evidence gates. Design authority: `docs/decisions/0020-runtime-owned-planning-ledger.md`; implementation note: `docs/archive/architecture/runtime-owned-planning-ledger.md`; proof: `docs/operations/planning-ledger-lifecycle-proof.md` |

A change that touches any of the above must update this plan in the
same change. A component release that does not touch any of the above
does not need a platform-plan update.

## Horizons

The platform has three horizons. Each horizon is a state of the world,
not a date.

### Short-term — *contract gate closes; Runtime ready for partners* — **MET**

Goal (original): the four cross-component contracts (ADRs 0008–0011)
are Accepted and proven by Runtime, and Runtime exposes the surface
that Coordinator and Gateway will need to consume.

Closure evidence:

- Per-agent identity (ADR 0008) committed in Runtime `[Unreleased]`:
  three required tests, shared platform auth contract at
  `packages/platform-contracts/contracts/auth/_auth.json`, OpenAPI auth surface
  and per-route 403s, CHANGELOG entries. (Formerly
  tracked as `DCR-IDENTITY-1`; task closed.)
- ADRs 0009, 0010, 0011 all moved Proposed → Accepted (dated
  2026-04-26; active platform ADR home is now `docs/decisions/`).
- Platform-2 Runtime prerequisites landed: atomic claim/lease
  HTTP+MCP surface (ADR 0012), eight platform audit event schemas now
  owned under `packages/platform-contracts/contracts/audit-events/`,
  forwarded-identity proven on a write path.
- Compatibility matrix v0 published below with the Runtime-only row.
- Coordinator and Gateway service trees are now imported under
  `services/coordinator/` and `services/gateway/`. Coordinator has
  since gone past skeleton into active implementation (see Mid-term),
  and Gateway has now done the same with its first MVP slice and
  accepted ADR 0001.

Exit (original): a future Coordinator implementation can start with
no further contract work on Runtime, and a future Gateway
implementation can do the same. Met.

### Mid-term — *Runtime + Coordinator topology supported* — **ACTIVE (Coordinator)**

Status: Coordinator Platform-3 closed in working tree (DCP-PL3-1
through DCP-PL3-6); the MVP success criteria 1–4 are proven via
`tests/integration/coordinator-e2e.integration.test.ts`. Platform-4
hardening remains active for dogfooding cutover, and the Runtime +
Coordinator compatibility-matrix row is now `supported` for the
validated tuple proven by `DCP-PL4-5`. `DCP-PL4-6` now has the
repo-local cutover kit in place: AI-team executor examples, a
Runtime-backed seven-day cutover report, command-family entrypoint
`scripts/coordinator-cutover-report.sh`, and rollback/archive docs.
The remaining acceptance is the real seven-day internal run itself plus
the final green current-window report artifact from that run.

Goal: customers (or internal pilots) can deploy Runtime + Coordinator
as a supported combination, and the dogfooding path replaces the
legacy AI-team office at `~/Developer/datacore/` for workflow work.

Required outcomes (exit-critical):

- **Coordinator MVP shipped**: poll, atomic claim, CLI executor,
  audit emission. One worker profile, single instance, bounded retry,
  explicit escalation.
- **Compatibility matrix gains a Runtime + Coordinator row** with
  validated tuple ranges; CI proves the row.

Parallel outcomes (not exit-critical):

- **Internal dogfooding migration**: Coordinator drives the AI-team
  workflow that the legacy ops platform drives today; the legacy
  office moves to read-only/archive. Tracked as `DCP-PL4-6` on the
  Coordinator side; does not bind the horizon's exit criterion. The
  coordinator repo now contains the cutover/report machinery, but the
  final seven-day no-fallback window is still an operational proof.
- **Runtime mid-term work continues in parallel**: backend
  orthogonality (DCR-BO bundle) and customer flywheel (DCR-CF1) are
  not blocked by Coordinator and proceed concurrently.

Items explicitly **not** on this horizon without a superseding ADR:
Gateway support-row closure (Platform-5/6 remain long-term even though
Gateway Slice 1 has started); additional Coordinator executor adapters
beyond CLI; multi-instance Coordinator; question handling.

Exit: at least one operator can deploy Runtime + Coordinator from
documentation alone and run a workflow without vendor relay.

### Long-term — *full three-component topology + ecosystem*

Goal: Runtime + Coordinator + Gateway is a supported topology with
documented governance, audit, and version compatibility, and Datacore
is the default customer-hosted shared-memory + workflow + governance
layer for MCP-native AI teams.

Required outcomes:

- **Gateway MVP shipped**: per-agent token validation, allowlist deny,
  one provider adapter, governance and usage events.
- **Compatibility matrix gains all four supported shapes**
  (Runtime-only, Runtime+Coordinator, Runtime+Gateway, full
  platform), each with CI evidence.
- **Cross-component upgrade story**: an operator can move any one
  component a minor version without forcing the others, guided by
  the matrix and per-component release notes.
- **Optional platform bundle**: a single root `docker-compose.yml`
  entrypoint in the staging shell that deploys the full three-component
  shape without erasing standalone Runtime as a first-class option.

Items explicitly **not** on this horizon without a superseding ADR:
public open-source release of any component, vendor-hosted SaaS tier,
plugin marketplace, mandatory Gateway in front of Runtime, or any
component depending on a non-Datacore audit store.

## Recommended sequencing

This is the repo-local recommended sequencing bound to the horizons
above.

| Step | Outcome | Horizon | Status |
| --- | --- | --- | --- |
| Platform-1 | Contract gate closes (ADRs 0008–0011 Accepted) | Short | Done |
| Platform-2 | Runtime prerequisites: claim/lease + audit schemas | Short | Done (Runtime working tree; runtime tag pending) |
| Platform-3 | Coordinator core: poll, claim, dispatch, observe, audit | Mid | Done (Coordinator working tree; DCP-PL3-1–6 closed) |
| Platform-4 | First production-worthy executor adapter + operator runbook | Mid | In progress (DCP-PL4-6 is the only remaining open task) |
| Platform-5 | Gateway core: ingress, auth, deny path, provider, audit | Long | In progress (Gateway support assets + first real provider landed locally; Runtime release gate remains) |
| Platform-6 | Gateway expansion (additional adapters/policies) | Long | Not started |
| Platform-7 | Platform packaging + full compatibility matrix | Long | In progress (compose/proof/upgrade surfaces landed; promotion waits on Runtime release + DCP-PL4-6 soak) |

Coordinator is built before Gateway because it unlocks real internal
workflow immediately and exercises identity and claim semantics
before Gateway adds another moving part.

## Closed follow-on bundle — `DCP-LC1`

This bundle does **not** redefine the platform horizons above.
It is the now-landed cross-component lifecycle bundle that followed the
execution-spine closure work.

Why it existed:

- the platform can already execute shared work across agents
- it still does not model a basic engineering lifecycle cleanly
- the next honest step is to add lifecycle semantics on top of the
  existing Runtime + Coordinator substrate, not to invent a new horizon

Bundle contents (refined acceptance — see
`docs/software-development-lifecycle-target.md` for the full statement):

| Task | Component | Goal |
| --- | --- | --- |
| `DCP-LC1-1` | Runtime | Extend `_task-context.json` with `phase` enum, linkage fields, and evidence fields; `additionalProperties: false` enforces the enum; replay aggregation surfaces the fields on `TaskView`. **Folds in original LC1-3** (read-side / replay determinism is now LC1-1 acceptance). |
| `DCP-LC1-2` | Runtime | Add the **completion-discipline contract gate** at `update_task`: when `status=completed` and the originating `task_start` declared `required_evidence`, scan task history and reject 422 if missing. Gate is Runtime-side because lifecycle **management** requires real prevention; after-the-fact Coordinator detection lets bad `status=completed` state into Runtime where downstream reads see false-completed work. |
| `DCP-LC1-3` | (superseded) | **Superseded by LC1-1.** Schema and read-side semantics land together. |
| `DCP-LC1-4` | Coordinator | Extend `CliExecutorProfile` with optional `phases` filter; routing matches `(phase + assigned_to)`. **Self-review prevented by configuration**: review-phase profile must declare a different `target_agent` than implementation-phase profile. No new state machine. |
| `DCP-LC1-5` | Cross-component | `bun run lifecycle-proof` drives the full pipeline including **negative paths**: close blocked when evidence missing, invalid `phase` rejected at schema, orphan review task rejected at schema. |
| `DCP-LC1-6` | Plan-of-record | Aligns the five plan files in the same change per sequencing rule #7. |

Rule:

- `DCP-LC1` closes only when the platform can represent **and enforce**
  the minimal implementation/review/rework loop without relying on
  undocumented conventions in agent prompts. Enforcement is the
  Runtime-side completion-discipline gate from LC1-2 — observability of
  violations is not enough.

That bar is now met in the working tree: Runtime ships the LC1
vocabulary and completion gate, Coordinator ships phase-aware routing
with reviewer-isolation, `bun run lifecycle-proof` passes, and this
change closes LC1-6 plan alignment.

## Next committed lifecycle follow-on bundle — `DCP-LC2-1` through `DCP-LC2-6`

This bundle is the next honest lifecycle bundle after `DCP-LC1` and the
now-landed `DCP-FD1` front-door-control bundle.

Why it exists:

- `DCP-LC1` closed the basic implementation/review/rework loop
- `DCP-FD1` closed explicit front-door lifecycle control
- the platform still lacks decision-readiness discipline, first-class
  review verdicts, and a readable "what blocks progress now?" answer

Detailed implementation authority:

- `docs/archive/product/software-lifecycle-closure-plan.md`

Bundle contents:

| Task | Component | Goal |
| --- | --- | --- |
| `DCP-LC2-1` | Gateway | Add phase-tagged and task-tagged usage records as passive lifecycle observability enrichment. Gateway remains passive here: no policy gate and no workflow control. |
| `DCP-LC2-2` | Runtime | Add the first Runtime-owned decision-readiness gate so implementation work cannot become runnable without explicit prior decision/design linkage. |
| `DCP-LC2-3` | Runtime | Add a first-class Runtime review-verdict contract with explicit outcomes such as `approved`, `rework_requested`, and `escalated`. |
| `DCP-LC2-4` | Coordinator | Consume Runtime decision/readiness and review-verdict state so rework, approval, and escalation follow Runtime truth rather than prompt convention. |
| `DCP-LC2-5` | Runtime / front-door read surface | Publish a front-door-readable lifecycle blocker surface explaining why implementation, review, rework, or close cannot proceed yet. |
| `DCP-LC2-6` | Cross-component | Add the executable proof plus docs for the managed decision -> implementation -> review -> rework/approve -> close loop. |

Rules:

- Runtime remains the lifecycle truth surface and owns enforcement.
- Coordinator follows Runtime-owned decision and verdict state; it does
  not become a second lifecycle database.
- Gateway remains passive lifecycle observability in this bundle, not a
  control plane for task progression.
- `DCP-LC2` closes only when the platform can manage the next discipline
  layer of the engineering loop, not merely record it after the fact.

Landed locally so far:

- `DCP-LC2-1` Gateway now records passive lifecycle attribution by
  persisting optional `phase` and `task_id` into
  `gateway_usage_recorded`.
- `DCP-LC2-2` Runtime now blocks runnable implementation work unless it
  links to prior design/decision truth.
- `DCP-LC2-3` Runtime now records explicit review verdicts and replays
  them through task views and task-team-state.
- `DCP-LC2-4` Coordinator now consumes Runtime review-verdict truth and
  applies explicit rework, close-ready, or escalation follow-through
  instead of relying on prompt convention.
- `DCP-LC2-5` Runtime `task-team-state` now exposes
  `lifecycle_readiness` so front doors can read blocker categories and a
  readable summary from Runtime alone.
- `DCP-LC2-6` Root `scripts/front-door-proof.sh` now proves the managed
  decision -> implementation -> review -> rework/approve -> close loop,
  including Runtime readback and Gateway phase/task attribution, from
  the monorepo root.

## Closed lifecycle lesson-capture follow-on — `DCP-LC3`

This follow-on closes the first lesson-capture discipline gap left after
`DCP-LC2` while preserving the current lifecycle ownership model. Runtime
remains lifecycle truth; Coordinator continues to follow Runtime state;
Gateway remains passive lifecycle observability.

Landed locally:

- Runtime rejects `update_task(status=completed)` for phase `close` until
  a linked `lesson` event exists with `context.task_id` matching the
  close task.
- Runtime `task-team-state.lifecycle_readiness` exposes
  `missing_lesson_capture` so the front door can see why a close task is
  not ready.
- The shared lifecycle vocabulary and Runtime MCP/HTTP contracts now
  include `missing_lesson_capture` as a blocker category.
- `scripts/front-door-proof.sh` records a close-stage lesson before
  completing the approved lifecycle path.

Rules:

- A linked lesson is required for close completion, but Runtime does not
  synthesize or score lesson quality.
- The lesson remains a normal append-only `lesson` event, not a new
  close-specific database object.
- This does not claim the full software-development lifecycle target is
  complete.

Verification:

- `services/runtime`: `bun test tests/platform/tasks-lifecycle.test.ts`
- `services/runtime`: `bun run typecheck`
- `packages/lifecycle-vocabulary`: `bun test`
- `packages/runtime-contracts`: `bun test`


## Planning-ledger bundle — `DCP-LEDGER1`

This bundle adds the missing open-ended-work primitive identified by the
agent-pattern design review: a Runtime-owned planning ledger. It is not a
routing rewrite. Datacore already has policy-directed routing through
Runtime task state, lifecycle action requests, Coordinator executor
profiles, claims, and dispatch observation.

Why this exists:

- current routing handles governed execution, not live plan evolution
- front-door agents still carry evolving decomposition in chat context
- decisions, reviews, evidence, and lessons record important facts but
  do not form a revisioned plan-of-approach
- open-ended work needs a durable artifact for assumptions, sub-goals,
  blockers, links, and plan revisions before tasks are fully known

Bundle contents:

| Task | Component | Goal |
| --- | --- | --- |
| `DCP-LEDGER1-1` | Architecture / ADR | Accept ADR 0020 and align the architecture note and plan: Runtime owns the ledger; Coordinator routing remains policy-directed; ledger state cannot override task lifecycle truth. **Landed locally.** |
| `DCP-LEDGER1-2` | Runtime contracts | Add append-only ledger event vocabulary and schemas for create, revise, link, and close operations. **Landed locally:** Runtime schemas, `SUPPORTED_EVENT_TYPES`, `log_event`/OpenAPI exposure, lifecycle-vocabulary exports, and validation/invariant tests. |
| `DCP-LEDGER1-3` | Runtime projection | Project current ledger state, revisions, open items, linked tasks, and blockers from Runtime events. **Landed locally:** `PlanningLedgersService` now replays ledger events into current state, revision history, open items, blockers, links, and linked task ids with focused projection tests. |
| `DCP-LEDGER1-4` | Runtime MCP/HTTP | Publish front-door read/write tools for creating, revising, reading, and linking ledgers. **Landed locally:** HTTP planning-ledger routes, MCP tools, endpoint constants, OpenAPI entries, generated API-surface docs, and surface parity coverage now exist. |
| `DCP-LEDGER1-5` | Lifecycle integration | Link ledger items to tasks, decisions, review verdicts, required evidence, rework, lessons, and worker/front-door sessions without changing those authorities. **Landed locally:** projections now categorize linked lifecycle artifacts and can filter by linked task, with negative tests proving ledger links do not satisfy implementation, evidence, or lesson gates. |
| `DCP-LEDGER1-6` | Proof / docs | Prove idea -> ledger -> task creation -> existing routing -> lifecycle close, including a negative path showing ledger state cannot bypass evidence, review, or lesson gates. **Landed locally:** `scripts/prove-planning-ledger-lifecycle.sh` runs the focused Runtime projection/lifecycle proof and writes a summary artifact; docs record the proof path and negative guarantees. |

Rules:

- Runtime is the ledger source of truth.
- Coordinator does not become a planner or ledger interpreter in this
  bundle.
- Gateway remains passive observability, not workflow control.
- Workers do not gain free self-handoff.
- Ledger revisions are planning state; task lifecycle remains execution
  truth.
- Existing routing must keep working for ledger-linked tasks without a
  new routing path.

Design authority: `docs/decisions/0020-runtime-owned-planning-ledger.md`; implementation note: `docs/archive/architecture/runtime-owned-planning-ledger.md`; proof: `docs/operations/planning-ledger-lifecycle-proof.md`.

## Closed continuity bundle — `DCP-AI7` through `DCP-AI12`

This bundle is now landed and proof-backed. It does **not** replace
`DCP-LC1`; it adds the first honest resumed-worker continuity slice on
top of the same Runtime + Coordinator substrate while keeping the
broader worker fleet truthfully dispatch-based.

Why it exists:

- `DCP-AI3` and `DCP-AI5` prove the human-facing front door and
  Coordinator dispatch path
- `DCP-AI7` through `DCP-AI10` now prove the first resumed worker
  conversation path end to end
- that path remains intentionally narrow: **Codex-only**

Bundle contents:

| Task | Component | Goal |
| --- | --- | --- |
| `DCP-AI7` | Runtime | Runtime-owned session metadata contract for external worker conversations |
| `DCP-AI8` | Coordinator | `resume_if_possible` dispatch policy over Runtime-owned session state |
| `DCP-AI9` | Worker adapter | First resume-capable adapter, **Codex-only**: create a Codex thread on first dispatch, persist the thread id through Runtime `worker_session`, then resume the same id on later compatible dispatches |
| `DCP-AI10` | Cross-component | Public proof that one Codex worker session is resumed across two real dispatches, with stale-session fallback covered in the same flow |
| `DCP-AI11` | Operations | Bootstrap, inspection, stale-session clearing, and fallback docs |
| `DCP-AI12` | Plan-of-record | Scope guard so docs stay truthful while the bundle lands |

Rules:

- The first supported continuity path is **Codex-only**. Claude,
  Copilot, Gemini, VS Code, and Cursor resume behavior remains future
  work until each earns its own proof.
- Gateway is **not** part of the first continuity bundle. Its lifecycle
  role remains passive observability via `DCP-LC2-1`, not worker-session
  ownership.
- Gateway is also **not** the supported client front door. ADR 0013
  keeps the human/client entry Runtime-first until a future wrapper or
  facade earns proof and its own support claim.

Closure evidence:

- Runtime now owns the `worker_session` contract and the public
  `GET /api/v1/worker-sessions` read surface.
- Coordinator consumes the shared Runtime-owned client contracts and
  applies `resume_if_possible` without shadow copies of the session
  wire shape.
- `bash services/coordinator/scripts/codex-session-proof.sh` passes
  against the repo-local compose path and proves `new_session`,
  `resumed`, and stale-session fallback.
- `bash scripts/full-platform-compatibility-proof.sh` passes from the
  monorepo root with Runtime, Coordinator, and Gateway all built from
  imported `services/*` sources only.

## Landed memory-compression bundle — `DCP-MEM1-1` through `DCP-MEM1-6`

Status: LANDED.

This bundle is the Datacore-native answer to memory-compression tools
such as `claude-mem`. It should improve automatic capture, compression,
retrieval, and warm-start relevance while preserving the current
Datacore component boundaries.

It does **not** replace Runtime with a Claude-specific plugin or local
memory database. Runtime remains the append-only memory, task, fact,
worker-session, and lifecycle truth surface; adapters capture context;
Coordinator can route compression work; Gateway can govern model egress
when configured.

Detailed implementation authority:

- `docs/archive/product/memory-compression-and-context-plan.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-MEM1-1` | Runtime / memory profile | Define normalized context fields for memory-bearing events using existing event types first: `conversation`, `session_briefing`, `note`, `lesson`, and `decision`. |
| `DCP-MEM1-2` | Capture adapter | Add the first supported capture adapter path, likely Claude Code or Local Edition launcher scope, that writes normalized observations into Runtime without blocking coding sessions when Datacore is unavailable. |
| `DCP-MEM1-3` | Compression worker flow | Route observation/session-summary compression through Coordinator or a worker-facing task, with Gateway-governed model usage when configured, then write compressed outputs back to Runtime. |
| `DCP-MEM1-4` | Warm-start relevance | Extend Runtime `warm_start` so compressed memory can appear as a distinct budgeted layer without displacing decisions, lessons, task activity, or lifecycle blockers. |
| `DCP-MEM1-5` | Search / semantic read model | Add a relevance read path over Runtime truth, starting from current Postgres full-text search and deferring vector/embedding projection until event identity is stable. |
| `DCP-MEM1-6` | Proof / docs / guards | Prove capture -> compression -> Runtime readback -> warm-start injection, including negative proof that memory-helper failure does not block normal work. |

Rules:

- Runtime owns durable memory and lifecycle truth.
- Runtime must not become a model-calling summarization worker.
- Client-specific hooks are adapters, not product authority.
- Search and semantic retrieval are read models over Runtime event truth,
  not second sources of truth.
- The first slice should use existing event vocabulary before adding new
  event types.

Current evidence:

- `DCP-MEM1-1` landed: Runtime now publishes
  `event-schemas/_memory-context.json` and wires it into `note`,
  `conversation`, `session_briefing`, `decision`, and `lesson` event
  schemas.
- Runtime validation now proves normalized memory-context acceptance,
  rejection of fields outside the memory profile, and reuse of the
  existing lifecycle phase vocabulary for memory/task linkage.
- `DCP-MEM1-2` landed: the first adapter-side capture helper lives behind
  the `@datacore/memory-tools/capture` package export with a shell wrapper at
  `scripts/capture-memory-observation.sh`; it writes normalized memory
  observations through Runtime's existing event API and fails
  non-blocking by default when Runtime is unavailable.
- `DCP-MEM1-3` landed: the first compression helper lives behind
  the `@datacore/memory-tools/compression` package export with a shell wrapper at
  `scripts/compress-memory-observations.sh`; it reads Runtime memory
  observations, writes a linked `session_briefing` back to Runtime, and
  keeps the first slice deterministic/extractive rather than model-calling
  inside Runtime core.
- `DCP-MEM1-4` landed: Runtime `warm_start` now emits compressed memory
  as its own budgeted layer, prevents worker-generated compressed
  `session_briefing` events from duplicating in shared activity, and
  drops shared/compressed context before task, lesson, and decision layers
  under tight budgets.
- `DCP-MEM1-5` landed: Runtime `search` now supports memory-context
  relevance filters across HTTP and MCP while preserving Runtime event ID
  traceability, using the existing Postgres full-text search adapter as
  the first read model, adding an explicit `retrieval=memory` mode plus
  read-model metadata, and leaving vector/embedding projection optional
  and rebuildable later.
- `DCP-MEM1-6` landed: the root proof entrypoint now lives at
  `scripts/prove-memory-compression.sh` / `bun run proof:memory`,
  combining helper-unit coverage with DB-backed Runtime proof for
  append-only memory readback, memory-scoped retrieval, warm-start
  injection, and the negative case where helper failure does not block
  task creation, claiming, or front-door lifecycle control.

Verification:

- root: `bun run proof:memory`
- root: `bash scripts/check-docs.sh`

## Landed memory-productionization bundle — `DCP-MEM2-1` through `DCP-MEM2-6`

Status: LANDED.

This is the follow-on after the landed `DCP-MEM1` memory-compression
slice. It should productionize adapter hooks, compression work routing,
optional relevance projections, privacy guards, and product proof while
preserving the current implementation logic: Runtime owns append-only
memory truth, adapters capture, Coordinator can route worker work,
Gateway governs model egress when configured, and relevance indexes are
rebuildable read models over Runtime event IDs.

Detailed implementation authority:

- `docs/archive/product/memory-adapter-and-relevance-productionization-plan.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-MEM2-1` | Adapter contract | Publish the supported adapter invocation contract for memory capture: inputs, env vars, exit codes, redaction requirements, and non-blocking failure semantics. |
| `DCP-MEM2-2` | Local Edition / front-door hooks | Add a supported opt-in hook path that can call the capture helper from packaged/local front-door flows without requiring every client to install a plugin. |
| `DCP-MEM2-3` | Coordinator compression work | Define the worker-facing compression task contract so Coordinator can route compression work while Runtime remains the write/read authority and Gateway governs model egress when configured. |
| `DCP-MEM2-4` | Optional relevance projection | Design the optional semantic/vector projection as a rebuildable read model keyed by Runtime event IDs, with Postgres FTS remaining the required fallback. |
| `DCP-MEM2-5` | Privacy and supportability guards | Harden redaction, support-bundle, and static guards so automated memory capture cannot persist raw transcripts, secrets, or opaque model/tool payloads. |
| `DCP-MEM2-6` | Product proof / docs | Extend product-health and Local Edition proof to cover adapter hook -> Runtime event -> compression -> relevance -> warm-start while proving fallback behavior when adapters are disabled. |

Rules:

- Runtime remains durable memory and lifecycle truth.
- Runtime must not call models for summarization or relevance work.
- Vector or semantic search must remain optional and rebuildable from
  Runtime event IDs.
- Front-door capture hooks must be operator-visible and non-blocking by
  default.
- Captured memory artifacts, helper output, tokens, transcripts, and raw
  model/tool payloads must not become source-controlled truth.

Current evidence:

- `DCP-MEM2-1` landed: `docs/archive/product/memory-adapter-and-relevance-productionization-plan.md`
  now publishes the supported adapter invocation contract for capture and
  compression helpers, including flags, environment variables, safe
  payload shape, redaction expectations, examples, and strict versus
  non-strict exit semantics. Helper tests pin default non-blocking
  Runtime failures, strict-mode failure exits, and CLI usage errors.
- `DCP-MEM2-2` landed: Local Edition ships a default-off
  `support/datacore-local-memory-capture.sh` hook, the packaged bundle
  includes the capture helper, and the `codex-azure` / `copilot-azure`
  launchers call it non-blockingly at session end only when
  `DATACORE_MEMORY_CAPTURE_ENABLED=1`. The Local Edition proof now checks
  disabled fallback, enabled capture, and memory retrieval against Runtime.
- `DCP-MEM2-3` landed: Coordinator executor profiles support
  `task_types`, workers receive `DATACORE_TASK_TYPE` and
  `DATACORE_TASK_CONTEXT_JSON`, and a targeted Coordinator e2e test proves
  a `memory.compression` task routing to a worker that writes linked
  Runtime `session_briefing` evidence before completing the task.
- `DCP-MEM2-4` landed: Runtime search responses now expose
  `read_model.optional_projection`, pinning semantic/vector projection
  as optional, non-required, `event_id` keyed, rebuildable from Runtime
  events, and backed by mandatory Postgres FTS fallback.
- `DCP-MEM2-5` landed: memory capture input validation now recursively
  blocks raw transcript, prompt/completion, model/tool payload, and
  secret-bearing keys. Product-health/product-doctor support bundles deny
  generated Local Edition tokens/registries, runtime data, raw memory
  helper outputs, transcripts, and opaque model/tool payload artifacts;
  Runtime diagnostic bundles redact the same high-risk log fields.
- `DCP-MEM2-6` landed: `bun run proof:memory` now proves the DB-backed
  adapter capture -> Runtime event -> compression -> memory retrieval ->
  warm-start path plus non-blocking helper failure and support-bundle
  privacy coverage. Local Edition bundles now include the compression
  helper, and the Local Edition proof exercises disabled capture, enabled
  hook capture, Runtime retrieval, compression, and warm-start injection
  from the extracted bundle.

Remaining follow-on evidence:

- `retrieval=memory` remains Postgres FTS-backed today. Optional vector or
  semantic projection semantics are designed and exposed in metadata, but
  no vector backend is configured or required yet.
- Production scheduling and model-backed summarization policy for
  recurring memory compression remain follow-on work. The landed path is
  worker/task-contract ready and deterministic-helper proof-backed.


## Landed memory-operationalization bundle — `DCP-MEM3-1` through `DCP-MEM3-6`

Status: LANDED — `DCP-MEM3-1` through `DCP-MEM3-6` are landed and proof-backed.

This is the follow-on after landed `DCP-MEM2`. `DCP-MEM2` proved the
manual/operator-visible path; `DCP-MEM3` should make memory maintenance
operational without changing the core ownership model. Runtime remains
append-only memory truth, Coordinator schedules and routes work, workers
do summarization/projection work, Gateway governs model egress when
configured, and every relevance result remains traceable to Runtime
`event_id`.

Detailed implementation authority:

- `docs/archive/product/memory-adapter-and-relevance-productionization-plan.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-MEM3-1` | Runtime / read model | LANDED: Runtime publishes memory compression candidates and freshness metadata from event truth via HTTP/MCP, including uncompressed event IDs, latest linked worker briefing, filters, safe counts, and derived-read-model metadata. |
| `DCP-MEM3-2` | Coordinator / scheduler | LANDED: Add a default-off scheduler that reads Runtime candidate metadata and creates normal `memory.compression` tasks without summarizing, calling models, or mutating source events. |
| `DCP-MEM3-3` | Worker / helper | LANDED: Ship a supported deterministic compression-worker command that consumes `DATACORE_TASK_CONTEXT_JSON`, writes linked `session_briefing`, completes with evidence, and blocks visibly when compression cannot proceed. |
| `DCP-MEM3-4` | Optional relevance projection | LANDED: Implement the first default-off projection manifest lifecycle around `read_model.optional_projection`: configure, backfill/rebuild, drift-check, and fallback to Postgres FTS. |
| `DCP-MEM3-5` | Policy / supportability | LANDED: Add operator controls for compression cadence, project/source/type/session/task/phase/redaction filters, projection enablement, and derived projection-artifact support-bundle exclusion while preserving default-off automation. |
| `DCP-MEM3-6` | Product proof / docs | LANDED: Expand the product proof to cover helper/worker/support-bundle privacy, runtime candidate and projection fallback, DB retrieval/warm-start, runtime-client policy, Coordinator scheduling, and worker-routed compression. |

Landed `DCP-MEM3-1` evidence:

- Runtime exposes `get_memory_compression_candidates` and `GET /api/v1/memory/compression-candidates` as contract-backed surfaces.
- Candidate metadata is derived on demand from append-only events: source event IDs, uncompressed event IDs, latest linked worker `session_briefing`, source filters, counts, and read-model ownership metadata.
- Unit/platform coverage proves no-briefing, fresh, new-event, HTTP snake-case filter, MCP/HTTP surface parity, and OpenAPI route coverage.
- DB memory proof coverage now asserts candidate states around capture -> compression -> later source event when `DATACORE_TEST_DATABASE_URL` is available.

Landed `DCP-MEM3-2` evidence:

- Coordinator has a default-off `MemoryCompressionScheduler` controlled by `DATACORE_MEMORY_COMPRESSION_SCHEDULER_ENABLED`.
- The scheduler reads `get_memory_compression_candidates`, deduplicates existing `memory.compression` tasks, and writes normal Runtime `task_start` events with the documented `memory_compression` task context.
- Scheduler failures are logged but do not block ordinary task polling or dispatch.
- Runtime task context schema now formally allows the documented `memory_compression` object consumed through `DATACORE_TASK_CONTEXT_JSON`.

Landed `DCP-MEM3-3` evidence:

- `@datacore/memory-tools/memory-compression-worker` is the supported worker command for `memory.compression` tasks.
- The worker reads `DATACORE_TASK_CONTEXT_JSON`, runs the deterministic compression helper, writes a linked `session_briefing`, and completes the task with both `memory_compression_event` and `memory_compression_event:<event_id>` evidence.
- If source events are missing or model-backed mode is requested without a supported Gateway-backed worker, it blocks the Runtime task with visible evidence and exits non-zero so Coordinator can release the lease.
- Coordinator quickstart packaging includes a `memory.compression` executor profile, and Local Edition support bundles include the worker command next to the helper.

Landed `DCP-MEM3-4` evidence:

- Runtime can enable optional relevance projection status with `DATACORE_RELEVANCE_PROJECTION_ENABLED=true` and a projection manifest path.
- The shipped Runtime CLI now has `relevance-projection-rebuild` and `relevance-projection-status` commands that replay Runtime events into an `event_id` keyed manifest and drift-check content hashes.
- `retrieval=memory` still returns Postgres FTS results from Runtime event IDs; stale or missing projection manifests report `optional_projection.status=rebuild_required` instead of blocking retrieval.
- Tests cover `ready` and `rebuild_required` status reporting, manifest drift detection, CLI surface parity, and DB-backed CLI rebuild/status behavior.

Landed `DCP-MEM3-5` evidence:

- Runtime compression candidates accept a `redaction_state` filter through HTTP and MCP, and the Runtime client exposes it as `redactionState`.
- Coordinator scheduling now has an explicit cadence knob, `DATACORE_MEMORY_COMPRESSION_SCHEDULER_INTERVAL_SECONDS`, plus source/type/memory-kind/session/task/phase/redaction filters and worker assignment env knobs in compose examples.
- Scheduler-created `memory.compression` tasks carry the redaction policy into `context.memory_compression.redaction_state` for worker-visible provenance.
- Product-health and product-doctor support-bundle guards deny generated relevance projection manifests as derived runtime artifacts.

Landed `DCP-MEM3-6` evidence:

- `scripts/prove-memory-compression.sh` is now the MEM3 product proof: helper validation, supported worker command, support-bundle privacy, Runtime candidate/projection fallback, DB retrieval/warm-start, runtime-client policy, Coordinator scheduler, and worker-routed compression all run in one proof lane.
- The DB proof covers candidate detection before compression, linked worker briefing after compression, retrieval through Postgres FTS fallback, `warm_start` injection, and later-event freshness after compression.
- The Coordinator proof covers disabled scheduler behavior, enabled scheduling from Runtime candidate metadata, cadence throttling, redaction policy propagation, and CLI worker execution for `memory.compression` tasks.
- Local Edition real-install proof remains green with disabled memory automation by default and enabled memory capture/compression/warm-start checks from the packaged bundle.

Rules:

- Runtime may expose candidate/freshness metadata derived from events, but
  it must not call models or own scheduling.
- Coordinator may schedule and route `memory.compression` tasks, but it
  must not become memory truth or a second event store.
- Workers may summarize and build projection rows, but every write-back
  must reference Runtime source event IDs.
- Optional vector/semantic projection remains a read model. It cannot be
  required for `retrieval=memory`, and stale/missing projection state must
  fall back to Postgres FTS.
- Automation must remain operator-visible, project-scoped, and safe to
  disable without breaking task/lifecycle workflows.

Acceptance evidence required before landing:

- Runtime candidate/freshness readback is deterministic from existing
  events and ignores raw transcript/model/tool payload artifacts.
- Coordinator can create and route a `memory.compression` task from
  candidate metadata, then record visible block/failure evidence when a
  worker cannot complete it.
- The worker writes exactly one linked `session_briefing` per compression
  task unless idempotency evidence shows the same source event set was
  already compressed.
- Optional projection reports `not_configured`, `ready`, or
  `rebuild_required` accurately and never returns untraceable search
  results.
- Product proof and Local Edition proof show scheduler/projection
  disabled fallback, enabled compression, retrieval, and warm-start.

## Landed engineering-structure bundle — `DCP-STR1-1` through `DCP-STR1-6`

This bundle hardens the implementation shape behind the now-landed
lifecycle behavior. It does **not** add new product surface. It exists
because Runtime is the correct lifecycle truth owner, but too much of
that truth is currently concentrated in one service file while
Coordinator, Gateway, and test helpers hand-copy pieces of the same
contract.

Detailed implementation authority:

- `docs/archive/product/lifecycle-structure-refactor-plan.md`
- supporting diagnosis:
  `docs/archive/reviews/2026-04-30-lifecycle-authority-and-contract-drift.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR1-1` | Runtime / lifecycle decomposition | Split `services/runtime/src/features/tasks/service.ts` by responsibility so lifecycle vocabulary, replay, readiness rules, review-verdict handling, team-state assembly, and lease operations stop living in one oversized service file. |
| `DCP-STR1-2` | Shared contracts / client types | Create a shared cross-service type surface for Runtime-owned lifecycle/read contracts, starting with `auth-resolve`, task claim/release, and `task-team-state`. |
| `DCP-STR1-3` | Coordinator + Gateway / client adoption | Replace handwritten consumer shadows with the shared Runtime-owned client types and route helpers. Coordinator must consume the full published `task-team-state` shape, including `lifecycle_readiness`. |
| `DCP-STR1-4` | Runtime / transport projection | Move duplicated `TaskTeamState` API projection logic into shared Runtime serializer/projection helpers so HTTP and MCP stop hand-projecting the same lifecycle read model separately. |
| `DCP-STR1-5` | Coordinator test architecture | Reduce the competing mock-Runtime surface and shift the riskiest lifecycle behavior checks toward real Runtime-backed integration evidence. |
| `DCP-STR1-6` | Proof / docs / status | Add executable contract-parity / consumer-adoption evidence and land docs/plan alignment in the same change. |

Bundle status:

- `DCP-STR1-1` landed:
  Runtime lifecycle helpers are now split across
  `services/runtime/src/features/tasks/parsing.ts`,
  `replay.ts`, and `readiness.ts`; the main
  `service.ts` file dropped from 1413 lines to 1023 lines while keeping
  Runtime as lifecycle truth owner.
- `DCP-STR1-2` and `DCP-STR1-3` landed:
  shared Runtime client contracts and shared Runtime HTTP route
  constants first landed as shared surfaces and are now promoted into
  the package layer (`packages/runtime-contracts` and
  `packages/runtime-client`), which Coordinator and Gateway consume
  instead of maintaining handwritten shadows.
- `DCP-STR1-4` landed:
  Runtime HTTP and MCP now share the same task claim/team-state
  serializers through
  `services/runtime/src/features/tasks/serializers.ts`.
- `DCP-STR1-5` landed:
  Coordinator's mock Runtime now serves the current team-state contract,
  including `lifecycle_readiness`, and its route literals are aligned to
  the shared Runtime path surface.
- `DCP-STR1-6` landed:
  proof coverage now includes the shared-contract consumer path and the
  mock-runtime team-state parity check.

Verification:

- `services/runtime`: `bun run typecheck`
- `services/runtime`: `bun test tests/platform/tasks-lifecycle.test.ts tests/integration/cutover-readiness.test.ts`
- `services/runtime`: `DATACORE_TEST_DATABASE_URL=<operator-provided-postgres-url> bun test tests/integration/bridge-parity.test.ts tests/integration/legacy-import.integration.test.ts`
- `services/runtime`: `DATACORE_TEST_DATABASE_URL=<operator-provided-postgres-url> bun run check`
- `services/coordinator`: `bun run typecheck`
- `services/coordinator`: `bun test tests/integration/claimer.integration.test.ts`
- `services/gateway`: `bun run typecheck`
- `services/gateway`: `bun test tests/unit tests/integration`

Rules:

- Runtime remains lifecycle truth owner.
- This bundle is allowed to improve structure, not to reassign
  component responsibility.
- Shared client types may reduce contract duplication, but Runtime's
  published contracts remain the authority.
- A green bundle must show less duplication than today, not just
  different file names.

## Landed engineering-distribution bundle — `DCP-STR2-1` through `DCP-STR2-6`

This bundle is the structure follow-on after `DCP-STR1`.
It does **not** add new product surface. It landed to replace the old
`services/shared/src/` reach-through model with explicit internal
workspace packages and package-backed Docker/build paths.

Detailed implementation authority:

- `docs/architecture/codebase-distribution-and-package-boundaries.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR2-1` | Root workspace / build graph | Add a real root workspace manifest and establish `packages/` as a first-class internal package layer so shared code stops depending on sibling source reach-through. |
| `DCP-STR2-2` | Runtime contracts package | Move shared Runtime route/path constants, generated Runtime contract types, and pure wire-shape mappers into a dedicated internal package. |
| `DCP-STR2-3` | Runtime client package + consumer adoption | Publish one supported internal Runtime client package and migrate Coordinator plus Gateway to consume it instead of maintaining large service-local HTTP client surfaces. |
| `DCP-STR2-4` | Runtime internal decomposition follow-on | Continue shrinking Runtime lifecycle and transport hotspots after `STR1`, keeping behavior in Runtime while splitting command, read-model, and lease concerns into smaller modules. |
| `DCP-STR2-5` | Test-support package + mock reduction | Replace the oversized Coordinator mock-Runtime surface with thinner package-owned fixtures/builders and shift more lifecycle-risk coverage onto real Runtime-backed integration tests. |
| `DCP-STR2-6` | Lifecycle vocabulary package + proof / docs | Publish a small shared lifecycle vocabulary package for stable cross-service enums, then add proof gates and docs/plan alignment so the new package boundary is executable rather than aspirational. |

Bundle status:

- `DCP-STR2-1` landed:
  root `package.json` now defines the workspace graph and `packages/`
  is a first-class internal package layer.
- `DCP-STR2-2` landed:
  Runtime route constants and shared Runtime wire contracts now live in
  `packages/runtime-contracts`.
- `DCP-STR2-3` landed:
  Coordinator and Gateway consume `packages/runtime-client` instead of
  maintaining service-local Runtime client surfaces as the primary
  implementation path.
- `DCP-STR2-4` landed:
  Runtime lifecycle parsing/route-contract work now consumes package
  boundaries while keeping Runtime-owned behavior local.
- `DCP-STR2-5` landed:
  reusable mock-Runtime support now lives in
  `packages/platform-test-support`, with Coordinator consuming the
  package-backed surface.
- `DCP-STR2-6` landed:
  stable lifecycle enums now live in
  `packages/lifecycle-vocabulary`, Gateway validates lifecycle context
  against them, and docs/proof lanes were updated to the new package
  model.

Verification:

- `bash scripts/check-docs.sh`
- `services/coordinator`: `bun run typecheck`
- `services/coordinator`: `bun test tests/integration/claimer.integration.test.ts`
- `services/gateway`: `bun run typecheck`
- `services/gateway`: `bun test tests/unit/gateway.service.test.ts`
- `services/runtime`: `bun run typecheck`
- `services/runtime`: `bun test tests/platform/tasks-lifecycle.test.ts`
- `services/runtime`: `bun run audit routes`
- `docker build -f services/coordinator/Dockerfile .`
- `docker build -f services/gateway/Dockerfile .`
- `docker build -f services/runtime/Dockerfile --target runtime-source .`

Rules:

- Services continue to own behavior; packages own contracts, clients,
  vocabulary, and reusable tooling surfaces.
- Runtime remains the only lifecycle enforcement owner.
- `DCP-STR2` must reduce filesystem coupling, not merely rename
  directories.
- The bundle closes only when service builds, tests, and packaging use
  explicit internal package boundaries rather than ad hoc shared source
  reach-through.

## Landed engineering-distribution bundle — `DCP-STR3-1` through `DCP-STR3-6`

Status: LANDED.

This bundle followed `DCP-STR2`.
It did **not** add new product surface. It made the workspace/package
model authoritative in CI, release automation, install workflows, and
the next Runtime-local structure pass.

Detailed implementation authority:

- `docs/architecture/codebase-distribution-and-package-boundaries.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR3-1` | Workspace install / lock authority | Make the root workspace install path and root `bun.lock` the explicit dependency authority so supported installs no longer depend on stale nested `node_modules` or mixed lockfile assumptions. |
| `DCP-STR3-2` | CI dependency-install unification | Update CI lanes to install from the root workspace model instead of repeating service-local install drift across product-health and Runtime verification workflows. |
| `DCP-STR3-3` | Docker / release / proof build-context convergence | Make release, publish, proof, and packaging lanes build from the repo-root workspace graph rather than ad hoc per-service dependency snapshots or temporary build-context rewrites. |
| `DCP-STR3-4` | Internal dependency policy + repo guards | Enforce `workspace:*` for internal packages, ban fallback sibling-path dependency styles, and add repo-level proof that package-boundary rules stay executable. |
| `DCP-STR3-5` | Runtime decomposition pass 2 | Continue shrinking Runtime-local lifecycle and transport hotspots after `STR2`, especially by separating command, read-model, and lease concerns without exporting Runtime business logic into shared packages. |
| `DCP-STR3-6` | Proof / docs / status alignment | Land the workflow, operator, and plan/doc updates that make the root workspace automation model the documented and executable authority. |

Rules:

- `DCP-STR3` must converge the automation model onto the workspace
  model already landed in source.
- The root workspace install path must become the supported default, not
  just a convenience script.
- Runtime behavior stays Runtime-local; this bundle is allowed to
  improve structure and automation, not to create a second lifecycle
  authority.
- The bundle closes only when CI, Docker/release flows, and proof lanes
  stop depending on mixed workspace/service-local dependency models.

Current evidence:

- root `bun run install:workspace` is the supported dependency install
  path and the committed root `bun.lock` is the workspace lock
  authority
- product-health, runtime-check, runtime-release-bar, and
  runtime-publish now install from the repo root workspace model
- service Dockerfiles now copy the workspace manifests needed for a
  frozen root install instead of relying on per-service lockfiles
- Runtime upgrade-proof now builds the current image from the repo root
  workspace context and supports a host-port override for local proof
  runs
- Runtime static invariants now enforce internal `workspace:*`
  dependency policy plus workflow/Docker workspace authority

## Landed engineering-distribution bundle — `DCP-STR4-1` through `DCP-STR4-6`

Status: LANDED.

This is the post-`DCP-STR3` structure follow-on.
It did **not** add new product surface. It converted the
platform-shared auth/audit JSON contracts from a raw
`services/shared/contracts/` filesystem surface into a package-backed
authority, then converged Runtime/build/workflow paths onto that model.

Detailed implementation authority:

- `docs/architecture/codebase-distribution-and-package-boundaries.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR4-1` | Platform contracts package | Publish a dedicated internal package such as `@datacore/platform-contracts` for the platform auth contract and platform audit-event schemas so shared contract ownership stops depending on a raw `services/shared/contracts/` path. |
| `DCP-STR4-2` | Runtime contract-resolution decoupling | Rework Runtime validation, contract-loading, and OpenAPI/reference plumbing so executable surfaces no longer depend directly on repo-relative `services/shared/contracts` paths while preserving one contract authority. |
| `DCP-STR4-3` | Consumer and workflow adoption | Adopt the package-backed platform contract surface in Runtime, Coordinator, Gateway, and root workflows so dependency metadata and path triggers align with the new ownership model. |
| `DCP-STR4-4` | Docker / bundle / proof asset convergence | Make image builds, publish/release proofs, and customer/operator packaging carry platform-shared contract assets from the package-backed surface rather than raw `services/shared/contracts` copies. |
| `DCP-STR4-5` | Shared-path retirement + repo guards | Narrow `services/shared/` to non-executable ownership records and add repo-level guards so new operational/code references do not regress back to `services/shared/contracts` reach-through. |
| `DCP-STR4-6` | Proof / docs / status alignment | Update plan/docs/authority maps and executable proofs so the package-backed platform-contract model is the documented source of truth. |

Rules:

- `DCP-STR4` must close the remaining filesystem coupling around
  platform-shared contracts, not broaden shared ownership casually.
- Runtime remains the owner of Runtime-local HTTP, MCP, and non-platform
  event contracts.
- The shared contract set must stay intentionally narrow: platform auth
  plus the platform audit-event vocabulary unless a later bundle proves
  more.
- The bundle closes only when code, workflows, Docker, and proof paths
  stop treating `services/shared/contracts/` as the live executable
  contract authority.

Current evidence:

- active platform-shared contracts now live under
  `packages/platform-contracts/contracts/`
- Runtime validation loads platform-shared schemas from the package
  surface while preserving legacy validation keys such as
  `event-schemas/coordination_claimed.json` and `http/_auth.json`
- Runtime OpenAPI, Docker, and upgrade/release proof paths now consume
  the package-backed contract surface instead of raw
  `services/shared/contracts` copies
- workflow triggers for Runtime, Coordinator, and Gateway compatibility
  lanes now watch `packages/platform-contracts/**`
- `services/shared/contracts/` is now a historical marker rather than a
  live executable source path
- Runtime static invariants now enforce the package-backed platform
  contract authority and reject regressions to the retired shared path

## Landed engineering-distribution bundle — `DCP-STR5-1` through `DCP-STR5-6`

Status: LANDED.

This is the post-`DCP-STR4` structure follow-on.
It should not broaden the platform-contract set again. It should make
the package-backed contract authority consumable without repo-relative
knowledge of `packages/platform-contracts/contracts/`, so Runtime,
OpenAPI, audit/proof tooling, and shipped artifacts can resolve the
same platform contract assets through one supported package surface.

Detailed implementation authority:

- `docs/architecture/codebase-distribution-and-package-boundaries.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR5-1` | Contract asset manifest + exported package surface | Publish one supported package-owned surface for platform contract asset discovery and resolution so consumers stop hardcoding repo-relative paths into `packages/platform-contracts/contracts/`. |
| `DCP-STR5-2` | Runtime contract-asset resolver adoption | Rework Runtime validation/loading paths to consume platform contract assets through the package surface while keeping Runtime-local contracts owned under `services/runtime/contracts/`. |
| `DCP-STR5-3` | OpenAPI / schema-reference normalization | Remove deep repo-relative platform-schema `$ref` assumptions from the supported OpenAPI surface and replace them with a path-stable generation/materialization model. |
| `DCP-STR5-4` | Tooling / audit / generator adoption | Migrate static audit, generator, and proof helpers away from direct repo-layout scraping so review/verification tooling uses the same supported contract surface as production code. |
| `DCP-STR5-5` | Distribution / Docker / release asset packaging | Ensure built images, publish/release lanes, and extracted artifacts carry platform contract assets through the supported package model rather than incidental raw source-tree copies. |
| `DCP-STR5-6` | Proof / docs / guard alignment | Replace path-coupled proof expectations and align docs/guards/status so the package surface, not the repo layout, is the executable contract-consumption authority. |

Rules:

- `DCP-STR5` must remove repo-layout knowledge from live contract
  consumers, not merely move hard-coded relative paths from one place
  to another.
- `@datacore/platform-contracts` stays intentionally narrow: platform
  auth, platform audit-event schemas, and the metadata needed to
  consume those assets safely.
- hand-authored contract authority must remain singular even if Runtime
  materializes or packages derived assets for OpenAPI/build outputs.
- the bundle closes only when supported code, OpenAPI, tooling,
  Docker/release paths, and repo guards no longer require direct
  `packages/platform-contracts/contracts/...` reach-through as the
  supported model.

Current evidence:

- `@datacore/platform-contracts/assets` now publishes the supported
  platform contract manifest/resolver surface, including explicit asset
  descriptors plus the `DATACORE_PLATFORM_CONTRACTS_ROOT` fallback for
  packaged Runtime environments
- Runtime validation now loads platform-owned schemas through the
  package surface and explicitly excludes the generated OpenAPI mirror
  under `contracts/http/_generated/` from validator authority
- Runtime OpenAPI now references a generated local mirror under
  `services/runtime/contracts/http/_generated/platform-audit-events/`
  rather than deep repo-relative package paths
- Runtime audit/generator/proof paths now consume the same package
  surface or generated mirror model rather than scraping
  `packages/platform-contracts/contracts/` directly
- the shipped Runtime image now sets
  `DATACORE_PLATFORM_CONTRACTS_ROOT=/app/packages/platform-contracts/contracts`,
  and artifact smoke verifies both that package-root contract path and
  the generated OpenAPI audit-schema mirror
- Runtime static workspace-authority proof now asserts path-independent
  package consumption instead of the old repo-relative package-path
  model

## Landed engineering-distribution bundle — `DCP-STR6-1` through `DCP-STR6-6`

Status: LANDED.

This was the post-`DCP-STR5` structure follow-on.
It hardened the internal package layer itself so the workspace package
set no longer behaves like raw source folders with package names.

Detailed implementation authority:

- `docs/architecture/codebase-distribution-and-package-boundaries.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR6-1` | Package-local metadata and contributor surfaces | Add minimal package-local `README.md`, `tsconfig.json`, and ownership notes so each internal package becomes a discoverable maintained unit rather than an implicit source folder. |
| `DCP-STR6-2` | Package export-surface hardening | Make internal package entrypoints explicit and auditable, reducing reliance on ad hoc `./src/*.ts` export wiring and keeping consumers on the declared surface only. |
| `DCP-STR6-3` | Package-local test lanes | Introduce package-owned tests for runtime-client, runtime-contracts, lifecycle-vocabulary, platform-contracts, and platform-test-support so shared behavior stops being verified only through service-local suites. |
| `DCP-STR6-4` | Workspace proof / install integration | Teach the root workspace scripts and CI lanes to include package-local checks so the package layer has an executable verification story at the same authority level as services. |
| `DCP-STR6-5` | Consumer and tooling convergence | Move remaining service/tool assumptions onto package-owned proofs and exported surfaces, shrinking service-local duplication around shared package behavior. |
| `DCP-STR6-6` | Docs / guards / status alignment | Update plan/docs/guards so the internal package layer is documented and enforced as a maintained first-class subsystem, not just an implementation convenience. |

Rules:

- `DCP-STR6` must harden the package layer without turning the repo into
  a published multi-package product.
- each internal package should gain just enough metadata, tests, and
  proof to be maintainable on its own terms.
- service-owned behavior stays in services; package-local tests must
  target shared contracts, helpers, mappers, and client mechanics only.
- the bundle closes only when package ownership, package verification,
  and package entrypoints are explicit and executable in the workspace.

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
  was removed in favor of the package-owned test lane so service suites
  keep integration coverage instead of package-surface duplication.
- `DCP-STR6-6` landed:
  plan/docs/changelog/guards now record the package layer as an active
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

## Closed engineering-automation bundle — `DCP-STR7-1` through `DCP-STR7-6`

Status: CLOSED.

This is the post-`DCP-STR6` structure follow-on for operator automation
and script boundaries.
It does **not** rename supported command families. It keeps `scripts/`
as the stable operator namespace while shrinking maintained logic inside
that namespace and promoting only stable reusable parts into packages.

Detailed implementation authority:

- `docs/architecture/operator-automation-and-script-boundaries.md`

Historical design snapshots (non-authoritative):

- `docs/archive/architecture/repo-directory-structure-target.md`
- `docs/archive/architecture/directory-structure-refactor-plan.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-STR7-1` | Policy and inventory | Land the operator-automation/script-boundary design, classify root scripts, and keep a living inventory of thin wrappers versus implementation modules. |
| `DCP-STR7-2` | Product-doctor modularization | Keep `product-doctor.sh` as the stable command while moving maintained implementation under package-owned TypeScript in `packages/operator-diagnostics`. |
| `DCP-STR7-3` | READY1 tool migration | Keep READY1 command names stable while backing them with `packages/operator-diagnostics/src/client-cutover/` TypeScript modules and thin shell wrappers. |
| `DCP-STR7-4` | Legacy fallback cleanup | Retire the legacy fallback Python/logger exception and keep the supported logger path under Coordinator cutover-owned TypeScript modules. |
| `DCP-STR7-5` | Script boundary guards | Keep script/doc/language boundary guards executable through owned TypeScript modules and repo guards rather than large shell logic. |
| `DCP-STR7-6` | Package-candidate review and promotion | Review stable script internals, record package-owner decisions, and ensure remaining large root scripts are thin or intentionally justified. |

Rules:

- `DCP-STR7` must preserve stable operator command names unless a later
  authority change explicitly deprecates one.
- Bash remains thin glue for process composition; JSON policy, support
  bundle rules, task-draft generation, and reusable diagnostics logic do
  not belong in large root shell scripts.
- Package promotion is for stable reusable logic, not for cosmetic tree
  cleanup.
- The bundle closes only when the supported command-family layout matches
  the directory authority, reusable stable internals have the right
  package owners, and large remaining root wrappers have been thinned or
  intentionally justified.

Current evidence:

- `DCP-STR7-1` landed:
  the operator-automation design, directory target, and script-boundary
  inventory/guard surfaces are all documented and executable.
- `DCP-STR7-2` is package-backed:
  `scripts/product-doctor.sh` is a thin wrapper and maintained product
  doctor implementation now lives under `packages/operator-diagnostics`.
- `DCP-STR7-3`, `DCP-STR7-4`, and `DCP-STR7-5` landed:
  READY1 tools use `packages/operator-diagnostics/src/client-cutover/` TypeScript modules behind
  stable root wrappers, the legacy
  fallback logger now delegates into the Coordinator cutover family, and the
  script/doc/language/package-boundary guards are all repo-executable.
- `DCP-STR7-6` is closed after reviewing the remaining package candidates:
  `packages/memory-tools` owns reusable memory capture/compression
  primitives, `packages/operator-diagnostics` owns shared diagnostics,
  product-health, product-doctor, READY1, Coordinator cutover diagnostics, and
  Claude Desktop config write/verify logic behind stable command facades, and
  `packages/worker-runtime` owns worker runtime task/event update helpers
  consumed by deploy worker wrappers (with `@datacore/operator-diagnostics/worker-runtime`
  retained as a compatibility facade entrypoint).
  `check-package-boundaries.sh` guards these package-backed script boundaries
  explicitly. Operator HTTP/readiness probes remain in
  `packages/operator-diagnostics/src/operator-http.ts`: they are shared across
  diagnostics commands and include unauthenticated probes plus generic HTTP
  requests, so they do not belong in the authenticated Coordinator/Gateway
  `runtime-client` API. Script language/static guards already have package
  owners and package tests. `scripts/sync-phd-vault-to-notion.sh` now delegates
  all env-file parsing to its existing operator-diagnostics implementation.
- Approved proof relocations landed:
  `scripts/prove-planning-ledger-lifecycle.sh` and
  `scripts/prove-human-ai-team-flow.sh` stay the stable commands, while their
  executable proof implementations now live under
  `proofs/planning-ledger-lifecycle/` and
  `proofs/human-ai-team-flow/`.
- `scripts/prove-local-edition-bundle.sh` now follows the same structure:
  the wrapper stays at the root command surface while its Bun proof helpers
  live under `proofs/local-edition/`.
- `scripts/full-platform-compatibility-proof.sh` also now keeps its stable
  shell wrapper while the manifest/env proof helper lives under
  `proofs/compatibility/`.
- `scripts/full-platform-proof.sh` now matches that structure too: the root
  wrapper stays stable while the Bun helper tree lives under
  `proofs/full-platform/`, and downstream proof helpers import that
  shared proof-side surface directly.
- `scripts/front-door-proof.sh` follows the same pattern: the shell
  orchestrator stays in place while its Bun payload/assertion helper tree
  lives under `proofs/front-door/`.
- The root script inventory now classifies the remaining long shell entrypoints
  as purpose-built orchestration: `ci-local-edition-smoke.sh` runs the same
  end-to-end install exercise in CI and operator sessions, while
  `test-with-db.sh` owns throwaway database/container lifecycle around Bun.
  The other maintained root entrypoints are thin wrappers or explicit proof
  orchestrators, so no additional package split is justified.

Verification:

- `packages/operator-diagnostics`: `bun test tests/product-health/*.test.ts`
- `packages/operator-diagnostics`: `bun test tests/phd-notion-sync/env.test.ts`
- `packages/operator-diagnostics`: `bun test`
- `packages/worker-runtime`: `bun test`
- root: `bash scripts/check-package-boundaries.sh`
- root: `bash scripts/check-script-boundaries.sh`
- root: `bash scripts/check-docs.sh`

## Landed Azure worker-bootstrap bundle — `DCP-AI13` through `DCP-AI16`

This bundle turns the already-defined `(cli, model)` naming scheme into
a **Datacore-owned clean-install contract** for the first Azure CLI
worker pool.

Why it exists:

- the eight canonical Azure CLI agent IDs already exist as wrapper/env
  identity
- a clean Datacore install still does **not** yet own that worker-pool
  bootstrap end to end
- the desired product path is: install Datacore, provide Azure endpoint
  URL + API key once, and let Datacore own the remaining AI-team setup
- the first scope should stay intentionally narrow: `codex-azure` and
  `copilot-azure` only

Bundle contents:

| Task | Component | Goal |
| --- | --- | --- |
| `DCP-AI13` | Runtime / identity contract | Freeze the Runtime-owned registry/bootstrap contract for the first Azure CLI worker pool: 9 canonical IDs covering `codex-azure` across the 4 canonical Azure model aliases and `copilot-azure` across those aliases plus `azure-gpt-5.5`. |
| `DCP-AI14` | Local bootstrap / packaging | Extend clean-install Datacore bootstrap so the user provides Azure endpoint URL + API key once, and Datacore seeds the 9 worker identities plus product-owned `codex-azure` / `copilot-azure` launcher config with no repo checkout and no manual Datacore setup. |
| `DCP-AI15` | Dispatch / operations | Make Datacore dispatch and inspection treat those 9 IDs as the canonical Azure CLI worker pool; assignment, status, and operator docs must use the canonical IDs rather than ad hoc user labels. |
| `DCP-AI16` | Proof / docs | Publish the clean-install proof and operator/user docs showing Datacore install -> one Azure credential input -> Codex/Copilot launch -> dispatch-visible 9-role pool, with no user-created Datacore role mapping. |

Current Local Edition evidence:

- `deploy/local-edition/install-datacore-local.sh` now asks for Azure
  endpoint URL + API key once, seeds the 9 worker identities, and
  writes the Local Edition worker registry.
- `deploy/local-edition/codex-azure` and `deploy/local-edition/copilot-azure`
  now launch against the installed Local Edition and rebind their
  Datacore MCP registration to the matching canonical worker identity.
- `scripts/prove-local-edition-bundle.sh` now proves the extracted
  bundle path end to end, including the 9-worker registry and the
  Codex/Copilot launcher registration flow.

Rules:

- First scope is **only** `codex-azure` and `copilot-azure`.
- The user supplies Azure endpoint URL and API key once; Datacore owns
  the remaining worker-pool setup.
- The eight canonical IDs are the first supported Azure CLI worker
  registry. They are fixed product IDs, not per-user free-form names.
- This bundle does **not** expand the resumed-session claim from
  `DCP-AI7` through `DCP-AI12`: Codex remains the only continuity-proof
  path unless a later task proves another client.
- Later clients (Gemini CLI, VS Code, Cursor, Codex CLI packaging
  variants beyond `codex-azure`, etc.) are additive follow-ons, not
  part of this first bootstrap bundle.
- The detailed product authority for this bundle is
  `infra/hosted/dcp2-worker-fleet.json` and `infra/README.md`.

## Landed worker-discovery bundle — `DCP-AI17` through `DCP-AI19`

This bundle closed the visibility gap intentionally left open by
`DCP-AI13` through `DCP-AI16`.

What landed:

- Runtime now publishes MCP `get_workers` as the Datacore-owned worker
  discovery read surface
- Local Edition now mirrors the canonical worker registry into the
  Datacore data home at Runtime-owned paths rather than leaving it as
  bundle-only metadata
- `codex-azure` and `copilot-azure` now publish a heartbeat-aware
  launcher-session presence signal so Datacore can distinguish
  `registered` from `live` and stale heartbeat entries
- `scripts/prove-local-edition-bundle.sh` now proves both the
  Datacore-owned registry view and the first live-presence view through
  Runtime MCP

Bundle contents:

| Task | Component | Goal |
| --- | --- | --- |
| `DCP-AI17` | Runtime / MCP read surface | Closed: Runtime now publishes Datacore-owned MCP `get_workers` for the first Azure CLI pool. |
| `DCP-AI18` | Runtime / launcher presence contract | Closed: Local Edition launchers maintain the Datacore live-presence file under the data home; AUTO2-4 upgrades it to heartbeat-aware semantics. |
| `DCP-AI19` | Proof / docs | Closed: proof and user/product docs now show the worker registry and live view being read through Datacore with explicit `registered` vs `live` semantics. |

Rules:

- `registered` and `live` are distinct states and must not be collapsed
  into one ambiguous "available" flag.
- The live signal is intentionally launcher-driven; heartbeat proves the
  launcher wrapper is alive, not task pickup, task progress, or multi-host
  cluster liveness.
- This bundle does **not** expand resumed-session support beyond the
  existing Codex-only proof.
- The detailed product authority for this bundle is
  `infra/hosted/dcp2-worker-fleet.json` and `infra/README.md`.

## Next committed migration-closure bundle — `DCP-MIG13` through `DCP-MIG18`

This bundle is the final migration/cutover bundle for making Datacore
fully usable from one active product repo rather than a staging shell
plus split-repo lineage.

Why it exists:

- the staging shell is now structurally real
- the live MCP-facing `datacore` identity has **not** been cut over yet
- the split repos may still exist as lineage, but they should no longer
  be treated as supported source surfaces
- the final blockers are operational/release closure, not target-state
  ambiguity

Bundle contents:

| Task | Component | Goal |
| --- | --- | --- |
| `DCP-MIG13` | Coordinator / operations | Active: Azure PostgreSQL administrator credential rotation and the 22-profile worker-registry refresh are complete. The Oct 2 post-rotation official Codex CLI baseline passed and was approved by Luna; the selected-model soak runs once per UTC date Oct 2–12. Close only after the Oct 12 smoke and review, at least 168 hours from baseline, and a clean Runtime-backed report with 11 consecutive dispatch dates, zero fallbacks, and no failed or escalated daily tasks. |
| `DCP-MIG14` | Runtime / operations | **Closed 2026-10-02 for the user-confirmed global Codex scope.** The scoped Azure-hosted Codex audit is `ok` against the Azure Runtime `/mcp` endpoint; its carrier is `.tmp/cutover-audit-bundle-azure-codex/summary.json`. Other client configurations are outside the selected switch set. Keep Local Edition disabled and do not create project-local Codex overrides. |
| `DCP-MIG15` | Runtime + Gateway / release | **Closed 2026-05-31.** v0.1.10–v0.1.15 externally tagged; Gateway compat proof passed locally against in-tree Runtime 0.1.14; Runtime + Gateway row promoted to `supported`. |
| `DCP-MIG16` | Root / CI / release | **Closed 2026-06-01.** Coordinator compat manifest retired `runtime_image: ghcr.io/david3xu/datacore:0.1.2`; all three compat manifests now use `runtime_ref` pointing to the monorepo. Proof scripts handle `runtime_ref` by building from in-tree `services/runtime`. No supported workflow requires a split repo or sibling checkout. |
| `DCP-MIG17` | Cross-component / operations | Execute the live MCP cutover using the runbook: preserve the `datacore` label, repoint real clients, collect post-switch Runtime/Coordinator evidence, and hold the rollback-ready observation window. |
| `DCP-MIG18` | Repo governance / docs | Finish one-repo closure: archive split repos and the old live source surface, rename/promote the monorepo to `datacore`, and rewrite staging-shell wording into live product-root truth without erasing Runtime-only support. |

Rules:

- `DCP-MIG17` does **not** start until the cutover-readiness gate says
  `ready` for the chosen scope.
- `DCP-MIG18` does **not** close in the same window that first switches
  the live endpoint; the rollback observation window must stay intact.
- If `DCP-MIG15` is not closed, the platform may still cut over the
  narrow MCP/front-door path once `DCP-MIG13` and `DCP-MIG14` are green,
  but it must **not** claim full three-service supported closure.

## Immediate basic local-entry bundle — `DCP-LE0-1` through `DCP-LE0-6`

Status: repo-backed daily-use surface is now landed locally. The next
practical product-ready gate is `DCP-MIG13` / `DCP-PL4-6` operational
soak evidence, not more basic setup closure.

This bundle is the repo-backed, basic-usable front-door slice that
should be finished before the real no-fallback dogfooding window starts.

Why it exists:

- the current root stack is technically real, but still too close to an
  operator/developer workflow for daily Claude Desktop use
- the seven-day `DCP-PL4-6` soak is an **operational observation
  window**, not the right place to discover missing basic setup,
  connection, or first-use gaps
- `DCP-LE1` remains the source-free packaging bundle, but the platform
  still needs one honest repo-backed "basic usable" slice before that
  heavier packaging work or the final soak is used as the proving ground

Bundle contents:

| Task | Component | Goal |
| --- | --- | --- |
| `DCP-LE0-1` | Product / scope contract | Freeze the repo-backed basic-local contract: supported daily-use posture = root stack + Claude Desktop primary + Claude Code advanced, with explicit non-goals (`not` source-free, `not` installer-driven, `not` one-click desktop wiring). |
| `DCP-LE0-2` | Root bootstrap / start path | Reduce the current root start flow to one supported repo-root bootstrap/start path for the basic dogfood setup, with clear product-owned defaults instead of per-service setup knowledge. |
| `DCP-LE0-3` | Claude Desktop connection kit | Ship one supported Datacore-owned Claude Desktop connection helper plus validation path that preserves the `datacore` label and targets the repo-root Runtime MCP endpoint. |
| `DCP-LE0-4` | Basic first-use proof | Add one executable repo-backed proof for the intended daily path: bootstrap -> client wiring validation -> front-door request -> Runtime/Coordinator/worker handoff -> visible task progress. |
| `DCP-LE0-5` | Basic local operations | Ship the minimum dogfood operations surface for the repo-backed path: status/readiness, reconnect/repoint, proof rerun, and support-bundle/diagnostic guidance without requiring service-internal knowledge. |
| `DCP-LE0-6` | Soak handoff / docs | Publish the handoff from "basic usable" to "real operational soak": once `LE0` is green, `DCP-MIG13` / `DCP-PL4-6` becomes the next evidence gate rather than the place to finish setup work. |

Rules:

- `DCP-LE0` is **repo-backed** on purpose. It may use the current source
  checkout and root scripts.
- `DCP-LE0` does **not** satisfy the Local Edition `LE1` source-free
  product promise.
- `DCP-LE0` should close before using the seven-day no-fallback window
  as the main proving ground for Claude Desktop daily use on the root
  stack.
- `DCP-MIG13` remains the authority for the actual cutover/soak
  decision; `DCP-LE0` is the prerequisite "basic works for real use"
  slice.
- The detailed authority for this bundle is
  `docs/product/local-edition-packaging-plan.md`.

## Next product-packaging bundle — `DCP-LE1-1` through `DCP-LE1-6`

This bundle is the first end-user packaging bundle for Datacore as a
**free Local Edition**.

Why it exists:

- the current staging-shell path is real, but still too close to a
  builder/operator workflow
- the desired next product is a local, binary-only Datacore edition for
  end users who do **not** receive source code
- the user should be able to connect through a packaged local client
  path while Datacore keeps its own state on the local machine

This bundle does **not** replace the migration bundle above.
`DCP-MIG*` owns one-repo cutover. `DCP-LE1-*` owns the free local
productization path.

`DCP-LE1` is the source-free **local bundle** slice. It is the first
shippable packaged Local Edition form, but it is not yet the signed
installer / supervisor product shape.

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-LE1-1` | Product / packaging contract | Freeze the Local Edition v1 contract: binary-only, local-data promise, supported client posture = Claude Desktop primary + Claude Code advanced, full three-service topology, and explicit non-goals. |
| `DCP-LE1-2` | Build / release | Produce a reproducible Local Edition release artifact from the monorepo root that packages the full three-service Datacore product as a source-free local bundle and can be installed without a repo checkout or source tree. |
| `DCP-LE1-3` | Local bootstrap | Ship the first-run helper that creates local state, generates secrets/config, and starts the packaged Runtime, Coordinator, and Gateway services with one user action. |
| `DCP-LE1-4` | Client integration | Ship the supported packaged local connection paths: Claude Desktop as the primary simple path and Claude Code as the secondary advanced path. `LE1` may still use generated local config artifacts rather than final one-click installer wiring. |
| `DCP-LE1-5` | Local operations | Ship update, restart, backup/restore, and uninstall behavior for the packaged Local Edition. |
| `DCP-LE1-6` | End-user proof / docs | Publish the non-technical user guide plus a clean-machine proof from download to first real use from both supported clients, with Claude Desktop as the primary simple path and Claude Code as the advanced path. |

Rules:

- Local Edition is a **product** bundle, not a demand to expose all
  three internal services in the user model.
- Local Edition supports both Claude Desktop and Claude Code without
  source-code distribution; Claude Desktop is the primary non-technical
  path and Claude Code is the advanced path.
- All Datacore editions, including Local Edition, ship the full
  three-service platform; editions differ by packaging and UX, not by
  removing core services.
- `DCP-LE1` must stay local-first, recoverable, and operationally
  simple even before installer-grade packaging exists.
- Local Edition closes only when the packaged artifact, not the source
  repo, is the thing a user installs and runs.
- The detailed authority for this bundle is
  `docs/product/local-edition-packaging-plan.md`.

## Follow-on Local Edition bundle — `DCP-LE2-1` through `DCP-LE2-6`

This is the installer/supervisor follow-on for Local Edition after the
source-free bundle exists.

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-LE2-1` | Installer packaging | Ship signed desktop installers for supported operating systems. |
| `DCP-LE2-2` | Supervisor / background service | Run the full platform behind a product-owned local supervisor instead of user-facing lifecycle scripts. |
| `DCP-LE2-3` | One-click client wiring | Replace generated/manual config handoff with product-owned connection flows for Claude Desktop and Claude Code. |
| `DCP-LE2-4` | Control surface | Ship a minimal control surface for status, reconnect, backup/export, and uninstall behavior. |
| `DCP-LE2-5` | Install/update UX | Ship normal installer-driven install, update, and uninstall behavior with explicit local-data retention choices. |
| `DCP-LE2-6` | Product proof / docs | Prove the clean-machine installer-driven Local Edition flow and publish the final end-user install simulation. |

Rules:

- `DCP-LE1` proves the source-free local bundle.
- `DCP-LE2` proves the final signed-installer desktop-product shape.
- Signed installers, a background supervisor, and one-click client
  wiring are target-state Local Edition packaging, not the minimum bar
  for `DCP-LE1`.

## Next front-door lifecycle bundle — `DCP-FD1-1` through `DCP-FD1-6`

This bundle is the next product-behavior bundle after the lifecycle
docs were aligned around the front door, Runtime, Coordinator, Gateway,
and worker boundaries.

Why it exists:

- the docs now state the intended software-team interaction model
  clearly
- the missing gap is no longer architectural ambiguity; it is product
  behavior closure
- the human should be able to ask the front door to continue, delegate,
  review, or rework without relying on operator convention or hidden
  prompt discipline

This bundle does **not** reassign component roles.
Runtime stays the system of record, Coordinator stays the wake/route
engine, workers stay execution roles, and Gateway stays the
behind-the-scenes governance plane.

Detailed implementation authority:

- `docs/archive/product/front-door-lifecycle-control-plan.md`

Landed locally so far:

- `DCP-FD1-1` Runtime contract is now present through MCP
  `request_task_action`, HTTP `POST /api/v1/task-actions`, and persisted
  `task_action_request` events.
- `DCP-FD1-3` Runtime team-state read is now present through MCP
  `get_task_team_state` and HTTP `GET /api/v1/task-team-state`, with
  assignee, active-lease, eligible-worker, latest-action, and
  wake-readiness reporting.
- `DCP-FD1-2` Coordinator now reads Runtime team-state before dispatch,
  honors delegated target overrides from `task_action_request`, and
  emits Runtime-visible escalation when no eligible worker or no valid
  routing path exists.
- `DCP-FD1-4` Root front-door proof now exercises both a positive
  delegated-route flow and a negative reviewer-isolation escalation flow
  through Claude Code, Runtime `request_task_action`,
  Runtime `get_task_team_state`, Coordinator audit, and Runtime readback.

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-FD1-1` | Runtime / front-door contract | Add the Runtime-owned front-door lifecycle-action contract so requests like continue, delegate, review, and rework are captured as explicit Datacore intent rather than hidden chat convention. |
| `DCP-FD1-2` | Coordinator / orchestration | Consume the Runtime-owned lifecycle-action contract and wake, resume, reroute, or escalate the matched worker role with phase-aware routing and reviewer isolation intact. |
| `DCP-FD1-3` | Runtime / worker-team surface | Publish the front-door-readable team state needed for lifecycle control: eligible worker roles by phase, current assignee/lease, and why a requested wake did or did not happen. |
| `DCP-FD1-4` | Front-door proof | Add an executable proof from front-door request -> Runtime lifecycle intent -> Coordinator wake/route -> worker evidence -> updated Runtime lifecycle state. |
| `DCP-FD1-5` | Product / operations docs | Publish the front-door usage and operator docs for the new lifecycle-control surface across Claude Desktop and Claude Code without exposing raw worker setup burden to the user. |
| `DCP-FD1-6` | Plan-of-record | Keep `plan.md`, the support matrix, and the lifecycle/interaction docs aligned in the same change. |

Rules:

- Front doors remain human-facing; workers remain execution-only roles.
- Runtime remains the lifecycle truth surface.
- Coordinator performs orchestration from Runtime state and does not
  become a second task database.
- Gateway remains optional governance infrastructure for outbound model
  usage and must not become the supported front door as part of this
  bundle.
- `DCP-FD1` closes only when the behavior is executable and proof-backed
  from the front door, not merely described in docs.

## Next front-door usability bundle — `DCP-FD2-1` through `DCP-FD2-6`

This bundle is the next front-door product slice after `DCP-FD1`
landed the primitive lifecycle-control surface.

Why it exists:

- `DCP-FD1` proved the low-level contract, but the front door still has
  to compose too many primitives by convention
- Claude Desktop remains the intended simple front door, but the
  current surface is still too close to operator knowledge
- the next product need is not another architectural note; it is a
  smaller, more trustworthy front-door surface

Detailed implementation authority:

- `docs/product/front-door-surface-implementation-plan.md`

Landed locally so far:

- `DCP-FD2-1` and `DCP-FD2-2` now have a shipped MCP read path: `front_door_briefing` resolves the active project from an explicit argument or Runtime default, then assembles active task phase groups, Runtime lifecycle/wake readiness, recent decisions/lessons, and registered/live worker state from Runtime-owned services.
- `DCP-FD2-3` now has the current-implementation Claude Desktop handbook at `docs/operations/front-door-claude-desktop-handbook.md`.
- `DCP-FD2-4` now has the first high-level MCP wrappers: `wake_worker`, `send_to_review`, `request_rework`, and `front_door_health_of`. They compose existing Runtime lifecycle primitives and return Runtime-owned team state instead of introducing a second workflow authority.
- `DCP-FD2-5` now has Coordinator honest-execution guards: worker Runtime-target preflight blocks mismatched `WORKER_RUNTIME_URL` before dispatch, silent successful worker exits classify as `executor_silent_success`, and escalated execution failures write Runtime `task_block` evidence instead of leaving front-door users with only an indefinite active task.
- The first `DCP-FD2-6` drift guard is already wired through `scripts/check-doc-commands.sh` and the product-health quick lane. Bundle-decision capture was attempted but the active Runtime MCP endpoint was unreachable in this window.

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-FD2-1` | Runtime / MCP session context | Add a trusted project-context path for front-door sessions. |
| `DCP-FD2-2` | Runtime / front-door briefing | Add the first compound front-door read primitive. |
| `DCP-FD2-3` | Product / handbook | Publish the current-implementation Claude Desktop workflow handbook, including one explicit current-gaps-versus-target section so interim behavior is not mistaken for the final product shape. |
| `DCP-FD2-4` | Runtime / action wrappers | Add the first product-owned high-level front-door verbs above the current primitives. |
| `DCP-FD2-5` | Coordinator + bridge | Make worker liveness, worker MCP-target mismatch, and silent-worker failure honest enough for front-door use. |
| `DCP-FD2-6` | Runtime + product-health | Add the doc-command existence drift gate and record this bundle's own front-door drift corrections as Runtime-visible decisions. |

Rules:

- `DCP-FD2` does not move lifecycle truth out of Runtime.
- `DCP-FD2` does not move orchestration out of Coordinator.
- `DCP-FD2` is not a request for a magical planner layer; it is a
  request for a better product-owned front-door surface.
- The handbook is part of the bundle, but not sufficient evidence by
  itself; at least one new Runtime front-door primitive must land in the
  same bundle family.
- Full decision/lesson-on-close discipline remains a separate
  memory/lifecycle hardening slice; `DCP-FD2` only captures the
  front-door-facing drift/decision artifacts needed to keep this bundle
  trustworthy.

Recommended execution slices:

- `FD2-A`: `DCP-FD2-1`, `DCP-FD2-2`, `DCP-FD2-3`, and the
  doc-command-drift portion of `DCP-FD2-6`
- `FD2-B`: `DCP-FD2-4` — landed locally
- `FD2-C`: `DCP-FD2-5` — landed locally

`FD2-A` is the first required slice because documentation must arrive
with a real primitive in hand rather than compensating for its absence.

## Next auto-workflow bundle — `DCP-AUTO1-1` through `DCP-AUTO1-7`

This bundle is the next product-level automation slice after the
front-door primitive and usability work. It turns the current
Claude Desktop -> Runtime -> Coordinator -> worker execution spine into
a repeatable multi-round lifecycle workflow.

Detailed implementation authority:

- `docs/architecture/auto-workflow-current-state-and-blockers.md`

Why it exists:

- the core dispatch spine exists, but Claude Desktop still has to
  compose too many lifecycle primitives by convention
- implementation work is naturally multi-round: plan, implement,
  report blockers, ask questions, review, rework, and close
- worker-to-worker communication should remain Runtime-backed and
  auditable, not hidden peer-to-peer chat
- Local Edition should prove the user-facing auto workflow, not only
  individual service primitives

Landed locally so far:

- `DCP-AUTO1-1` has the first Claude Desktop multi-round operating
  protocol at `docs/operations/claude-desktop-auto-workflow.md`. It
  defines the repeated read -> decide -> write -> wait/re-read ->
  summarize loop over existing Runtime tools and explicitly forbids
  side planner state, peer worker chat, or Coordinator-owned lifecycle
  state.
- `DCP-AUTO1-2` has the Claude Desktop planning-ledger adoption
  protocol at `docs/operations/claude-desktop-planning-ledger-protocol.md`.
  It defines how the front door uses existing Runtime
  `get/create/revise/link/close_planning_ledger` tools during repeated
  worker rounds without creating a second planner artifact.
- `DCP-AUTO1-3` has the first Runtime helper for turning an open ledger
  item into an executable task: MCP `create_task_from_planning_ledger`
  creates the task, appends the ledger link event, and returns task-team
  state without creating a second task or planner model.
- `DCP-AUTO1-4` has the worker-facing evidence contract at
  `docs/operations/ai-worker-evidence-contract.md`. It formalizes how
  workers use existing Runtime `required_evidence`, `context.evidence`,
  review verdict, blocker, and ledger-link surfaces.
- `DCP-AUTO1-5` has the review/rework/close protocol at
  `docs/operations/review-rework-close-protocol.md`. It codifies the
  existing Runtime review verdict, readiness, required evidence, close
  lesson, and Coordinator follow-through behavior as the front-door
  operating flow.
- `DCP-AUTO1-6` has task-specific worker-session resume: Coordinator
  asks Runtime for a task-linked session first, falls back to
  project/agent/tool only when no task session exists, and avoids
  cross-task fallback when the task-linked session is unusable.
- `DCP-AUTO1-7` has the Local Edition proof path: the packaged Runtime
  MCP surface now proves ledger -> task -> worker evidence -> review
  verdict -> lesson -> ledger close through `proofs/auto-workflow/`.

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-AUTO1-1` | Front door / conversation loop | LANDED: Claude Desktop's multi-round role is explicit: read Runtime, advance lifecycle, ask humans only for decisions, and summarize state from Runtime. |
| `DCP-AUTO1-2` | Runtime / planning-ledger adoption | LANDED: reuse the existing ADR 0020 / `DCP-LEDGER1` planning ledger and define how Claude Desktop creates, revises, links, and closes it during multi-round work. |
| `DCP-AUTO1-3` | Runtime / task creation helper | LANDED: add MCP `create_task_from_planning_ledger`, a supported front-door path that creates correctly shaped lifecycle tasks from ledger items. |
| `DCP-AUTO1-4` | Runtime + worker contract | LANDED: define minimum worker evidence before review/completion and expose missing evidence through team-state readiness. |
| `DCP-AUTO1-5` | Runtime + Coordinator | LANDED: harden implementation -> review -> rework/approve -> close as a repeatable product workflow over existing Runtime and Coordinator gates. |
| `DCP-AUTO1-6` | Coordinator / worker sessions | LANDED: prefer task-linked worker sessions for resume, then fall back to project/agent/tool only when no task session exists. |
| `DCP-AUTO1-7` | Local Edition proof / docs | LANDED: prove one packaged Claude Desktop-style request can be planned, task-shaped, evidence-backed, reviewed, and closed through Runtime truth. |

Implementation placement:

- Runtime-owned MCP contracts and helper behavior stay under `services/runtime/`.
- Coordinator session-selection changes stay under `services/coordinator/`.
- Shared typed clients/contracts stay under `packages/`.
- Proof command wrappers may stay in `scripts/`, but proof implementation belongs under `proofs/auto-workflow/`.
- `ops/` is only for non-command operational assets; it is not a replacement home for product command logic.

Rules:

- `DCP-AUTO1` does not move lifecycle truth out of Runtime.
- `DCP-AUTO1` reuses ADR 0020 / `DCP-LEDGER1`; it must not create a
  second planning artifact or routing model.
- `DCP-AUTO1` does not make Coordinator a planner or task database.
- `DCP-AUTO1` does not add hidden worker peer-to-peer chat.
- `DCP-AUTO1` treats multiple Claude Desktop / worker rounds as the
  expected implementation model.
- `DCP-AUTO1` closes only when the Local Edition proof exercises the
  end-to-end workflow from packaged surfaces.

## Live-seat auto-workflow readiness bundle — `DCP-AUTO2-1` through `DCP-AUTO2-9`

AUTO1 proves the Runtime-backed workflow shape in source and Local
Edition proof wiring. `DCP-AUTO2` is the next bundle because the live
Claude Desktop seat still needs cutover, reliability, and execution
control before a human can run that workflow end to end from the current
MCP connection.

Detailed implementation authority:

- `docs/archive/architecture/auto-workflow-live-seat-readiness.md`

Bundle contents:

| Task | Scope | Goal |
| --- | --- | --- |
| `DCP-AUTO2-1` | Runtime release / live MCP cutover | LIVE VERIFIED at Runtime endpoint: required AUTO1/front-door tools are present; stale Claude Desktop `mcp-remote` bridge lifecycle remains under AUTO2-3. |
| `DCP-AUTO2-2` | Coordinator live proof | LIVE VERIFIED + SOURCE FIXED: safe proof task dispatched successfully, Local Edition defaults to merged codex/copilot executor profiles, and route lookup failures now become explicit Runtime `task_block` events. |
| `DCP-AUTO2-3` | Read-path reliability | DIAGNOSTIC LANDED: Local Edition status probes the Claude Desktop launcher for required AUTO workflow tools; remaining work is Claude Desktop-side cache/reconnect behavior for already-open chats. |
| `DCP-AUTO2-4` | Worker liveness truth | SOURCE LANDED: Local Edition and host-bridge launchers write heartbeat-backed presence; Runtime surfaces `liveness_state`, `last_heartbeat_at`, and stale detection in worker/team-state views. |
| `DCP-AUTO2-5` | Context metadata ergonomics | LIVE VERIFIED: `context.metadata` is accepted by the running Runtime; direct HTTP event `019df325-8329-756a-81e8-4e761ef52485` proves the deployed schema path. |
| `DCP-AUTO2-6` | Per-client project/session continuity | Add durable front-door session/project context so Claude Desktop does not have to pass `project` manually on every call. |
| `DCP-AUTO2-7` | Worker output and cancel control | Define read-visible worker progress streaming and a cancel path that can stop or mark active dispatch safely. |
| `DCP-AUTO2-8` | Provider failure recovery | Surface worker/provider quota or auth failure as explicit Runtime blockers with suggested retry/reroute actions. |
| `DCP-AUTO2-9` | Runtime-enforced bundle discipline | Require plan bundle status changes to have linked Runtime task/evidence events before marking slices LANDED. |

Rules:

- Do not duplicate AUTO1 workflow primitives.
- Treat source proof, packaged proof, and live-seat proof as separate
  claims.
- Keep Runtime lifecycle truth authoritative.
- Keep Coordinator as dispatcher, not planner.
- Use `context.metadata` for caller-owned context fields; do not loosen
  event schemas into ungoverned arbitrary top-level context.

## Closed Wave-1 lifecycle correctness bundle — ledger `wave1-lifecycle-correctness-2026-06-11`

Status: **CLOSED** at in-tree release **`0.1.65`** (2026-06-13), planning-ledger
revision **10**. Parent ledger `audit-triage-wave-2026-06-12` closed after
the diagnostic-audit triage wave shipped **`0.1.64`**.

Scope was the five P1-NEAR lifecycle gaps (Gaps **3**, **5**, **6**, **7**,
**10**). Gap **6** shipped as the close-phase `missing_lesson_capture`
readiness gate (`8abc30d`); ledger revision **11**.

| Gap | Deliverable | Primary evidence |
| --- | --- | --- |
| 3 | Creation-time `required_evidence` defaults for `phase=implementation` | `IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE` materialized in `task_start` (`2224b6f`); tests in `services/runtime/tests/platform/tasks-lifecycle.test.ts` |
| 5 | Opt-in rework iteration limit with design escalation | `DATACORE_REWORK_ITERATION_LIMIT` + `review-followthrough.ts`; telemetry under `context.metadata.coordinator_rework` (`fb3624b`, `aaab321`) |
| 6 | Lesson capture gate-enforced at close | `lesson_ref` vocabulary + close-phase `missing_lesson_capture` readiness gate (`8abc30d`); enforceable on any phase via explicit `required_evidence`, not in the impl-create default |
| 7 | Structured handoff Phase A + B | Shipped in 0.1.65 (`HandoffStructuredSummary`, producer and consumer; `417325e`, `ecfb274`, `ef915b2`); producer retired in remediation Stage 4 on 2026-09-26, old handoff files remain readable |
| 10 | Completed-implementation review advance gate + opt-in auto-dispatcher | Runtime `lifecycle_readiness` evidence gate (`eaaec64`); Coordinator `ReviewAutoDispatcher` behind `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED` |

**Live Local Edition smoke (step 3, 2026-06-13):** on `datacore-local` at
`0.1.65` with dispatcher enabled, HTTP smoke against Runtime at
`127.0.0.1:53123` verified: (a) impl create materializes the Gap-3 default
evidence keys; (b) complete without evidence leaves
`lifecycle_readiness.ready=false` and does **not** auto-create a review task;
(c) `code_node` + complete with full evidence satisfies the gate and the
dispatcher creates `{impl-id}-review` within one Coordinator poll (~2s).
Task ids: `wave1-smoke-1781311859175` /
`wave1-smoke-1781311859175-review`.

**Operator notes from live enablement:**

- Enable `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true` in coordinator env
  and recreate the coordinator container (see
  `deploy/local-edition/coordinator.env.example`).
- `lifecycleReadiness.ready` includes worker eligibility; smoke tasks need
  `assigned_to` set to a **registered** catalog worker (e.g.
  `codex@azure-gpt-5.4`), not an unregistered alias like `claude-code`.
- Host port mapping follows bundle `.env` (`DATACORE_HTTP_PORT`); a shell
  `DATACORE_HTTP_PORT` override can desync published ports from the in-container
  listen port.
- **Follow-on fix (post-0.1.65, shipped in working tree):** Coordinator
  `listTasks` scans in `ReviewAutoDispatcher` and `review-followthrough` now
  respect Runtime's max **`limit=100`** (see `CHANGELOG.md` `[Unreleased]`).

Index: `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md`;
release notes: `services/runtime/RELEASES/0.1.65.md`; gap map:
`docs/archive/operations/ai-team-role-gap-analysis.md`.

## Active Wave-2 operational hardening bundle — ledger `wave2-operational-hardening-2026-06-13`

Status: **CLOSED** (planning-ledger revision **1**, 2026-06-13; shipped `78a96b8`).
Wave-1 lifecycle correctness closed at **`0.1.65`**; audit-triage wave closed at
**`0.1.64`**; markdown deep-clean and OpenAPI version sync landed on `main`
(`4343eb9`, `6ef3c00`).

Scope is **bounded tech-debt cleanup** accumulated during the audit-triage and
Wave-1 pushes — fix-in-place refactors that keep the codebase honest before
pulling the P2 production-readiness roadmap (healthchecks, logging, backup, etc.).

**Sequencing:** items are ordered by dependency and blast radius. Each slice
ships with tests + `bun run check` (or the affected service lane) green. No
release tag required until a slice changes published contracts or operator-facing
behavior worth noting in `CHANGELOG.md`.

| ID | Item | Size | Acceptance |
| --- | --- | --- | --- |
| W2-1 | **T9c** — canonical cross-package `readOptionalString` | S | **Done** — `@datacore/lifecycle-vocabulary/src/value-readers.ts`; coordinator, worker-runtime, and runtime `features/shared` re-export. |
| W2-2 | **`parseEnvContent` consolidation** | S | **Done** — consume-only callers delegate to `parseShellEnvText` (`local-entry/root-env.ts`, `proofs/full-platform/proof.ts`); verbatim rewrite path stays on `root-env-parser.ts`. |
| W2-3 | **Bridge env-default sweep** | M | **Done** — `DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS` required (fail-loud in `main()`); explicit value in `deploy/local-edition/.env.example`. |
| W2-4 | **Questions HTTP projection (Gap 7 residual)** | M | **Done** — `GET /api/v1/questions`; endpoint remains available to Runtime clients. The retired structured-handoff producer no longer consumes it. |
| W2-5 | **Doctor cwd-order test flake** | S | **Done** — doctor run-plan test seeds `.env`; workspace discovery sorts `readdir` for deterministic ordering. |
| W2-6 | **T9 deferred utility cluster** | L | **Slice 6a done** — `readJsonObject` in `local-entry/common.ts` delegates to `json.ts`; runtime scripts `parseArgs` ×3 delegate to `scripts/shared/args.ts`. Remaining clusters (`loadConfig`, raw-fetch) deferred. |

Index: `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md` §Wave 2;
audit provenance: `docs/audits/diagnostic-2026-06-12/03-duplication-dead-surface.md`,
`09-triage-todos.md`.

## Active Wave-3 production-readiness bundle — ledger `wave3-production-readiness-floor-2026-06-13` — **CLOSED** (2026-06-13)

Status: **CLOSED** (planning-ledger revision **1**, 2026-06-13). Parent context:
Wave-2 tech-debt closed (`78a96b8`); Wave-1 lifecycle correctness at **`0.1.65`**.

Scope is the **P2-ROADMAP production-readiness floor** — healthchecks, structured
logging, log aggregation, backup/restore, chaos tests, JSONL schema evolution,
resource limits, and graceful upgrades for the Local Edition sidecar stack.

**Sequencing:** P2-1 → P2-8 per `docs/archive/product/product-readiness-roadmap-2026-06-09.md`.
P2-3 depends on P2-2 file sink; P2-5 references P2-4 backup semantics.

| ID | Item | Size | Acceptance |
| --- | --- | --- | --- |
| P2-1 | **Healthcheck endpoints** | S | Middleware `/healthz`, bridge `/health`, orchestrator health JSON (`running`, `last_jsonl_read_ts`, `last_trigger_ts`, `sessions_tracked`) return 200 + structured JSON. |
| P2-2 | **Structured logging** | L | Sidecar stack (orchestrator, bridge, cost-middleware) emit parseable JSON lines with `level`, `ts`, `component`, `message`, `context`. |
| P2-3 | **Centralized log aggregation** | M | Components write under `$DATACORE_HOME/logs/<component>/`; `tail-datacore-local` interleaves live logs. |
| P2-4 | **Backup/restore extended** | M | Tarball includes JSONL, orchestrator state, handoff files, bridge state; restore verifies manifest integrity. |
| P2-5 | **Chaos scenario notes (historical)** | L | The former source files under `deploy/local-edition/chaos-tests/` only printed static expected-loss JSON and were removed as dead on 2026-10-02. This is a closed historical ledger item; no active chaos-test harness remains. |
| P2-6 | **Schema evolution** | M | Cost JSONL records carry `schema_version`; orchestrator reads v0 + v1; migration script for additive fields. |
| P2-7 | **Resource limits** | L | Middleware returns 503 when over concurrency cap; orchestrator LRU-evicts excess tracked sessions. |
| P2-8 | **Graceful version upgrades** | M | `install-datacore-local --upgrade` preserves operator state, JSONL, tokens; idempotent re-run. |

**Out of ledger (operator / product decisions):**

- **P0** close GitHub PRs #11/#12, MCP OAuth reconnect, **audit-E** fresh-VM readiness.
- **P3–P6 roadmap** — tracked in `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md`; starts after P2-1…P2-8.
- **W2-6 deferred** — `loadConfig`, raw-fetch clusters remain open.

Index: `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md` §Wave 3;
source: `docs/archive/product/product-readiness-roadmap-2026-06-09.md` §P2.

## Active Wave-4 security foundation bundle — ledger `wave4-security-foundation-2026-06-13` — **OPEN**

Status: **OPEN** (planning-ledger revision **1**, 2026-06-13). Parent context:
Wave-3 production-readiness floor closed (`b00fd26`); Runtime at **`0.1.65`**.

Scope is the **P3-ROADMAP security foundation** — threat model, secrets hygiene,
key rotation, audit log, pricing-table integrity, multi-tenant scoping, and
manual client-token re-mint tooling for Local Edition + platform sidecars.

**Sequencing:** P3-1 → P3-7 per `docs/archive/product/product-readiness-roadmap-2026-06-09.md`.
P3-2…P3-7 reference P3-1 trust boundaries; P3-5 depends on middleware startup path.

| ID | Item | Size | Acceptance |
| --- | --- | --- | --- |
| P3-1 | **Threat model** | M | `docs/security/threat-model.md` documents trust boundaries, threats per boundary, mitigations, residual risk. |
| P3-2 | **Secrets hygiene audit** | L | Grep every log/JSONL/error path for accidental secret leakage; close gaps or document accepted risk. |
| P3-3 | **Key rotation procedure** | M | Documented + tested zero-downtime rotation for `DATACORE_LITELLM_API_KEY` and Azure keys. |
| P3-4 | **Audit log** | M | Separate `audit-events.jsonl` tracks starts, stops, config changes, auth failures. |
| P3-5 | **Pricing table integrity** | M | HMAC-sign `pricing-per-model.json`; middleware refuses to start on tamper. |
| P3-6 | **Multi-tenant scoping** | M | Cost JSONL records `project_id`; queries scope to project. |
| P3-7 | **Manual client-token re-mint** | S | `rotate-client-tokens.sh` wraps Runtime CLI agent-revoke + agent-create; rewrites `generated/client-tokens.env`. |

**Out of ledger (operator / product decisions):**

- **P4–P6 roadmap** — tracked in `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md`; may parallelize P4 docs with Wave 4.
- **W2-6 deferred** — `loadConfig`, raw-fetch clusters remain open.

Index: `docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md` §Wave 4;
source: `docs/archive/product/product-readiness-roadmap-2026-06-09.md` §P3.

## Compatibility matrix v0

This is the placeholder shape. Real version ranges land when component
repos can attach release IDs.

| runtime | coordinator | gateway | identity_contract | audit_contract | topology_contract | status | notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0.1.x | n/a | n/a | ADR 0008 | n/a | Runtime-only | supported | shipped today; grandfathered (predates the CI-evidence rule) |
| 0.1.14 | n/a | n/a | ADR 0008 | ADR 0009 | Runtime-only | supported | v0.1.10–v0.1.15 externally tagged 2026-05-31; `GET /api/v1/auth/resolve` shipped in v0.1.3 (2026-04-29). |
| 0.1.14 | 0.0.0 | n/a | ADR 0008 | ADR 0009 | Runtime + Coordinator | supported | Validated by root `.github/workflows/coordinator-runtime-compatibility.yml` building from monorepo `services/runtime`. DCP-MIG16: retired split-repo `runtime_image`; proof now drives from `runtime_ref`. |
| 0.1.14 | n/a | 0.0.0 | ADR 0008 | ADR 0009 | Runtime + Gateway | supported | Gateway compat proof passed locally 2026-05-31 against in-tree Runtime. DCP-MIG15 closed. |
| 0.1.14 | 0.0.0 | 0.0.0 | ADR 0008 | ADR 0009 | Full platform | unsupported | Executable proof exists; promotion waits on DCP-PL4-6 seven-day Coordinator soak evidence. |

Rules:

- A row marked `future`, `upgrade-runtime-first`, or `unsupported`
  becomes `supported` only when CI in at least one participating repo
  validates that exact row and any note-level gates are closed.
- A `supported` row never silently downgrades. If a release breaks the
  row, mark it `deprecated` or `unsupported` in the same change.
- The Runtime-only `0.1.x` `supported` row predates the CI-evidence
  rule and is grandfathered. All future `supported` rows must have
  CI evidence in a participating repo at promotion time.

## Sequencing rules

1. **The contract gate binds.** No Coordinator or Gateway implementation
   work counts as committed product work until ADRs 0009–0011 are
   Accepted.
2. **Runtime's standalone story is non-negotiable.** Every mid- and
   long-term change must keep Runtime-only in the compatibility
   matrix as a first-class supported row.
3. **Coordinator before Gateway.** The default order is Platform-3/4
   before Platform-5/6.
4. **Platform changes update the matrix in the same change.** If the
   matrix is not updated, the change is incomplete.
5. **Component plans extend horizons; the platform plan owns them.**
   A component plan may say "this work belongs to short-term"; only
   this file may redefine what short-term means.
6. **Speculative items live as Datacore tasks**, not in this file.
   Promotion happens when prerequisites are proven.
7. **Component-state changes update plan files in the same change.**
   Any change that flips a component's platform state (repo created,
   short-term horizon closed, implementation started, topology row
   moves from `future` to `supported`) must update the platform plan,
   the affected component strategic plan, and the affected repo
   README in the same change. This is the components-side counterpart
   of rule #4.

## Open questions still owed explicit resolution

These were earlier platform design questions and are tracked here for
visibility; resolution is owned by the relevant component plan or by
a platform-level ADR.

| # | Question | Status / Owner |
| --- | --- | --- |
| 1 | Claim model: lease expiry only, or lease + heartbeat? | **Resolved** by Runtime ADR 0012: expiry + optional explicit release, no heartbeat in v1 |
| 2 | Coordinator scope: tasks only, or tasks + questions? | **Resolved** by Coordinator ADR 0001 (`DCP-PL3-1`): tasks-only first; question handling deferred |
| 3 | Gateway ingress shape: which client protocol first? | Open; owned by Gateway component plan (pin to first real client demand) |
| 4 | Audit durability under Runtime outage: spool, queue, or fail-closed? | Half-resolved: Gateway component plan commits to bounded retry with visible degraded mode for v1; needs platform-level ADR if it is to bind cross-component |
| 5 | Compatibility ownership: stays in this workspace or moves to a dedicated platform repo? | Open; **owner reassigned** — Platform-7 cannot own this question because Platform-7 is the matrix deliverable. Promote to a long-term ADR predecessor of Platform-7 |

## When to update this file

Update this file only when one of the following becomes true:

- a cross-component contract changes (any of the rows in §"Cross-component contracts")
- the compatibility matrix changes a row's status
- a horizon's exit criterion is met (mark it complete) or proven wrong
- a new platform-level open question opens or an existing one resolves
- the recommended sequencing changes

Implementation detail and slice-level rules belong in the component
plans, not here.
