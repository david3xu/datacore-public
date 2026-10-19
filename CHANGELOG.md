# Changelog

All notable changes to `datacore-platform` are recorded in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
This project follows independent service versioning per ADR 0011 — Runtime,
Coordinator, and Gateway each carry their own semver. The compatibility
matrices at `services/coordinator/compatibility/runtime-coordinator.json`
and `compatibility/full-platform.json` declare which version tuples are
supported.

This file does NOT assert release status. Entries here describe what has
landed in source. A change appearing in `[Unreleased]` is in the working
tree; it ships to operators only when the team cuts an image and bundle
release. The compatibility matrix is the authority for what is
"supported" in the team's sense.

## [Unreleased]

### Public source preparation

- Prepare an MIT source snapshot with fresh history and no private local records.
- Align package and image licensing; retain MIT notices in distribution artifacts.


## [0.1.77] - 2026-09-26

### Added

- **Agent tokens can be revoked over HTTP and can expire.** `POST /api/v1/agents/revoke` (admin
  scope) replaces the CLI-only revocation that on a hosted deployment needed an interactive
  `az containerapp exec`; admin tokens now expire after 30 days by default. Existing tokens are
  unaffected. See `services/runtime/RELEASES/0.1.77.md`.

### Removed

- **Two Runtime project gates that did nothing useful:** the task-history memory events gate and
  the explicit-project gate.

### Fixed

- **Host bridge:** the lean handoff summarizer had failed whenever enabled since 0.1.61, because
  `callLeanOrEscalate` passed its arguments in the wrong order; the bridge's typecheck and full test
  suite now run in CI.
- **Coordinator:** dispatch context merges only a task's own lifecycle events.

## [0.1.76] - 2026-08-29

### Added

- **Run logs carry their own attribution.** Every worker log the host bridge spawns now opens with a
  single-line `worker_run_metadata` record (schema version 1) naming project, task_id, agent_id,
  worker_session_id and started_at, with optional attempt/executor_id/lease_id. The contract lives in
  `packages/platform-contracts` and is shared by the bridge writer and the trace exporter, so identity
  travels with the bytes: a copied log cannot be separated from what produced it. Filenames now carry a
  worker-session suffix and are created with the `wx` flag, so two same-second launches by the same agent
  fail before spawn rather than appending two sessions into one file. Operator guide:
  `docs/operations/agent-trace-export.md`.

### Fixed

- **The trace exporter could ship one project's sessions as another's evidence.** It copied every `.log`
  it found before deciding attribution, then joined logs to tasks on agent name plus a time window. Two
  instances run the same agent identities over the same dates, so a colliding window reads as a legitimate
  match -- the join failed closed against a missing window but never against a wrong one. Selection is now
  exact: a log ships only when its embedded metadata is valid AND `metadata.project` equals the requested
  project, and a trajectory cites it only when project and task_id both match. Excluded logs are counted by
  reason (`unreadable`, `invalid_metadata`, `missing_metadata`, `other_project`) in `manifest.json` without
  copying their names or contents. Logs written before this contract are legacy and are intentionally
  unverifiable; they are excluded rather than guessed at.
- **One unparseable timestamp aborted an entire export.** `occurredAt` returns undefined precisely when
  `Date.parse` is non-finite, so the verdict renderer's `?? Date.parse(timestamp)` fallback produced NaN in
  exactly the case it fired, and `new Date(NaN).toISOString()` throws `RangeError`. A single malformed
  timestamp on one review verdict therefore destroyed every other task's evidence in the same bundle.
  Rendering now degrades to the stored string, matching what the manifest already did.
- **The bridge could write metadata its own reader rejects.** `workerRunMetadata` guarded agent_id, project
  and task_id but took `worker_session_id` as an unchecked parameter; an empty one type-checked, was written,
  and was then rejected on read -- so the run vanished from its own bundle as `invalid_metadata` instead of
  failing where the cause was visible. It now throws at the write, and a round-trip test asserts that what
  the writer emits is what the parser accepts, so the two cannot drift apart.
- **Regeneration left stale evidence behind.** `agent-run-logs/` and `trajectories/` are removed and
  recreated on each export, so a log excluded by a stricter pass cannot survive physically from an earlier
  one. Only those two exporter-owned subdirectories are removed, and the source runs directory is refused if
  it is one of them or sits inside one.


- **Local Edition dispatch readiness** — install now forces the supported pull
  poller on even when an upgrade inherits `false`, replaces stale or
  non-executable Claude/Codex path pins, and doctor verifies executability rather
  than mere path existence. The start helper preserves the bridge credential
  instead of replacing it with the Coordinator credential, and bridge startup
  verifies that Runtime resolves the token to the configured bridge identity
  before any worker can spawn.
- **Forwarded worker-session authorship** — bridge close/stale writes and
  Coordinator close/staleness writes now send the worker as both the forwarded
  effective identity and event source, satisfying Runtime's source-match rule.
  These best-effort lifecycle writes previously received 403 and could disappear
  silently.
- **Coordinator `listTasks` scan limit** — `ReviewAutoDispatcher` and
  `review-followthrough` scans corrected to Runtime max **100** (also noted
  in `[0.1.65]` release notes).

## [0.1.65] - 2026-06-13

### Fixed

- **Coordinator `listTasks` scan limit** — `ReviewAutoDispatcher` and
  `review-followthrough` used `limit: 500` against Runtime's max-100 cap,
  causing dispatcher polls to fail when the watchdog was enabled. Both scans
  corrected to **100**.

### Added — Wave-1 lifecycle correctness (ledger `wave1-lifecycle-correctness-2026-06-11`)

- **Gap 3 — per-task_type `required_evidence` defaults at creation** — implementation tasks materialize `test_evidence` (and phase-appropriate keys) at `start_lifecycle_work` / planning-ledger task creation so empty `required_evidence` no longer slips through (`2224b6f`).
- **Gap 10 — completed-implementation review advance gate + review auto-dispatcher** — Runtime `lifecycle_readiness` blocks advancing a completed implementation task until declared evidence is present; Coordinator opt-in `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED` auto-creates review tasks when readiness is satisfied (`eaaec64`).
- **Gap 7 — structured handoff (Phase A + B)** — `HandoffStructuredSummary` contract on handoff files; deterministic producer via `warm_start` `task_brief` (ADR 0022) + narrow event reads; observability injection via `readHandoffFile` + `formatHandoffInjectionText` (`417325e`, `ecfb274`, `ef915b2`).
- **Gap 5 — rework iteration limit with design escalation** — opt-in `DATACORE_REWORK_ITERATION_LIMIT`; review follow-through escalates to a linked `phase=design` task after N `rework_requested` verdicts; iteration telemetry under `context.metadata.coordinator_rework` (`fb3624b`, `aaab321`).

### Changed

- **Install inherits operator Azure inputs across upgrades** — `6adb4c7` re-exports secrets from the prior bundle's `generated/azure-cli.env` on upgrade (first live exercise in this release — expect `[install] Inherited N Azure operator input(s)` in logs).
- **Env-file logical reader** — consume-only callers use the logical reader; install population footgun migrated (`cc70dac`).
- **Bridge runtime lookup timeout de-dup** — `runtimeLookupTimeoutSecondsFrom(env)` shared between `defaultConfig` and `buildSummarizerFromEnv` (`ef915b2`).

### Verification

- Full suite **2129/2129** via `scripts/test-with-db.sh` on the merged `main` tree.

## [0.1.64] - 2026-06-12

### Fixed (2026-06-12 diagnostic-audit triage wave)

- **Full test suite green on a real database** — `scripts/test-with-db.sh` (new canonical with-DB lane: fresh throwaway Postgres per run) reaches 2103/2103 for the first time. The wave repaired stale proofs rather than masking them: the MCP proven-services e2e caught up with review-handoff readiness and verdict-terminal semantics; the legacy-import integration test passed the pre-rename `defaultProject` option (production CLI callers were unaffected) and `importLegacySnapshot` now fails loudly on a missing `importProject`; the Local Edition proof-helper worker fixture derives from the canonical catalog (`EXPECTED_WORKERS`) instead of a hardcoded 16-entry copy that went stale when the `lean@` family landed; the gateway audit e2e asserts via the production HTTP append path (per-agent MCP tool-bundle gating correctly denies a bundle-less identity).
- **Three audit HIGH findings reclassified with probe evidence** — `send_to_review` "ghost tool" retracted; legacy-import "data loss" was a stale test param; the gateway "audit-trail gap" was a test-surface mismatch. Records in `docs/audits/diagnostic-2026-06-12/`.
- **Runtime utility drift consolidated** — `resolveProjectScope` (x3, byte-identical incl. the `ProjectScope` interface) now lives only in `features/shared/query.ts`; the lenient projection-side `readOptionalString` (x5) and `readOptionalStringArray` pair live in the new `features/shared/value-readers.ts`. Six same-name sites with different contracts (strict 422 validators, payload+key readers, URL-param readers) were deliberately left alone with a do-not-merge note.

### Changed (2026-06-12 diagnostic-audit triage wave)

- **Deploy no longer owns Runtime API transport** — the host worker bridge delegates `worker_session` writes to `@datacore/worker-runtime` (`appendWorkerSessionEvent`, new optional `staleReason`) and worker-session reads to the new `listWorkerSessions` transport; the bridge keeps dispatch policy only. `bridge.test.ts` asserts endpoints via `RUNTIME_EVENTS_PATH` from `@datacore/runtime-contracts`. The deployTopology guard suite is fully green (22/22) for the first time.
- **`@datacore/manager-sdk` is consumed product code** — the lean worker CLI implementation moved from `deploy/local-edition/support` into the package (its original intended home; an inverted package->deploy import had made the package dead on arrival). Deploy keeps thin shims for the bundle inventory.
- **`@datacore/worker-runtime` owns the auto-handoff orchestrator** — moved from the bridge adapter with its tests; the bridge imports it via the package's `handoff-orchestrator` export.
- **New `@datacore/observability` package** — `litellm-cost-middleware` (2008 LOC + 166 tests; inline server startup extracted into an exported `main()` daemon entrypoint) and the pure `dashboard-graph-contract` move out of deploy. `datacore-status`, `doctor`, `dashboard-server`, and `dashboard-graph` intentionally stay in deploy: they load bundle env, compose state, and install structures (decision 019ebb26-fcb8).

### Security (2026-06-12 diagnostic-audit triage wave)

- **Local Edition compose ports bind to 127.0.0.1** — Runtime, Coordinator, Gateway, and Postgres host ports were previously bound on all interfaces; a LAN peer could reach the Runtime HTTP API. Takes effect for existing installs on the next `compose up` with this bundle's `docker-compose.yml`.
- **Installed `.env` and `generated/client-tokens.env` are chmod 600** — both files carry bearer tokens and the Postgres password and were world-readable on disk.

### Fixed

- **Coordinator task-event context schema compliance** — `services/coordinator/src/features/dispatch/service.ts::blockTaskForEscalatedFailure` no longer writes `failure_detail` and `remediation` at the top level of `task_block` event context. Both fields are not in the allowed property set of `services/runtime/contracts/event-schemas/_task-context.json` (`additionalProperties: false`), so emitting them at the root violated the published task-event-context contract and would be rejected by strict Runtime validation (HTTP 422). Diagnostic data now lives under the `metadata.coordinator_dispatch` namespace, which the schema explicitly allows via the `metadata` escape hatch (`additionalProperties: true`). Front-door consumers reading dispatch failure detail or remediation from `task_block` events must read from `context.metadata.coordinator_dispatch.{failure_detail,remediation}` instead of `context.{failure_detail,remediation}`. Audit `coordination_*` events are unchanged. Regression coverage added in `services/coordinator/tests/integration/coordinator.service.integration.test.ts` (allowlist assertion `assertTaskContextKeysAllowed` against the `_task-context.json` properties) and `services/coordinator/tests/integration/coordinator-e2e.integration.test.ts`.

### Added

- **Implementation-pipeline dashboard columns (workflow-reliability Step 6, DCP-OBS-3)** — `datacore status --json` adds `implementationPipeline`: eight kanban columns (`created` through `approved`/`rework`) for implementation tasks, derived from existing briefing/team-state fields. Local Edition observability dashboard renders the board from the same CLI JSON (byte-for-byte parity). Projection in `deploy/local-edition/support/implementation-pipeline.ts`.
- **Decision supersession (workflow-reliability Step 5, ADR 0023)** — Runtime `decision` events accept optional context fields `decision_status` and `supersedes_event_id`. Read projections (`get_facts`, `warm_start` L2, `front_door_briefing`, `task_brief.controlling_decisions`) exclude superseded decisions by default; legacy rows without either field remain `effective`. Vocabulary in `@datacore/lifecycle-vocabulary`; projection in `services/runtime/src/features/decisions/supersession.ts`.
- **Project workspace mapping preflight (workflow-reliability Step 4)** — Host-bridge dispatch no longer fails silently when `DATACORE_WORKER_PROJECT_WORKSPACES` lacks an entry for the task's Runtime project. Coordinator's dispatch path now checks the workspace map immediately before execution (after launcher-presence preflight): when the executor uses the host-worker bridge, the task has no explicit `context.workspace` / `metadata.workspace` override, and the project key is absent from the parsed env map, dispatch is blocked with `escalation_reason: project_workspace_mapping_missing` and structured remediation under `context.metadata.coordinator_dispatch` (same schema-compliant pattern as Step 1). Remediation includes `suggested_env_patch.DATACORE_WORKER_PROJECT_WORKSPACES` (merged object with a placeholder path), `candidate_workspace_paths`, and `action_required`. Shared parse/diagnose helpers live in `@datacore/workspace-tooling/project-workspaces`; operator diagnostics exposes `auditProjectWorkspaceEnv()` for local-edition bootstrap checks. `register_project_workspace` MCP deferred to a follow-up slice. Regression coverage in `services/coordinator/tests/integration/coordinator.service.integration.test.ts`, `packages/workspace-tooling/tests/project-workspaces.test.ts`, and `packages/operator-diagnostics/tests/local-environment/project-workspaces.test.ts`.
- **`project_workflow_queue` gates review-ready on impl-task evidence (workflow-reliability Step 3)** — Pre-created review tasks (those with a `review_for` reference to an implementation task) are now classified as `review_pending_impl_tasks` instead of `review_ready_tasks` until their linked impl task reaches `status: completed` **and** has produced every entry in its declared `required_evidence`. Closes the front-door confusion where the queue showed dozens of "review-ready" tasks whose implementations had no evidence yet. The new `review_pending_impl_tasks` bucket carries a structured `pending_reason` (`impl_task_incomplete` | `impl_evidence_missing` | `impl_task_missing`) and, when available, an `impl_task` snapshot (status + `required_evidence` / `evidence_present` / `evidence_missing`) so operators can see exactly what is being waited on. Gating only fires when the next-action recommendation is `record_review_verdict` AND the review task has an explicit `review_for` link — legacy reviews without a `review_for` and impl tasks recommending `send_to_review` are unaffected (the next-action service already vetted those). Multiple reviews pointing at the same impl task share a single fetch via a per-call cache. MCP output schema (`contracts/mcp/project_workflow_queue.json`) adds `review_pending_impl_tasks` to `required` and `properties`; consumers (`project_next_work`, `project_staffing_dashboard`) inherit the new bucket through the existing `visible_queue` passthrough. Regression coverage in `services/runtime/tests/platform/front-door-project-queue.test.ts` (+6 cases: missing impl, incomplete impl, completed-but-evidence-missing, fully ready, no-reviewFor backwards-compat, cache reuse).
- **Coordinator dispatch threads Runtime task brief (ADR 0022, Phase B)** — Coordinator's dispatch path now calls `warm_start({task_id, agent: <target>})` on Runtime immediately before each dispatch attempt, captures the resulting `brief_event_id`, and threads it into two consumer surfaces: (1) the `coordination_dispatched` audit event publishes it under `context.metadata.coordinator_dispatch.task_brief_event_id` (schema-compliant via the `metadata` escape hatch in `_memory-context.json`; mirrors the Step 1 fix pattern for task events); (2) the worker child process receives it as `DATACORE_TASK_BRIEF_EVENT_ID` env var, so the worker can re-fetch the brief that was active at dispatch time without re-deriving task context from event-log scans. warm_start failures are explicitly non-blocking — dispatch proceeds without a brief, a `task_brief_unavailable` warning is logged, and the audit event omits `metadata.coordinator_dispatch` (no shape regression vs. pre-Phase-B). New `warmStart()` method on `CoordinatorRuntimeClient` (and `TaskClaimer` passthrough); new `RUNTIME_WARM_START_PATH` export in `@datacore/runtime-contracts`; new `taskBriefEventId` field threaded through `TaskExecutionObserver.recordDispatched`, `CoordinationAuditEmitter.emitDispatched`, and `CliExecutor.execute`'s 3rd `options` arg. Regression coverage in `services/coordinator/tests/integration/coordinator.service.integration.test.ts` (happy path + warm_start-failure safety) and `services/coordinator/tests/integration/audit.integration.test.ts` (brief published under `metadata.coordinator_dispatch`; no `metadata.coordinator_dispatch` when brief unavailable). ADR 0022 moves from `Proposed` to `Accepted`. (DCP-BRIEF1-7..-8.)
- **Runtime-owned task brief via task-scoped `warm_start` (ADR 0022, Phase A)** — `warm_start` MCP tool and `POST /api/v1/warm-start` now accept an optional `task_id` and return a structured `task_brief` field. The brief composes authoritative Runtime state for a single task (summary, phase, status, assigned_to, dependencies, required-evidence vs evidence-present diff, workspace intent, latest blocker, recent action requests, controlling decisions, current lease, `brief_event_id` handle) so front-door agents and dispatched workers stop re-deriving the same context from event-log scans. When `task_id` is omitted, the response is bit-identical to the prior release. When `task_id` is set but the task is missing, the response carries `task_brief: null`. A new `LT` preamble section renders the brief into the prose preamble; it is the last layer dropped under budget pressure, and the structured field is always returned regardless of LT preamble inclusion. Schema lives in `services/runtime/contracts/mcp/warm_start.json` and `services/runtime/contracts/http/warm-start-{request,response}.json`; OpenAPI picks the new fields up via existing `$ref`s. Coordinator wiring (Phase B) and Required field promotion (Phase C) follow in subsequent slices per `docs/decisions/0022-runtime-owned-task-brief.md`. Regression coverage in `services/runtime/tests/platform/warm-start-task-brief.test.ts`. (DCP-BRIEF1-1..-6.)
- **Runtime 0.1.14 lifecycle reliability release** — Runtime now has an
  explicit `reconcile_review_task` lifecycle-operator tool, atomic
  `record_review_verdict` terminalization, review-verdict update guardrails,
  and structured auth/tool-bundle remediation for stuck lifecycle recovery.
- **Local Edition Copilot GPT-5.5 worker** — Local Edition now seeds `copilot@azure-gpt-5.5`, routes review-phase tasks to a matching host-bridge executor profile, and teaches the bundled `copilot-azure` launcher the `azure-gpt-5.5` alias.
- **DCP-OBS-2 dispatch preflight parity** — `start_task` / `update_task` now accept a top-level lifecycle `phase` that Runtime promotes into canonical `context.phase`; task-team-state responses include `task_type`; and Local Edition status / Runtime dispatch preflight now mirror Coordinator routing across project, phase, task type, and target agent.
- **Local Edition status redaction** — `datacore-status` now redacts bearer tokens from detected `mcp-remote` command lines before rendering JSON diagnostics.
- **DCP-OBS-3 status watch mode** — Local Edition `datacore-status` now supports `--watch`, bounded refresh intervals, optional max iterations, and NDJSON output through `--json` for lightweight operator monitoring.
- **DCP-OBS-2 lifecycle-readiness detail** — `task_block` events may now carry a structured `escalation_reason` in the task context schema. Runtime projects that reason into `lifecycle_readiness` and front-door briefings surface that field as `escalation_reason` on `task_blocked` blockers, and Local Edition `datacore status` renders it as a Coordinator escalation hint.
- **Proof boundary stabilization (front-door + dispatch-preflight + auto-workflow)** — proof entrypoints now use thin dispatch-oriented `main` modules with split command/helper boundaries (`run-command`, `run-proof`, payload/assertion/runtime adapters) and explicit export surfaces guarded by module-shape tests.
- **Proof barrel export tightening** — `proofs/local-edition/proof.ts`, `proofs/human-ai-team-flow/proof.ts`, and `proofs/planning-ledger-lifecycle/proof.ts` now publish explicit named exports instead of wildcard barrels, with tests that pin each public surface.
- **ADR 0014** — TypeScript-on-Bun and thin-Bash language policy. Locks
  the implementation language stance for new code under `services/` and
  `packages/`.
- **ADR 0015** — Host worker bridge as deploy adapter, not a service
  plane component. Resolves Q1 from
  `docs/architecture/open-structural-questions.md`.
- **ADR 0016 (Proposed)** — Coordinator dispatch filter rules. Adds an
  optional, deploy-time filter rule set loaded from JSON and evaluated
  in `RuntimeClient.listRunnableTasks`. Unset behaviour is bit-identical
  to pre-ADR-0016. Implementation shipped in DCP-FILTER-1 with 20 unit
  tests covering loader and evaluator.
- **ADR 0017 (Proposed)** — Runtime workflow templates. Adds two new
  MCP tools (`get_workflow_templates`, `instantiate_template`) backed
  by a templates JSON file at the path declared by
  `DATACORE_WORKFLOW_TEMPLATES_PATH`. Unset path returns empty list /
  404 — bit-identical to pre-ADR-0017. Implementation shipped in
  DCP-FILTER-2 with 21 unit tests.
- **ADR 0018 (Proposed)** — Front-door session boundary events.
  Documents the convention that front-door agents (Claude Desktop,
  Claude Code, etc.) emit `worker_session` events at session
  boundaries through the existing `log_event` MCP surface. Reuses the
  existing `worker_session` event schema.
- **DCP-FILTER-3-FIX** — Closed contract drift in the `log_event` MCP
  tool's `type` enum. The enum was missing `worker_session` while the
  central TypeScript `SUPPORTED_EVENT_TYPES` list already had it. Added
  the missing entry. Live-verified end-to-end by emitting a real
  `worker_session` event through `log_event` against a fresh-built
  Runtime image — event id
  `019df016-ea22-76fc-b5e2-d1a6564f8b97`.
- **DCP-USER-READINESS-3** — Phase 1 of the user-readiness fill plan.
  Coordinator now fails configuration when service project scope is missing.
  Three env-file examples gained the missing variables for recently-shipped
  features: `DATACORE_COORDINATOR_PROJECT_SCOPE`,
  `DATACORE_DISPATCH_FILTER_PATH`, `DATACORE_WORKFLOW_TEMPLATES_PATH`.
- **DCP-USER-READINESS-4** — Phase 2 Gap 3 of the user-readiness fill
  plan. New merged executor profile file
  `services/coordinator/deploy/ai-team/executors.local-edition.example.json`
  combines the 3 quickstart profiles with the 8 host-bridge codex /
  copilot profiles. Source `coordinator.env.example` updated to point
  `DATACORE_EXECUTOR_CONFIG_PATH` at the merged file. The bundled
  copy of `coordinator.env.example` in the local-edition tarball is
  deliberately NOT updated because the running 0.1.3 image does not
  contain the merged file — this lands when the team cuts the next
  bundle.
- **DCP-USER-READINESS-5** — Regression net for the merged executor
  profile. New integration test
  `services/coordinator/tests/integration/local-edition-executors.integration.test.ts`
  with 6 tests pinning: 11 unique profile ids, 8 host-bridge profiles
  with no projects filter, codex routing under any project, quickstart
  routing only when project is `quickstart`, unknown agent rejection,
  cli-mode contract.

### Documentation

- New diagnosis at
  `docs/architecture/user-readiness-diagnosis-deep.md` (454 lines)
  enumerating six concrete user-readiness gaps with file paths, line
  numbers, and observed behaviour. The earlier, surface-level
  `docs/architecture/user-readiness-diagnosis.md` remains for
  governance/hygiene questions outside the user-readiness scope.
- New proposal doc
  `docs/architecture/routines-inspired-workflow-improvements.md`
  framing three workflow-improvement ideas (which ADRs 0016, 0017,
  0018 then formalised).
- Updated playbook
  `services/runtime/docs/playbooks/team-of-specialists.md` with the
  ADR 0018 session-boundary convention.
- New skills entry: log_event task_complete schema accepts only
  `task_id` in `context` (additionalProperties:false). Documented
  through observed schema-error responses; relevant to any front-door
  agent walking the discipline.

### Notes

- Working tree at the time of this entry has 175 modified + 162
  untracked files. None of the work above has been committed; commit
  boundaries are still the team's decision per
  `docs/architecture/user-readiness-diagnosis-deep.md` Gap 5.
- Proof stabilization verification lane for this batch passed:
  - proof tests (`auto-workflow`, `dispatch-preflight`, `front-door`, `human-ai-team-flow`, `full-platform`, `local-edition`, `planning-ledger-lifecycle`, `compatibility/env`)
  - `bun run test:packages`
  - `bash scripts/check-script-boundaries.sh`
  - `bash scripts/check-package-boundaries.sh`
- Service version numbers are NOT bumped in this entry. Coordinator
  and Gateway remain at `0.0.0`. Bumping versions is a release-
  engineering decision tied to the compatibility-matrix gating
  declared in `compatibility/full-platform.json`. This file
  catalogues source landings; it does not declare releases.
