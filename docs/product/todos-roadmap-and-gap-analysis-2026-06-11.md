# Implementation TODOs — Roadmap + Role Gap Analysis

Last updated: 2026-06-13

## Purpose

Single TODO index derived from two source documents:

- `docs/archive/product/product-readiness-roadmap-2026-06-09.md` — the P-series product-readiness roadmap. P0 (11 items) and P1 (7 items) shipped end-to-end in releases 0.1.50 → 0.1.63. P2–P6 (39 items) remain as the operational hardening / security / docs / performance / long-term backlog.
- `docs/archive/operations/ai-team-role-gap-analysis.md` — the role-archetype-vs-implementation gap map (14 gaps with severity + plug-fix), preserved as a June 2026 evidence snapshot. Current role assignments are maintained in `docs/operations/ai-team-role-allocation.md` and the hosted worker manifest.

This doc is an index, not a contract. Every TODO links back to its source section. Priorities are derived from the source docs' own ordering + dependencies, not invented here.

## Status snapshot (as of release 0.1.65 / `18bfcde`)

| Source | Item count | Shipped | Pending |
| --- | --- | --- | --- |
| Roadmap P0 | 11 | 11 | 0 |
| Roadmap P0-12 (new during P0-4 work) | 1 | 1 | 0 |
| Roadmap P1 | 7 | 7 | 0 |
| Roadmap P2 (operational hardening) | 8 | 8 | 0 |
| Wave-3 production-readiness (P2-1…P2-8) | 8 | 8 | 0 |
| Wave-4 security foundation (P3-1…P3-7) | 7 | 3 | 4 |
| Roadmap P4 (documentation) | 8 | 0 | 8 |
| Roadmap P5 (performance) | 5 | 0 | 5 |
| Roadmap P6 (long-term) | 12 | 0 | 12 |
| Wave-2 tech-debt (W2-1…W2-6) | 6 | 6 | 0 |
| Role gap analysis | 14 | 5 | 9 |
| **Total pending** | **74** | — | **54** |

**Wave-1 lifecycle correctness (ledger `wave1-lifecycle-correctness-2026-06-11`,
rev **11**):** all five P1-NEAR gaps (**3**, **5**, **6**, **7**, **10**)
shipped in **`0.1.65`** — Gap **6** as the close-phase `missing_lesson_capture`
gate (`8abc30d`). Live Local Edition smoke on 2026-06-13 exercised Gap 10
with dispatcher enabled.

| Gap | Shipped | Commit(s) | Decision (when recorded) |
| --- | --- | --- | --- |
| 3 | `required_evidence` defaults at impl create | `2224b6f` | `019ebc38-0e68` |
| 5 | Rework iteration limit + design escalation | `fb3624b`, `aaab321` | — |
| 6 | Lesson capture gate-enforced at close (`missing_lesson_capture`) | `8abc30d` | `019eb6ed-9525` |
| 7 | Structured handoff Phase A + B | `417325e`, `ecfb274`, `ef915b2` | `019ebe13-a66a` |
| 10 | Evidence-gated completion + review auto-dispatcher | `eaaec64` | `019ebc45-a555` |

## How to read priorities

- **P1-NEAR**: top 5 gap-analysis items the doc itself ranked by impact-per-effort. Implement these first — they unblock or simplify everything below.
- **P2-ROADMAP**: the P2 tier from the roadmap (operational hardening). Production readiness gates.
- **P3-ROADMAP**: P3 tier (security). Adjacent to operational hardening; pick after at least P2 minimum is met.
- **P4-ROADMAP**: P4 tier (documentation). Can be parallelized with P2/P3 because docs don't share code paths.
- **P5-ROADMAP**: P5 tier (performance). Defer until correctness is locked.
- **P6-ROADMAP**: P6 tier (long-term). Truly future work; capture here so it isn't lost.
- **P-GAP-LATER**: the 9 remaining gap-analysis items not in the near-term 5. Lower severity per the source doc.


## P1-NEAR — top 5 from `ai-team-role-gap-analysis.md` next-step priority

These are the role / lifecycle correctness layer. The gap analysis ranked them by impact-per-effort; this section preserves that order and turns each into a concrete TODO.

### TODO 1 — Lesson capture as required_evidence (Gap 6)

- [x] **What**: Make lesson capture gate-enforced (no longer opt-in) via a close-phase readiness gate.
- **Source**: `ai-team-role-gap-analysis.md` Gap 6 (medium severity).
- **Shipped**: **`0.1.65`** — `lesson_ref` vocabulary + the close-phase `missing_lesson_capture` readiness gate (`8abc30d`, decision `019eb6ed-9525`); a close cannot proceed without a task-linked `lesson`. Enforceable on any phase when explicitly listed in `required_evidence`. Intentionally **not** in the implementation-create default (lessons belong at close, after review).
- **Why first**: biggest knowledge-carry-forward lever in the whole gap list. Lessons trapped in chat history don't surface in future `datacore:search` or `warm_start`.
- **Estimated independence**: high — single-file readiness contract update + test. Doesn't depend on other TODOs.

### TODO 2 — Acceptance-criteria contract defaults per task_type (Gap 3)

- [x] **What**: Default `required_evidence` per `task_type` so `phase=design` tasks require `decision_ref`, `phase=implementation` tasks require `test_evidence`, etc.
- **Source**: `ai-team-role-gap-analysis.md` Gap 3 (medium severity).
- **Shipped**: **`0.1.65`** (`2224b6f`, decision `019ebc38-0e68`). Implementation tasks materialize `IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE` at `startTask` when `required_evidence` is absent (six keys); explicit `[]` remains an opt-out. Live smoke 2026-06-13 confirmed six keys on impl create.
- **Plug**: The `required_evidence` field exists but defaults empty. Adding a task-type → required-evidence default table closes the structure-vs-discipline gap that lets implementation proceed without a recorded decision.
- **Follow-on**: extend defaults to `phase=design` and other task types beyond implementation-only materialization.
- **Estimated independence**: medium — depends on TODO 1's evidence vocabulary being clear, plus per-task_type defaults coordination.

### TODO 3 — Phase auto-advance in Coordinator (Gap 10)

- [x] **What**: Coordinator detects "impl task has test_evidence + status=completed + no review task linked yet" and auto-creates the review task (instead of requiring the operator to call `prepare_review_flow` manually).
- **Source**: `ai-team-role-gap-analysis.md` Gap 10 (medium severity).
- **Shipped**: **`0.1.65`** (`eaaec64`, decision `019ebc45-a555`). Runtime blocks completed-implementation advance until evidence is satisfied; Coordinator `ReviewAutoDispatcher` is **opt-in** via `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true`. Live smoke 2026-06-13: review task auto-created within one poll after evidence satisfied.
- **Operator note**: `lifecycleReadiness.ready` is the full readiness surface (includes worker eligibility). Post-release fix: dispatcher `listTasks` scan respects Runtime's `limit` max of 100 (`63fb8a4` doc pass; landed in tree before next bundle cut).
- **Plug**: (historical) Tasks could sit stuck when the operator forgot to advance the lifecycle. Opt-in auto-dispatch closes the impl→review hop when evidence is satisfied.
- **Estimated independence**: medium — depends on TODOs 1+2 having clear evidence semantics. Coordinator change touches the scheduler hot path so needs more careful test coverage.

### TODO 4 — Structured handoff schema (Gap 7)

- [x] **What**: Switch P1-3 producer (`deploy/host-worker-bridge/src/handoff-summarizer.ts`) from flat-string summary to a structured shape: `{decisions_made, files_touched, open_questions, next_steps}`.
- **Source**: `ai-team-role-gap-analysis.md` Gap 7 (low severity).
- **Shipped, then retired 2026-09-26**: **`0.1.65`** Phase A + B (`417325e`, `ecfb274`, `ef915b2`, decision `019ebe13-a66a`). The automatic producer was removed in codebase remediation Stage 4; the consumer retains compatibility with existing handoff files.
- **Plug**: Today the lean summarizer writes a natural-language string. A structured shape is more useful to the consumer side (`injectHandoffSummary` in `litellm-cost-middleware.ts`) and to operators reading handoff files. Consumer stays compatible by serializing the structured fields into the system block.
- **Estimated independence**: high — touches only P1-3 codepath. Producer + consumer + file format change in one cohesive PR.

### TODO 5 — Rework iteration limit (Gap 5)

- [x] **What**: Add a rework counter on the task + automatic escalation to phase=design after N iterations (N is operator-config, default likely 3).
- **Source**: `ai-team-role-gap-analysis.md` Gap 5 (low-medium severity).
- **Shipped**: **`0.1.65`** (`fb3624b`, audit closeout `aaab321`). Opt-in `DATACORE_REWORK_ITERATION_LIMIT`; review follow-through counts `rework_requested` verdicts and escalates to `phase=design` when exceeded. Telemetry under `context.metadata.coordinator_rework` (not top-level `rework_iteration`).
- **Plug**: Today nothing stops an infinite rework loop. A structural-issue task that should bounce back to design can ping-pong impl↔review forever.
- **Estimated independence**: high — task-state field + one branch in `resume_rework_flow`. Doesn't depend on TODOs 1-4 but reads naturally after them.


## P-GAP-LATER — 9 remaining gaps from `ai-team-role-gap-analysis.md`

Lower severity per the source doc. Order preserved.

| # | Gap | Severity | One-line plug |
| --- | --- | --- | --- |
| [ ] G1 | Phase coverage hole — 5 of 8 phases have no catalog worker | Medium | Already documented in `ai-team-role-allocation.md` (post-78bab77); no code change needed unless adding catalog entries |
| [ ] G2 | Front door is not in the catalog | Low | Document explicitly (done in 78bab77); revisit if/when a worker-catalog-conformant front-door surface is needed |
| [ ] G4 | Review independence is structural only, not cognitive | Medium | Add a "blind review" mode — reviewer sees only spec + evidence, not implementer's reasoning. Requires evidence/reasoning separation in task context |
| [ ] G8 | Reviewer/evidence separation is implicit | Medium | Companion to G4. Split task context into `implementation_evidence` (test output, files changed) vs `implementation_reasoning` (front-door notes) |
| [ ] G9 | Lean dispatch is not operator-facing | Low | Add an operator CLI surface for direct lean invocation (`lean-azure classify <input>`, `lean-azure extract <input>`) |
| [ ] G11 | No QA / acceptance tester separate from reviewer | Low | Add a new worker family or catalog flag for acceptance testing distinct from code review. Currently folded into copilot |
| [ ] G12 | Premium-tier escalation is not a routing primitive | Low | Add `AZURE_PREMIUM_MODEL_ALIAS` map symmetric to `AZURE_ROUTINE_MODEL_ALIAS` (5.4-nano → 5.4-mini → 5.4 → 5.5) |
| [ ] G13 | Reasoning-need is not a routing dimension | Low | Add a routing helper that auto-routes "needs_reasoning=true" tasks to the codex family (the only family with reasoning-capable models) |
| [ ] G14 | Cross-project knowledge transfer is manual | Low | Surface lessons across projects in `warm_start` / `front_door_briefing` when explicitly asked, or by topical relevance |


## P2-ROADMAP — Operational hardening (8 items)

Production-readiness gates. Recommended order is the doc's own ordering (P2-1 through P2-8). Each TODO links back to `product-readiness-roadmap-2026-06-09.md`.

| # | Item | One-line scope |
| --- | --- | --- |
| [x] P2-1 | Healthcheck endpoints on every component | Middleware has /healthz, bridge has /health, orchestrator health JSON (`running`, `last_jsonl_read_ts`, `last_trigger_ts`, `sessions_tracked`). |
| [x] P2-2 | Structured logging | Sidecar stack emits parseable JSON lines with `level`, `ts`, `component`, `message`, `context`. |
| [x] P2-3 | Centralized log aggregation | Components write under `$DATACORE_HOME/logs/<component>/`; `tail-datacore-local` interleaves live logs. |
| [x] P2-4 | Backup/restore extended | Tarball includes JSONL, orchestrator state, handoff files, bridge state; restore verifies manifest integrity. |
| [x] P2-5 | Chaos scenario notes (historical) | The former files under `deploy/local-edition/chaos-tests/` only printed static expected-loss JSON; removed as dead on 2026-10-02. No active chaos-test harness remains. |
| [x] P2-6 | Schema evolution | Cost JSONL `schema_version`; orchestrator reads v0 + v1; migration script for additive fields. |
| [x] P2-7 | Resource limits | Middleware returns 503 over concurrency cap; orchestrator LRU-evicts excess tracked sessions. |
| [x] P2-8 | Graceful version upgrades | `install-datacore-local --upgrade` preserves operator state, JSONL, tokens; idempotent re-run. |

## P3-ROADMAP — Security (7 items)

Adjacent to operational hardening. Pick after at least P2 minimum is met.

| # | Item | One-line scope |
| --- | --- | --- |
| [x] P3-1 | Threat model | docs/security/threat-model.md — trust boundaries, threats per boundary, mitigations, residual risk |
| [x] P3-2 | Secrets hygiene audit | Grep every log/JSONL/error path for accidental secret leakage. Close gaps or document as accepted risk |
| [x] P3-3 | Key rotation procedure | Documented + tested zero-downtime rotation for DATACORE_LITELLM_API_KEY + Azure keys |
| [ ] P3-4 | Audit log | Separate audit-events.jsonl tracks starts, stops, config changes, auth failures |
| [ ] P3-5 | Pricing table integrity | HMAC-sign pricing-per-model.json. Middleware refuses to start on tamper |
| [ ] P3-6 | Multi-tenant scoping | Cost JSONL records project_id. Queries scope to project. Prevents accidental cross-project view |
| [ ] P3-7 | Manual client-token re-mint script | rotate-client-tokens.sh wrapping Runtime CLI agent-revoke + agent-create, rewriting generated/client-tokens.env. Decision 2026-06-11: client agent IDs are install-stamped, never auto-rotated (preserves event-log source attribution); script covers deliberate re-mint only |


## P4-ROADMAP — Documentation (8 items)

Can be parallelized with P2/P3 because docs don't share code paths.

| # | Item | One-line scope |
| --- | --- | --- |
| [ ] P4-1 | Operator quickstart | One page: clone → install → first lean call. Fresh operator completes in <30 min following docs only |
| [ ] P4-2 | Architecture diagram | docs/architecture/overview.mermaid — operator → wrapper → middleware → LiteLLM → Azure with JSONL/orchestrator/bridge side-channels |
| [ ] P4-3 | Operator runbooks | docs/runbooks/ — change pricing, change threshold, rotate keys, restart services, debug failed dispatch, inspect cost over a window |
| [ ] P4-4 | Failure mode catalog | "If you see X, it means Y, do Z." 20+ entries from observed real failures |
| [ ] P4-5 | API stability policy | docs/api-stability.md — stable contracts (header names, JSONL shape) vs internal module boundaries. Lock down with tests |
| [ ] P4-6 | Client SDKs | Typed Python + TypeScript clients: invoke lean, read JSONL, subscribe to handoff events |
| [ ] P4-7 | Examples directory | examples/manager-fanout/ + examples/cost-rollup/ + examples/handoff-loop/ + examples/agentic-with-checkpoint/ — each runs end-to-end with one command |
| [ ] P4-8 | CHANGELOG style | Adopt strict Keep a Changelog format. Lint past entries |

## P5-ROADMAP — Performance (5 items)

Defer until correctness is locked.

| # | Item | One-line scope |
| --- | --- | --- |
| [ ] P5-1 | Benchmark baseline | Committed bench suite: middleware throughput, P50/P95/P99 latency overhead, orchestrator polling overhead vs JSONL size. Baseline numbers in docs |
| [ ] P5-2 | Orchestrator seek-based read | Full-file-reread per poll won't scale past ~100MB. Switch to fd+seek for incremental reading |
| [ ] P5-3 | Middleware concurrency scale | Load test single Bun instance. If bottleneck, design horizontal scale (N instances behind port-sharing or load balancer) |
| [ ] P5-4 | Stream tee zero-copy | Profile T5 tee. Reduce post-redaction copy overhead to <5% |
| [ ] P5-5 | Postgres backpressure | Runtime event-log writes need backpressure + queue-and-drop semantics with metrics under load |

## P6-ROADMAP — Long-term (12 items)

Truly future work. Captured so it isn't lost.

| # | Item | One-line scope |
| --- | --- | --- |
| [ ] P6-1 | Multi-host story | Distributed mode: shared middleware host, multiple operators, central JSONL, central orchestrator |
| [ ] P6-2 | Web UI / control plane | datacore-ui on localhost: cost over time, sessions tracked, handoff events, worker health |
| [ ] P6-3 | Cost budgets and alerts | Per-project monthly budget. At N% threshold, log + optional webhook. Fires once per day |
| [ ] P6-4 | Rate limiting | Per-session, per-project, per-model rate limits. Middleware returns 429 when exceeded |
| [ ] P6-5 | Provider abstraction | Currently Azure-only. Plug in Anthropic-direct, OpenAI-direct, Bedrock without changing wrapper code |
| [ ] P6-6 | Worker performance scoring | Track per-(worker, model, task_type) success rate, avg cost, avg latency. Surface degradation alerts |
| [ ] P6-7 | Cost-aware Coordinator routing | Coordinator picks workers by capability AND cost. Same workload measurably cheaper than naive dispatch |
| [ ] P6-8 | Replay testing | Capture real JSONL traffic, replay through middleware to detect regressions in cost calc + retry logic |
| [ ] P6-9 | Public stability commitment | Written semver commitment + automated compat tests across N versions |
| [ ] P6-10 | License inventory | Dependency license inventory + automated license scan in CI |
| [ ] P6-11 | Platform self-telemetry | Opt-in OpenTelemetry instrumentation in middleware/bridge/orchestrator for CPU/memory/IO overhead |
| [ ] P6-12 | Disaster recovery playbook | DR playbook for total-loss scenario (Postgres + JSONL + ~/.datacore-local gone). Quarterly drill |


## Suggested execution waves

These are recommendations grounded in the source docs' own priority/dependency notes — not new opinion.

### Wave 1 — Lifecycle correctness layer (P1-NEAR 2–5) — **CLOSED at 0.1.65**

Shipped in release **`0.1.65`** (2026-06-13), planning ledger
`wave1-lifecycle-correctness-2026-06-11` revision **10**. Items: Gap **3**
(evidence defaults), Gap **10** (review advance gate + opt-in auto-dispatcher),
Gap **7** (structured handoff), Gap **5** (rework iteration limit). Live
Local Edition smoke on 2026-06-13 verified the impl→review auto-dispatch path
with `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true`.

**Still open from the original P1-NEAR top five:** none — Gap **6** closed at
**`0.1.65`** (`8abc30d`, close-phase `missing_lesson_capture` gate).

### Wave 2 — Operational hardening tech-debt (`wave2-operational-hardening-2026-06-13`)

Planning ledger revision **1** (2026-06-13). Bounded fix-in-place cleanup before
the P2 production-readiness floor. Authority: `plan.md` §Active Wave-2 bundle.

- [x] **W2-1 / T9c** — one canonical cross-package home for lenient `readOptionalString` (`@datacore/lifecycle-vocabulary/value-readers`; coordinator + worker-runtime + runtime shared re-export).
- [x] **W2-2** — consolidate consume-only `parseEnvContent` onto `parseShellEnvText` (`local-entry/root-env.ts`, `proofs/full-platform/proof.ts`); verbatim rewrite path unchanged on `root-env-parser.ts`.
- [x] **W2-3** — bridge env-default sweep: `DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS` required (fail-loud); explicit in `deploy/local-edition/.env.example`.
- [x] **W2-4** — Questions HTTP projection (`GET /api/v1/questions`); the Runtime endpoint remains available, while the structured-handoff client helper was retired in remediation Stage 4.
- [x] **W2-5** — doctor run-plan test seeds workspace `.env`; workspace discovery sorts directory names.
- [x] **W2-6 slice 6a** — `readJsonObject` delegate (`local-entry/common` → `json.ts`); runtime script `parseArgs` ×3 → `services/runtime/scripts/shared/args.ts`. `loadConfig` + raw-fetch clusters deferred.

### Wave 3 — Production-readiness floor (P2-1…P2-8) — **CLOSED** (2026-06-13)

Planning ledger revision **1** (2026-06-13). Authority: `plan.md` §Active Wave-3 bundle.

- [x] **P2-1** — healthcheck JSON on middleware `/healthz`, bridge `/health` (+ orchestrator sub-object), orchestrator snapshot fields.
- [x] **P2-2** — structured logging for sidecar stack (orchestrator, bridge, cost-middleware).
- [x] **P2-3** — `$DATACORE_HOME/logs/<component>/` + `tail-datacore-local`.
- [x] **P2-4** — backup/restore extended (JSONL, orchestrator state, handoff files, manifest).
- [x] **P2-5** — historical descriptor-only expected-loss scenarios; source files removed as dead on 2026-10-02. No active chaos-test harness remains.
- [x] **P2-6** — cost JSONL `schema_version` + migration script + tolerant reads.
- [x] **P2-7** — middleware concurrency cap (503) + orchestrator session LRU eviction.
- [x] **P2-8** — `install-datacore-local --upgrade` preserves state idempotently.

### Wave 4 — Security foundation (P3-1…P3-7) — **OPEN**

Planning ledger revision **1** (2026-06-13). Authority: `plan.md` §Active Wave-4 bundle.

- [x] **P3-1** — `docs/security/threat-model.md` (trust boundaries, threats, mitigations, residual risk).
- [x] **P3-2** — secrets hygiene audit + structured-log redaction (`docs/security/secrets-hygiene-audit-2026-06-13.md`).
- [x] **P3-3** — `rotate-provider-keys.sh` + `docs/operations/local-edition-key-rotation.md`.
- [ ] **P3-4** — `audit-events.jsonl` for starts, stops, config changes, auth failures.
- [ ] **P3-5** — HMAC-signed `pricing-per-model.json`; middleware tamper refusal.
- [ ] **P3-6** — cost JSONL `project_id` + scoped queries.
- [ ] **P3-7** — `rotate-client-tokens.sh` manual re-mint script.

### Wave 5 — Operator docs (P4-ROADMAP 1–8)
Parallelizable with Wave 3/4. P4-1 (quickstart) + P4-2 (architecture diagram) + P4-7 (examples) give the highest external-facing return per hour.

### Wave 6 — Performance + long-term (P5-ROADMAP, P6-ROADMAP)
Defer until Waves 2–5 are mostly green. Performance work without a correctness floor is premature optimization; long-term items are scope-not-locked until product direction settles.

### Wave 7 — Remaining gaps (P-GAP-LATER 9 items)
The 9 lower-severity gap items can be picked up opportunistically alongside any wave they thematically fit (e.g. G12/G13 routing primitives slot naturally into any cost-routing work in Wave 6; G14 cross-project knowledge slots into Wave 5 docs work).

## References

- `docs/product/product-readiness-roadmap-2026-06-09.md` — source for P0-P6 items.
- `docs/archive/operations/ai-team-role-gap-analysis.md` — source for the 14 gaps + the prioritized top-5 "next steps".
- `docs/operations/ai-team-role-allocation.md` — operational role map (cross-reference for which catalog identity handles which phase).
- `packages/platform-contracts/src/ai-worker-catalog.ts` — single source of truth for the AI worker catalog this whole roadmap centers on.

## Maintaining this doc

- Mark items shipped by changing `[ ]` to `[x]` and adding a one-line evidence note (commit hash + release version).
- New items discovered during execution belong in their source doc first (roadmap or gap analysis), then propagate here.
- This file is an *index*, not a *contract*. The source docs win on disagreement.
