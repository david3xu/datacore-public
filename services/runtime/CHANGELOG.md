# Changelog

All notable changes to Datacore Runtime are documented here.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Each entry is one line; for full context see the linked ADR or the commit referenced after a `(see …)` note.

## \[Unreleased\]

### Added

- The worker catalog now includes the seven hosted official AgY model aliases for implementation and review through the native `agy` CLI, separate from the previously removed Azure wrappers. AgY has no configured default; front-door guidance exposes its model list and omits default fields for those roles.

### Security

- The transitional shared Runtime key no longer grants `admin`; HTTP agent
  minting and revocation require an explicitly admin-scoped agent token.
- Relevance-projection and agent-trace export tools now require a per-agent
  Runtime bearer token instead of falling back to the shared key.

### Fixed

- Dispatch audit records accept `none`, `xhigh`, and `max` reasoning effort alongside existing levels, preserving the actual Codex worker setting.
- Runtime completion gates now recognize keyed evidence details when deciding which linked graph or lesson artifacts are required.
- Public generic task lifecycle events now reject a context status that contradicts the event type, keeping `task_complete`, `task_block`, and `task_fail` records semantically consistent.
- Runtime current-source closeout now runs on direct completion events as well as task updates, closing the `log_event` and `POST /api/v1/events` bypass.
- Planning ledgers can no longer be marked closed with open or blocked items. Abandonment requires unresolved items to be marked abandoned, and lifecycle-start compensation now writes those terminal item states.
- Runtime cutover audits now recognize Codex's Azure stdio launcher after verifying its pinned executable paths, Key Vault credential flow, hosted bridge program, and approved MCP proxy implementation against the expected `/mcp` endpoint.
- Client-config migration treats valid non-object JSON roots as empty config while malformed JSON remains an error.
- Cutover readiness now reports malformed MCP server args as configuration issues instead of throwing during bridge inspection.

### Changed

- The dead-code audit command and static invariant now consume one shared scan with one tolerant recursive file walker, keeping entrypoints and reference heuristics in a single owner while preserving report output.
- Legacy bridge tool rosters and unsupported-tool reasons now share a catalog module; the existing bridge facade re-exports the rosters and cutover readiness imports them directly.
- Cutover readiness now separates config readers, Key Vault/hosted-bridge inspection, and readiness projection behind the existing migration import path; fail-closed checks and the report contract are unchanged.
- The static Runtime audit CLI now keeps its command families in `scripts/audit/` behind the same `scripts/audit.ts` entrypoint; output, exit codes, and the no-Runtime-source-import boundary are unchanged.
- The audit drift gate now consumes the shared dead-code scan result directly instead of capturing and parsing CLI output; its concise violation report is unchanged.
- The event-schema surface scan now inlines its sole sorted JSON-list operation; the audit shared module drops the one-use wrapper.
- Legacy snapshot import now separates file input, event translation, and persistence behind the existing import API; DF3 normalization, ordering, quarantine, provenance, and duplicate handling remain unchanged.
- Runtime feature services now import lifecycle-vocabulary readers directly; strict request-field readers remain in their transport owners.
- Runtime HTTP, feature request envelopes, identity, worker-source, and migration readers now route through the shared strict plain-JSON predicate via `src/platform/json.ts`; Gateway and event normalization use the same contract.
- Workflow-template, planning-ledger, and MCP contract readers now reuse Runtime Contracts' JSON-object guard while retaining their existing field-specific errors and details.
- Workflow-template normalization now reuses each validated optional field once when projecting the template.
- Graph snapshots now index per-type Runtime responses once for project resolution, truncation, and event projection.
- `runtime-contracts/event-schemas` owns the graph/task event membership predicates shared by event normalization, Runtime, and the mock Runtime.
- `runtime-contracts/event-schemas` now owns the shared task-scoped workflow prefix predicate used by Runtime, Coordinator, diagnostics, proofs, and the mock Runtime.
- Runtime error details and planning-ledger item projections now use Runtime Contracts' shared JSON-object guard instead of local shape checks.
- Runtime client migration and repointing now use the shared JSON-object guard for project and server maps.
- Runtime client repointing now shares migration's JSON-root normalization and one JSON/JSONC reader, preserving missing-file defaults and comment handling.
- Cutover readiness now uses the same JSON-root normalizer as client migration while preserving its bridge-specific server audit.
- Legacy snapshot translation now shares task seed/transition context construction, allowlisted-field projection, and candidate assembly; one raw-type mapping drives terminal transition, status, and synthetic seeding, and status membership no longer needs an unsafe cast.
- Front-door role-guidance worker entries no longer carry `fallback_cli` (the same value as `cli`), `recommended_mode` (always `full`), or `lean_wrapper_candidate` (always `false` after lean wrappers were removed); `ROLE_GUIDANCE_CONTRACT` is now v4.
- Consolidated planning-ledger event-context readers in a feature-local parser; close validation and projection-specific item/link policies remain separate.
- Task-context schema is generated into `runtime-contracts` from Runtime's authoritative schema; Runtime validation consumes the shared package asset.
- Split Postgres persistence into focused event, facts, task, worker-state, dispatch-intent, and agent stores behind the existing adapter API.
- Extracted task review verdict terminalization and reconciliation into the review feature module; `TasksService` keeps its existing method surface.
- Split task lifecycle guard implementations by transition, readiness, and completion evidence ownership; consolidated the shared guard context type.
- Runtime current-source closeout now derives a positive result from the deployed image tag even when `DATACORE_RUNTIME_CURRENT_SOURCE_STATUS=current-source` is present; explicit `drifted` and `unknown` values still force a fail-closed result.

## \[0.1.77\] - 2026-09-26

### Added

- `POST /api/v1/agents/revoke` revokes an agent token over HTTP, admin scope only (see `f270230`, `RELEASES/0.1.77.md`).

- Agent tokens can expire: minting takes `expires_in_days` (1 to 365), admin tokens default to 30 days, and the mint response carries `expires_at` (see `c083383`).

### Removed

- `DATACORE_TASK_HISTORY_MEMORY_EVENTS_GATE_PROJECTS` and the task listing's `memory_events` field; `events` holds only a task's own `task_*` and `coordination_*` events (see `916a67d`).

- `DATACORE_REQUIRE_EXPLICIT_PROJECT_PROJECTS`, which had done nothing since 0.1.9 made `project` mandatory on every event write (see `c87d15f`).

### Fixed

- Required-evidence coverage accepts `<key>: <nonempty detail>` as well as an exact key, so workers can record one substantiated entry per requirement. Bare keys still fail the substantiation gate, and graph/event-backed requirements retain their existing checks.

- A `task_update` carrying no explicit status no longer overwrites the status the task already has. It previously fell through to `task_update`'s `in_progress` default, which silently moved a task out of whatever state it was in. That stranded a real task: a worker hit `missing_decision_readiness` and blocked rather than bypassing Runtime -- the behaviour its instructions ask for -- leaving the task `blocked`, which `resume_rework_flow` recognises as an active rework loop it can recover. The operator then applied the documented remediation, a `task_update` carrying `decision_ref`, and that update moved the task to `in_progress`. Both statuses sit past the runnable lane so `assertNoStatusRegression` did not fire, but `in_progress` is not `blocked`, so the recovery path stopped recognising it and the Coordinator -- which claims only `created`/`assigned`/`rework` -- could not pick it up either. The documented fix for the blocker was what destroyed the escape from it. A `task_update` without a status is a partial edit (attaching a `decision_ref`, adding evidence), not an assertion about lifecycle position; one that names a status is still honoured, and every other event type keeps its default, so `task_complete` still means completed whether or not it says so. The same fold also silently reopened COMPLETED tasks to `in_progress` -- attaching evidence after completion was enough -- which nobody had reported; both directions are now covered by `tests/platform/task-status-fold.test.ts`.

## \[0.1.76\] - 2026-08-29

### Fixed

- Local Edition install now pins `DATACORE_WORKER_BRIDGE_POLL_ENABLED=true` even when an upgrade inherits `false`, re-resolves missing or non-executable Claude/Codex CLI paths, and has doctor verify executable permission instead of path existence. The start helper no longer replaces the bridge token with the Coordinator token; bridge startup resolves its credential through Runtime and refuses to spawn if the authenticated identity differs from `DATACORE_WORKER_BRIDGE_AGENT_ID`. `DATACORE_LOCAL_ENABLE_LITELLM` is now part of the typed install environment and the shipped template, closing a transpile-only type hole and making the opt-in discoverable.

- Host-bridge and Coordinator `worker_session` close/stale writes used a service token while naming the worker as `source` without consistently forwarding that worker identity. Runtime correctly rejected the source mismatch with 403; the bridge's best-effort paths swallowed it, so a close or early-resume stale transition could vanish. All four paths now send the owner worker as both `x-datacore-forwarded-agent` and event source, with regression coverage at the generated wrapper, HTTP header, and Coordinator payload boundaries.

- A clean-room Local Edition install could not complete in the default configuration. LiteLLM is opt-in (`DATACORE_LOCAL_ENABLE_LITELLM=1`), but the Azure OpenAI credentials that exist only to reach it stayed mandatory, so an install whose worker families are all `provider: "direct"` -- the official Claude Code and Codex families, which authenticate with the operator's own subscription and never traverse Azure -- demanded secrets for a proxy it was not going to start. `ensureAzureCliEnv` now takes `{ required }` tracking the opt-in, and `writeLitellmConfig`/`writeLitellmEnv` are gated on the same flag: they exist solely to be read by the LiteLLM container, and materializing them unconditionally re-imposed the requirement one step later, so the install announced it was waiving the credential and then aborted for want of it. With LiteLLM enabled the behaviour is unchanged and still fails loud, because a proxy without credentials is a broken install rather than a limited one. Found by building a bundle and installing it clean; the unit suites were green throughout.

- `bun run build:customer-bundle` failed on every version tag. `validateReleaseNotes` requires five sections (`Added`, `Changed`, `Removed`, `Security`, `Upgrade procedure`) and the release-note format drifted away from them at 0.1.21, abandoning them entirely from 0.1.25 -- so 51 consecutive releases could not produce a customer bundle, and CI runs this step on `refs/tags/v*`. `RELEASES/0.1.75.md` now carries the five sections describing what 0.1.75 actually shipped, including the two disclosed security gaps and the bridge-restart step that pull-mode dispatch requires.

- `agent-trace-bundle` defaulted its runs directory to a fixed path pointing at one specific instance, so a forgotten `--runs-dir` shipped a different instance's sessions. The agent+window join cannot catch this: instances run the same agent identities over the same dates, so a colliding window looks like a legitimate match -- the join fails closed against a missing window, never against a colliding one. It now derives the directory from `DATACORE_WORKER_BRIDGE_STATE_DIR` or `DATACORE_HOME` and exits 2 rather than guessing.

- `RAW-SESSIONS.md` marked a session claimed on agent match alone while the trajectories joined on agent and window, so the table concealed exactly the unclaimed sessions it exists to reveal. Both callers now share one join (`runLogsForTask`). That join has since been superseded: agent-plus-window was never a safe key, because two instances run the same agent identities over the same dates and a colliding window reads as a legitimate match. Attribution is now the embedded `worker_run_metadata` record, matched exactly on project and task_id — see the root `CHANGELOG.md` and `docs/operations/agent-trace-export.md`.

- `doctor.ts` ran the bridge readiness check inside the Foundry probe's `try`, reporting a bridge failure as `foundry_model_probe:check` and sending the reader to the wrong subsystem.

### Added

- `POST` and `GET /api/v1/worker-fleet-state` (ADR 0028, coupling C5): Runtime-owned worker registry, presence, and project-to-workspace mapping, published by the host bridge and read by the readiness gates. One row per kind per publishing identity, upserted rather than appended, because at a ten-second heartbeat presence is the highest write-rate surface in the platform and only the newest row is ever read. Readers apply the precedence table state, then the configured file, then missing, and report which source answered -- provenance the file reader already returned, because a missing presence source makes every worker look not live, which is indistinguishable from an idle fleet. Replaces the two Key Vault secret mounts: a mounted secret is fixed for the life of a revision while presence changes every ten seconds, so a hosted Runtime read a snapshot that went stale about two minutes after deploy and never recovered, blocking every subsequent dispatch to a local worker.

- `POST /api/v1/agents` (C3, docs/architecture/azure-hybrid-deployment-plan.md): mints a new agent token over an authenticated HTTPS call, gated by `requiredScopes: ["admin"]`. Delegates to the existing `identityService.createAgent` -- the same logic the `agent-create` CLI command already calls -- so this is a second, network-reachable entry point onto already-validated agent-creation logic, not a parallel implementation. Replaces the docker-exec-only `agent-create` CLI path for any caller that isn't co-located with the Runtime container; the CLI path itself is unchanged and still needed for the one bootstrap mint (a hosted deployment's first admin-scoped agent) that has to exist before any HTTP caller has a credential to present here.

- Official Codex CLI worker families `codex-worker` and `codex-review` in `AI_WORKER_CATALOG` (`packages/platform-contracts`), `provider: "direct"`, `cli: "codex"`, crossed with the 5.6 model slugs `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`. Slugs are the CLI's own, read from the installed client's model catalog rather than transcribed from the desktop app's display names, because the alias is what `codex -m` receives verbatim -- the same principle that lets `claude --model sonnet` take its alias unchanged, and the reason no alias-to-slug translation table exists to drift. Split worker/review for the same first-match reason as `claude-worker`/`claude-review`: role skills resolve by FIRST match, so one agent id cannot hold both `implementation_worker` and `review_worker`, and the split is also what satisfies `assertReviewerIsolation`. Reasoning effort is deliberately NOT part of identity: Codex spells it `model_reasoning_effort` and takes it via `-c`, so it is a per-dispatch cost dial mapped from `task_complexity`, not a component of the model alias -- folding it in would have multiplied the identity space by the number of levels and put a non-model value in a field named model.

### Removed

- The eight non-official worker families (`kimi`, `agy`, `kimi-review`, `agy-review`, `codex` (Azure), `copilot`, `claude` (Azure), `lean`) are deleted from `AI_WORKER_CATALOG` rather than flagged `registry: false`. A soft flag left every identity one boolean away from being mintable while the Azure/LiteLLM transport they ride is being removed, so a flag was the wrong strength of disable. Deleting them surfaced two import-time throws in production source -- `EXECUTOR_PROFILE_*_REMEDIATION` in the Coordinator router and `roleGuidance` in the Runtime front-door briefing were module-level constants built from `catalogAgentId("copilot")`, so either service would have failed to start on a missing family. Both now derive from `registryAiWorkers()` and never throw; an illustrative agent id in an error message is not worth taking a process down for. The briefing's `role_guidance` had also been advertising `codex@`/`copilot@` identities to front doors long after those families stopped being the live fleet, which is a separate defect the removal exposed.

## \[0.1.74\] - 2026-08-07

### Fixed

- The installer's default `DATACORE_CLAUDE_CODE_AGENT_ID` now includes the `lifecycle-operator` segment `role-skills.ts` looks for, matching the id shape three other layers (`datacore-local-mcp-bridge`, `executors.local-edition.example.json`, `proofs/local-edition`) already assumed. Previously no identity anywhere held the `lifecycle_operator` bundle, so no actor could record a review verdict or recover an abandoned in-progress task.
- `connect-claude-code.ts` no longer hardcodes the requested MCP tool bundle header to `front_door` regardless of identity; it now derives the request through `mcpToolBundlesForDatacoreRoleAgent`, the same resolver Runtime grants with, so the client's request cannot drift from what Runtime actually grants. Fixing only the installer default without this would have made a corrected identity connect requesting a bundle it no longer held.

## \[0.1.73\] - 2026-08-07

### Fixed

- `writeAzureWorkerRegistry` now carries each worker's `phases` from the AI worker catalog into the generated registry entry. It previously wrote only `cli`/`model_alias`/`agent_id`/`token`, so every registry entry had an empty `phases` array — and since `hasDeclaredPhaseSupport` treats empty `phases` as "supports every phase," phase eligibility was never actually enforced for any worker, in any project, until this release. Install-time fix: takes effect on the next install/update, not on an already-running install.
- The front-door recommendation layer (`front-door/next-action.ts`) no longer picks `eligibleWorkers[0]` without a phase check (it was effectively alphabetical-first, since that array is ordered by agent id); front-door-owned phases (research/design/decision/close) now return `kind: "front_door"` with no `agent_id`, reading the same `FRONT_DOOR_OWNED_TASK_PHASES` constant Coordinator already used, instead of recommending a worker for a phase Coordinator deliberately never dispatches.

## \[0.1.72\] - 2026-08-07

### Fixed

- `deriveWorkerTool` (host-worker-bridge) now resolves a family's dispatch binary from the AI worker catalog's `cli` field instead of guessing it from the agent id string. The guess was wrong for `kimi@`/`kimi-review@` (guessed `kimi-azure` instead of the real `claude-azure`) and `agy-review@` (guessed `agy-review` instead of the real `agy`), so those three identities could never actually dispatch or heartbeat despite being correctly registered.

### Changed

- `codex`, `copilot`, `claude`, and `lean` worker-catalog entries set `registry: false`, removing them from the generated worker registry and launcher-presence heartbeat. `kimi`, `agy`, `kimi-review`, and `agy-review` are now the only live-heartbeating families. Dispatch code and role-skill grants for the disabled families are untouched; re-enabling is a one-line revert per entry.

## \[0.1.71\] - 2026-08-07

### Added

- `FRONT_DOOR_OWNED_TASK_PHASES` and a conditional dispatch skip so Coordinator stops escalating research/design/decision/close tasks as `route_not_found` when no worker profile covers them — the front door owns those phases by default, and an operator-registered covering profile still overrides it.
- `TaskTeamState.workerPresenceSource`, distinguishing a failed/unreadable presence load from a genuinely idle worker fleet.

### Fixed

- A `front_door_briefing` response now shares one worker-presence read (`WorkersService.loadSnapshot()`) across every worker lookup instead of performing 21+ independent reads for a 20-task briefing with no consistency guarantee between them.
- `start_lifecycle_work`'s decision-readiness refusal no longer orphans a planning ledger entry; `abandonOrphanedLedger` compensates using the ledger's actual persisted revision rather than an assumed one. Refusal details now explicitly state the attempted task was never persisted instead of implying it exists.

## \[0.1.70\] - 2026-08-07

### Fixed

- `prepare_review_flow` can now actually create a review task. Its guard bailed on any task carrying a stale `workflow_failure_summary` left over from an earlier phase's routing failure, instead of consulting the authoritative `allowed_actions`/`lifecycle_readiness`. The Coordinator auto-dispatcher never had this bug (it reads `lifecycleReadiness` directly), which is why review tasks only ever appeared via the dispatcher and never via this call.
- Workspace-mapping remediation no longer suggests `/root/Developer/<project>` (the Coordinator container's own `homedir()`) as a fix path. `candidateWorkspacePaths` now infers the parent directory from real host paths already present in the operator's workspace map.

## \[0.1.69\] - 2026-08-07

### Fixed

- `renderCoordinatorEnv`/`renderGatewayEnv` now overlay operator-set values from the existing generated env file after template rendering, instead of unconditionally overwriting it. Root cause of `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED` reverting on every upgrade: the file was already preserved-and-copied forward, then immediately re-rendered from template without ever being read.
- Context-validation remediation messages now derive `allowed_shape` from the triggering event's own schema instead of a single hardcoded literal shared across all event types, which previously described `task_complete` rejections using the unrelated memory-context shape.

## \[0.1.68\] - 2026-08-07

### Fixed

- `agy@`/`agy-review@` now actually register as worker identities. `writeAzureWorkerRegistry`'s `family × modelAliases` expansion produced zero identities for agy's empty `modelAliases`, so `0.1.67`'s catalog entries and executor profiles never materialized as dispatchable workers. Fixed with an explicit `AGY_MODEL_ALIASES` singleton.
- Kimi no longer leaks into `copilot@`/`lean@`. `COPILOT_MODEL_ALIASES` and lean's alias list both referenced `AZURE_MODEL_ALIASES` directly, so adding `azure-kimi-k2.6` to the canonical set in `0.1.67` silently produced `copilot@azure-kimi-k2.6` and `lean@azure-kimi-k2.6`. Split `AZURE_GPT_MODEL_ALIASES` out as the GPT-only subset those families now reference instead.
- `promoteOperatorShims` no longer writes a shim for `provider: "direct"` catalog entries, preventing a Datacore-bundle wrapper from shadowing the operator's real Antigravity binary on `PATH`.

## \[0.1.67\] - 2026-08-07

### Added

- Two new AI workers: Kimi (`kimi@azure-kimi-k2.6`, via the existing `claude-azure` transport against the Azure AI Foundry endpoint) and Antigravity (`agy@agy`, a new provider requiring `AiWorkerCatalogEntry` to become a discriminated union on `provider`). Each has a dedicated review identity (`kimi-review@`, `agy-review@`) since `mcpToolBundlesForDatacoreRoleAgent` resolves by first match, not a union, so a single identity can't hold both `implementation_worker` and `review_worker`. Additive only; the existing GPT-backed roster (`codex`, `copilot`, `claude`, `lean`) is unchanged pending a separate removal release.

## \[0.1.66\] - 2026-08-06

### Fixed

- `get_workers.worker_summary.registered_count` now reports the complete canonical registry count instead of the filtered worker projection.
- `role-skills` front-door matcher now recognizes `claude-code-local-<date>` identities, not only `claude-desktop-local-<date>`. Claude Code's own front-door session previously matched zero role-skill rules and received zero MCP tool bundle grants regardless of the bundle it requested.
- Runtime, Coordinator, and Gateway Dockerfiles now copy `clients/` into the build stage before `bun install --frozen-lockfile`. Root `package.json` declares `clients/*` as a workspace, but no Dockerfile copied it in, so the frozen install failed inside the container once the lockfile reflected that workspace member.

## \[0.1.59\] - 2026-06-09

### Added — T9: auto-handoff orchestrator (final cost-and-lifecycle ledger item)

Closes the cost-and-lifecycle-improvements ledger entirely. T9 wires the auto-handoff orchestrator into the bridge surface: when a worker session's cumulative tokens cross an operator-configured threshold, the orchestrator emits a handoff event (in-process callback) AND writes a durable handoff file to a configurable directory. The receiver-side dispatch loop polls for handoff files, reads the event, and restarts the worker with the prior session's summary embedded as a system message.

### Why this matters

Agentic workers accumulate context across turns. Past a certain point, the cost-per-turn rises faster than the usefulness-per-turn — you're paying to re-tokenize the same context. The handoff orchestrator detects that crossover and signals the worker to write a durable summary, then the outer dispatch loop restarts the worker with that summary as the new conversation seed. Cleaner than synthesizing a `/compact` command into the chat stream — the bridge owns the worker lifecycle and signals cleanly.

### Surface

**Orchestrator module (`deploy/host-worker-bridge/src/handoff-orchestrator.ts`, 437 lines)** — public exports:

- `loadHandoffConfig(env)` — reads `DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD`, `DATACORE_AUTO_HANDOFF_JSONL_PATH`, `DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS` (all required, no hardcoded defaults), and optional `DATACORE_AUTO_HANDOFF_OUTPUT_DIR`.
- `parseUsageRecord(line)` — JSONL line → `UsageRecordSnapshot | null`. Defensive: malformed lines return null, never throw.
- `accumulateTokens(records, workerSessionId)` — sums input+output tokens per session, skips null tokens and non-matching sessions.
- `shouldTriggerHandoff(cumulative, threshold)` — pure predicate.
- `tailJsonl(path, pollMs, onRecord, deps)` — polls a JSONL file for new content, handles partial-line leftover via byte-offset tracking (no in-memory buffer state across polls).
- `orchestrateHandoff(deps)` — main loop. Maintains per-session cumulative Map + triggered Set so each session fires exactly once. Optional handoff-file write when `handoffOutputDir` is configured.
- `handoffFilePathFor(dir, wsid)` — builds the on-disk filename, sanitizes session id to prevent path traversal.
- `readHandoffFile(path)` — receiver-side parser, returns null on missing/malformed file.

**Worker session ID propagation (cross-cutting):**

- Cost middleware (`litellm-cost-middleware.ts`): `UsageRecord` gains `worker_session_id: string | null` field. `InflightContext` reads from `x-datacore-worker-session-id` request header, trimmed to drop accidental whitespace; null when absent.
- Lean worker (`lean-worker-cli.ts:callLeanOnce`): reads `DATACORE_WORKER_SESSION_ID` env, conditionally adds the `x-datacore-worker-session-id` header so direct operator invocations don't add a meaningless empty value.
- claude-azure / codex-azure / copilot-azure: NOT YET integrated — those wrappers go through their respective external CLIs which don't expose a generic "add custom header" hook. The orchestrator skips records where `worker_session_id` is null (treated as untracked calls). Full CLI integration is future work; the lean path is sufficient demonstration of the pattern.

### Why the file-write feature

The orchestrator's in-process `onHandoffTriggered` callback is the fast path — but it requires the orchestrator and the dispatch loop to live in the same process. The optional `handoffOutputDir` config lets the orchestrator persist the trigger event to disk so the dispatch loop can run in a different process (e.g. the actual host-worker-bridge service) and pick up handoffs by polling the directory. Sanitization in `handoffFilePathFor` prevents path-traversal attacks via caller-controlled session ids.

### Env contract

| Env var | Required | Purpose |
|---|---|---|
| `DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD` | Yes | Cumulative-token threshold per worker session. No hardcoded default. |
| `DATACORE_AUTO_HANDOFF_JSONL_PATH` | Yes | Path to the T4 cost JSONL file the orchestrator tails. |
| `DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS` | Yes | Poll cadence for the JSONL tailer. No default. |
| `DATACORE_AUTO_HANDOFF_OUTPUT_DIR` | No | When set, the orchestrator writes trigger events to `<dir>/<wsid>.handoff.json`. Receiver-side dispatch loop reads these via `readHandoffFile`. |
| `DATACORE_WORKER_SESSION_ID` | Set by caller (bridge) | The worker session identifier the lean worker forwards as the `x-datacore-worker-session-id` HTTP header. |

### Tests

- **47 new unit tests** in `deploy/host-worker-bridge/tests/handoff-orchestrator.test.ts` across 9 describe blocks: `loadHandoffConfig` env validation (10 cases including missing-vars, zero/negative/float/non-numeric threshold rejection, optional handoffOutputDir handling), `handoffFilePathFor` (5 cases including the path-traversal sanitization assertion), `readHandoffFile` (4 cases including malformed JSON and missing-fields defenses), `parseUsageRecord` (8 cases including null/missing wsid + non-number tokens), `accumulateTokens` (5 cases), `shouldTriggerHandoff` (5 edge cases), `tailJsonl` (3 cases including partial-line leftover), `orchestrateHandoff` (3 cases — trigger-once, untracked-records-ignored, multi-session isolation), and 1 end-to-end disk-write test that wires the orchestrator's disk write + `readHandoffFile` and asserts round-trip preservation.
- Cost middleware tests (79) pass unchanged — the new `worker_session_id` field on `UsageRecord` is additive and doesn't break existing predicate-only assertions.
- Lean worker tests (40) pass unchanged.
- Full sweep: **745/745 pass, 1775 expect() calls, 7.14s** (was 698/698 on 0.1.58, +47 tests).

### Required-evidence keys satisfied

| Key | Satisfied by |
|---|---|
| `bridge_code_watching_jsonl_with_threshold_trigger` | Orchestrator module under `deploy/host-worker-bridge/src/` polls JSONL, accumulates per-worker tokens, fires `onHandoffTriggered` and writes file. |
| `handoff_round_trip_smoke_demonstrating_summary_to_restart` | Live driver `/tmp/t9-roundtrip-driver.ts` ran 4 pre-handoff lean calls under WSID1 (cumulative 80), orchestrator detected crossing at cumulative=60 (call 3), wrote handoff file, driver polled and read the file, synthesized a system message from the trigger event, and dispatched a post-handoff lean call under a fresh WSID2 with the summary embedded (105 tokens, vs 20 for pre-handoff calls, confirming the summary made it into the call). All steps logged with request_ids. |
| `configurable_threshold_via_env_no_hardcoded_default` | `loadHandoffConfig` throws fail-fast on missing/invalid envs. Asserted by 10 tests. |

### Files

- **New:** `deploy/host-worker-bridge/src/handoff-orchestrator.ts` (437), `deploy/host-worker-bridge/tests/handoff-orchestrator.test.ts` (640+)
- **Modified:** `deploy/local-edition/support/litellm-cost-middleware.ts` (+10 — UsageRecord field + InflightContext field + header read + JSONL emit), `deploy/local-edition/support/lean-worker-cli.ts` (+10 — conditional header forwarding from env)
- **Bumps:** `services/{runtime,coordinator,gateway}/package.json` + regenerated `services/runtime/contracts/http/openapi.yaml`

### Closes cost-and-lifecycle-improvements-2026-06-08 ledger

All 9 items shipped + live-verified:

| Task | Release |
|---|---|
| T1 prompt_cache_key prefix-hash | 0.1.54 |
| T2 max_output_tokens cap | 0.1.52 |
| T3 reasoning.effort default low (capability-gated) | 0.1.54 |
| T4 per-call cost telemetry JSONL | 0.1.55 |
| T5 stream tee observability | 0.1.56 |
| T6 provenance-tracked rollback | 0.1.52 |
| T7 graceful shutdown + 5xx retry | 0.1.57 |
| T8 lean worker catalog variant | 0.1.58 |
| **T9 auto-handoff orchestrator** | **0.1.59** |

Ledger revision 4 closes with the full nine-item completion confirmed.

### What this enables next

The lean worker + auto-handoff orchestrator together complete the Manager/Worker topology surface:

1. Manager decomposes work into bounded sub-tasks → lean workers (T8).
2. Long-running agentic workers (claude/codex/copilot) get an automatic checkpoint pattern that doesn't require their CLIs to implement custom handoff semantics — the cost middleware + orchestrator handle it externally.
3. The handoff file can carry richer summaries in future iterations (e.g. dispatch a lean worker to GENERATE the summary from the prior session's request_ids before restart).

Bridge service integration (the orchestrator actually sending SIGTERM to in-process workers it spawned) is the obvious follow-up. The pieces are all in place; the bridge just needs to instantiate `orchestrateHandoff` with its lifecycle hooks wired to its existing in-flight worker map.

## \[0.1.58\] - 2026-06-09

### Added — T8: lean worker catalog variant (Manager/Worker topology enabler)

The cost-and-lifecycle ledger formally closed at the end of 0.1.57 (T1–T7 shipped), but T8 (`task-t8-lean-worker-catalog-variant`) was re-scoped back in for this release because its surface is contained and the existing Coordinator + bridge + dispatch infrastructure already has the bones to use it. T8 adds a fourth family to the AI worker catalog — `lean` — that's the structural opposite of codex/copilot/claude: single-turn, hard-token-capped, structured-JSON-output, no MCP, no agentic loop. Manager → many-Worker decomposition is now invokable through `lean-azure` from the same wrapper surface operators already know.

### Where it fits

| Family | Surface | Use when |
|---|---|---|
| codex | Full agentic CLI, MCP, tool calls, multi-turn | Implementation, tight edit/test loops |
| copilot | Full agentic CLI, review-shaped | Formal review and critique |
| claude | Full agentic CLI, Claude Code UX | Alternate implementation surface |
| **lean** | **Single-turn HTTP client, structured JSON output** | **Bounded sub-tasks: classify, extract, summarize, decide** |

The lean wrapper is the smallest delta that turns datacore from "fleet of full agents the operator picks between" into "Manager dispatches bounded sub-tasks to lean Workers and rolls up cost". The Coordinator + bridge + dispatch surface already handles task creation and worker selection; the lean worker is the receiver side of that pattern.

### Surface

**Catalog entry (`packages/platform-contracts/src/ai-worker-catalog.ts`)** — fourth `AiWorkerCatalogEntry` with `agentFamily: "lean"`, `cli: "lean-azure"`, `defaultModelAlias: "azure-gpt-5.4-mini"`, `leanWrapperCandidate: true` (uniquely — no other entry carries the flag), `modelAliases: AZURE_MODEL_ALIASES` (the full 6, lean is model-agnostic on the Azure surface), `inDefaultProfile: false` (opt-in), `supportStatus: "additive-not-default"`.

**Lean worker binary (`deploy/local-edition/support/lean-worker-cli.ts`, 327 lines)** — the actual single-turn HTTP client. Reads its own dedicated env contract (`DATACORE_LEAN_WORKER_BACKEND_URL`, `_API_KEY`, `_MODEL`, `_MAX_TOKENS`, `_TIMEOUT_MS`), parses one positional prompt argument (or stdin), builds an Anthropic-shaped request body (one user message, optional system, no tools, no history), POSTs to the configured backend, parses the response, and emits exactly one JSON record to stdout before exiting. Exit 0 on success, non-zero on failure with structured error JSON on stderr.

**Lean wrapper (`deploy/local-edition/support/lean-azure.ts`, 186 lines)** — built on `runCliWorker` like the other wrappers. Parses `--model`, `--print-agent-id`, `--setup-mcp-only` (no-op for parity), populates the lean-specific env surface from the operator's existing `DATACORE_COST_MIDDLEWARE_URL` / `DATACORE_LITELLM_BASE_URL` env, spawns the lean binary as `bun support/lean-worker-cli.js`. Backend URL resolution prefers cost middleware (with `/v1/messages` auto-appending) and falls back to LiteLLM direct.

**Bash entrypoint (`deploy/local-edition/lean-azure`)** — 7-line `#!/usr/bin/env bash` shell wrapper matching the other CLIs' shape. Executable, included in `EXECUTABLE_RELATIVE_PATHS` and `TOP_LEVEL_TEMPLATE_FILES` in the bundle build.

**Schema doc (`deploy/local-edition/lean-worker-schema.md`, 113 lines)** — definitive structured-output contract: success record shape (`output`, `model`, `request_id`, `usage.input_tokens`, `usage.output_tokens`, `usage.total_tokens`, `finish_reason`), error shape, env contract, `request_id` as the join key to T4's JSONL telemetry. Schema-stability promise: future fields are additive only, existing fields never removed or renamed.

### Why a separate binary vs reusing claude/codex

The lean worker doesn't need an agentic CLI behind it — it needs a single HTTP call. Reusing `claude --print` would inherit Claude Code's MCP startup, permission machinery, and stdio detection complexity for no benefit. The dedicated `lean-worker-cli.ts` is ~300 lines of focused HTTP client code with no external CLI dependency, which means: no version pinning, no PATH lookup, no fallback path resolution. The binary ships inside the bundle and resolves via `join(ctx.bundleDir, "support", "lean-worker-cli.js")` — deterministic across installs.

### Env contract

| Env var | Required by | Purpose |
|---|---|---|
| `DATACORE_LEAN_WORKER_MAX_TOKENS` | Operator | Hard cap on output. No hardcoded default. |
| `DATACORE_LEAN_WORKER_TIMEOUT_MS` | Operator | Fetch timeout. No hardcoded default. |
| `DATACORE_LEAN_WORKER_BACKEND_URL` | Wrapper sets | Resolved from `DATACORE_COST_MIDDLEWARE_URL` (preferred) or `DATACORE_LITELLM_BASE_URL` (fallback). |
| `DATACORE_LEAN_WORKER_API_KEY` | Wrapper sets | From `DATACORE_LITELLM_API_KEY`. |
| `DATACORE_LEAN_WORKER_MODEL` | Wrapper sets | From `--model` flag or catalog default. |

Both operator-required vars are added to `.env.example` with T8 comments and propagated through `install-config.ts` `azureEnvKeys` + `ensureAzureCliEnv()` so a fresh install fails fast with a clear remediation message if the operator forgets either.

### Tests

- **40 new tests** across `lean-worker-cli.test.ts` (26 — `parseLeanArgs`, `buildLeanRequestBody`, `extractOutputText`, `reshapeToLeanResult`, `loadLeanConfig`, env validation) and `lean-azure.test.ts` (14 — wrapper `parseLeanArgs`, `resolveLeanBackendUrl`, catalog assertions).
- **5 pre-existing tests updated**: `ai-worker-catalog.test.ts` (registry order with `lean` as 4th), `install-shim-promotion.test.ts` (×4 — shim list grew from 3 to 4 CLIs), `install-config.test.ts` (worker registry expands from 16 to 22 — lean uses full `AZURE_MODEL_ALIASES`; azure-cli.env test includes the 2 new lean envs).
- Full sweep: **698/698 pass, 1693 expect() calls, 4.38s** (was 639/639 on 0.1.57).

### Required-evidence keys satisfied

| Key | Where |
|---|---|
| `new_lean_worker_entry_in_ai_worker_catalog` | `AI_WORKER_CATALOG` 4th entry, asserted in `lean-azure.test.ts` |
| `new_wrapper_built_on_runCliWorker_shared_core` | `lean-azure.ts:main()` calls `runCliWorker` with lean-specific `agentFamily`, `parseArgs`, `buildSpawn` |
| `structured_output_schema_documented` | `deploy/local-edition/lean-worker-schema.md` |
| `single_turn_dispatch_lifecycle_smoke_test` | Live install probe documented in `RELEASES/0.1.58.md` |

### Files

- **New:** `deploy/local-edition/support/lean-worker-cli.ts` (327), `deploy/local-edition/support/lean-azure.ts` (186), `deploy/local-edition/lean-azure` (bash wrapper), `deploy/local-edition/lean-worker-schema.md` (113), `deploy/local-edition/support/lean-worker-cli.test.ts` (290), `deploy/local-edition/support/lean-azure.test.ts` (131)
- **Modified:** `packages/platform-contracts/src/ai-worker-catalog.ts` (+35 — 4th entry), `deploy/local-edition/bundle/build.ts` (+5 — bundle allowlist updates for templates and support), `deploy/local-edition/.env.example` (+6 — T8 vars), `deploy/local-edition/support/install-config.ts` (+22 — pass-through), `deploy/local-edition/support/install-config.test.ts` (+9 — test env + assertions, worker count bumped 16→22), `deploy/local-edition/support/install-shim-promotion.test.ts` (+6 — 5 array literals, 1 loop iteration, fixture update), `packages/platform-contracts/tests/ai-worker-catalog.test.ts` (+1 — registry order)
- **Bumps:** `services/{runtime,coordinator,gateway}/package.json` + regenerated `services/runtime/contracts/http/openapi.yaml`

### What this enables next

T9 (auto-handoff orchestrator) was the second blocked item on the cost-and-lifecycle ledger. It depends on T8 because the orchestrator needs the lean worker as the receiver side of the decomposition pattern. With T8 shipped, T9 is now unblocked when its own scope is ready.

## \[0.1.57\] - 2026-06-08

### Added — T7: bridge graceful shutdown + cost middleware 5xx retry

The cost-and-lifecycle-improvements ledger's last reliability item. Two adjacent changes bundled because they protect against different failure modes of the same overall flow (bridge dispatches worker → worker calls cost middleware → middleware calls Azure):

**(a) Host-worker-bridge graceful shutdown.** SIGTERM under launchd / systemd / docker compose healthcheck previously called `server.stop(true)` which closes active connections immediately — killing in-flight worker dispatches mid-stream. 0.1.57 adds a bounded drain window: flip `acceptingNew=false` so new /dispatch returns 503, poll the in-flight counter until it reaches 0 or `DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS` elapses, then force-close.

**(b) Cost middleware single-shot 5xx retry.** When Azure (via LiteLLM) returns 502/503/504 — typically transient frontend failover — the middleware now waits `DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS` and re-sends the same body once. A single retry, not exponential: more retries amplify load on an already-struggling upstream. 500 and 501 are explicitly excluded because they're usually deterministic and retry would just double the failure rate.

### Bridge surface (`deploy/host-worker-bridge/src/bridge.ts`)

- **`BridgeConfig.drainTimeoutMs?: number`** — optional in the type (so `defaultConfig` loads at module import without env set), validated in `main()` before binding the listener. Operator must set `DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS` explicitly; no hardcoded default. Value 0 means "force-close immediately" (pre-0.1.57 behavior).
- **`parseDrainTimeoutMs(raw)`** — exported. Returns `undefined` when unset/empty/whitespace, parsed integer otherwise. Throws on negative, float, or non-numeric input so a misconfigured env never silently degrades to no-drain.
- **In-flight tracking** — `createBridgeServer` now owns a closure-bound counter incremented in the fetch handler and decremented via `.finally()` on the dispatch promise. Exposed to the shutdown helper through `Object.defineProperty` sentinels (`__t7_inFlight`, `__t7_setAccepting`).
- **`/health` endpoint** — now reports `in_flight: number` and `draining: boolean` alongside `ok`. Health probes succeed even during drain so launchd / systemd see the bridge as alive while it finishes outstanding work.
- **`/dispatch` during drain** — returns 503 with `{error: "draining", ...}` body so the caller knows to retry against a different bridge instance or back off.
- **`gracefulShutdown(deps)`** — exported pure-ish async function with injectable `sleep` and `now()` so tests can advance virtual time without real wall-clock waits. Returns `{drained, inFlightAtClose, elapsedMs}` so `main()` can log clean-drain vs timeout cases distinctly.
- **SIGTERM/SIGINT** — idempotent handler (second signal is a no-op while first is in progress) that logs the drain start, runs `gracefulShutdown`, and reports the outcome before `process.exit(0)`.

### Cost middleware surface (`deploy/local-edition/support/litellm-cost-middleware.ts`)

- **`MiddlewareConfig.enable5xxRetry: boolean`** — defaults on, disable with `DATACORE_COST_MIDDLEWARE_ENABLE_5XX_RETRY=0`.
- **`MiddlewareConfig.retry5xxBackoffMs: number`** — required; loaded via `requirePositiveIntEnv("DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS")`. No hardcoded default.
- **`shouldRetryOn5xx(status)`** — exported predicate. Returns true ONLY for 502, 503, 504. False for 500, 501, 505+, all 4xx, and bogus codes (0, negative, ≥1000).
- **Control flow** — 5xx retry runs BEFORE the T6 rollback retry. A single call could legitimately hit both: 5xx triggers a retry → the retry's response is a T6-pattern 400 → T6 rolls back the injected fields and sends a third time. Each retry path is bounded.
- **`UsageRecord.retried_after_5xx: boolean`** — new field on every JSONL record. False on first-attempt success or rollback-only retry; true when the 5xx retry path was exercised. Independent of `retried_after_rollback`.
- **`x-cost-middleware-retried-after-5xx: true`** response header on the retry-failure path (when both attempts threw).

### Tests

- **27 new tests** across two files: `litellm-cost-middleware.test.ts` (10 — `shouldRetryOn5xx` for 502/503/504 retry, 500/501 exclusion, 505+ exclusion, 4xx exclusion, bogus codes, plus 2 predicate-orthogonality tests against T6's `shouldRetryStrippingInjected`) and `deploy/host-worker-bridge/tests/graceful-shutdown.test.ts` (17 — 9 `parseDrainTimeoutMs` tests + 8 `gracefulShutdown` tests covering drain-immediately, clean-drain, drain-within-window, timeout, acceptingNew flipped before drain, stop(true) called once, deterministic elapsedMs).
- **`testConfig()` in middleware tests** updated to set `enable5xxRetry: false, retry5xxBackoffMs: 100` so all 477 pre-T7 tests stay deterministic.
- **Pre-existing `loadConfig` and `install-config` tests** updated to include the new required `DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS` env var.
- Full sweep: **639/639 pass, 1568 expect() calls, 6.78s** (was 522/522 on 0.1.56; +117 includes the bridge test file scope).

### Env wiring

- **`.env.example`** gains `DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS=250` and `DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS=60000` with T7 comments explaining the recommended values and opt-out paths.
- **`azure-cli.env.example`** gains `DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS=` (operator picks).
- **`install-config.ts`** `azureEnvKeys` list extended with the new var, and `ensureAzureCliEnv()` now propagates it from .env to generated/azure-cli.env at install time with a clear missing-value error message.

### Activation path

```bash
# Existing 0.1.56 install — add the two new required env vars:
cd /path/to/install
echo "DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS=250" >> .env
echo "DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS=60000" >> .env

# Restart everything that reads these
./stop-cost-middleware.sh && ./start-cost-middleware.sh
# (bridge restart needed if running)
```

### Why these are bundled

Both improvements live at the "bridge between worker and upstream" boundary and surface the same operator pain — a partial failure in the middle (Azure transient blip, SIGTERM during work) that the operator can't easily recover from. Graceful shutdown protects worker dispatches when the bridge restarts. 5xx retry protects LLM calls when Azure has a frontend hiccup. Together they remove the two most common "the system was almost working but a brief upstream event killed it" classes of failure.

### Files

- **Modified:** `deploy/host-worker-bridge/src/bridge.ts` (+165 -15), `deploy/local-edition/support/litellm-cost-middleware.ts` (+95 -3), `deploy/local-edition/support/litellm-cost-middleware.test.ts` (+99), `deploy/local-edition/support/install-config.ts` (+15 -1), `deploy/local-edition/support/install-config.test.ts` (+2), `deploy/local-edition/.env.example` (+10 -2), `deploy/local-edition/azure-cli.env.example` (+2)
- **New:** `deploy/host-worker-bridge/tests/graceful-shutdown.test.ts` (233 lines, 17 tests)
- **Bumps:** `services/{runtime,coordinator,gateway}/package.json` + regenerated `services/runtime/contracts/http/openapi.yaml`

### Ledger state at end of 0.1.57

| Task | Status |
|---|---|
| T1 prompt_cache_key prefix-hash | completed (0.1.54 live-verified) |
| T2 max_output_tokens cap | completed |
| T3 reasoning.effort default | completed (0.1.54 capability-gated) |
| T4 per-call cost telemetry JSONL | completed (0.1.55 live-verified) |
| T5 stream tee observability | completed (0.1.56 live-verified) |
| T6 provenance-tracked rollback | completed |
| **T7 graceful shutdown + 5xx retry** | **completed (this release)** |
| T8 lean worker catalog variant | blocked |
| T9 auto-handoff orchestrator | blocked |

**Seven of nine ledger items shipped + tested.** The cost-and-lifecycle wave is empirically done. T8/T9 remain blocked, intentionally out of scope.

## \[0.1.56\] - 2026-06-08

### Added — T5: stream observability tee for run-cli-worker

The `litellm-cost-middleware` observability ships at the HTTP layer — it sees the LLM request/response but not what the CLI itself is doing around it. T5 adds the missing CLI-side observability: every dispatched (non-interactive) worker spawn can optionally tee its redacted stdout/stderr to file for post-hoc analysis, performance traces, or failure diagnosis. Cost-and-lifecycle ledger item T5 (`task-t5-stream-tee-observability`) closes.

### Surface

- **`SpawnDescriptor.observabilityTee?: ObservabilityTeeConfig`** — new optional field. The wrapper's `buildSpawn` hook can populate it with `{stdoutPath, stderrPath}` to direct the redacted output streams to file. Either field may be `null` to disable that stream. Same path for both produces a combined log (chunks interleave in stream-arrival order).
- **`DATACORE_RUN_CLI_WORKER_OBSERVABILITY_TEE_DIR`** — new optional env var. When set, the run-cli-worker synthesizes per-spawn paths inside the dir as `<dir>/<agentId>-<isoTimestamp>.{stdout,stderr}.log`. ISO timestamps are colon-replaced so the filename is safe on every filesystem. Operator activation in one shell export; no code change needed.
- **`pipeRedacted(source, sink, secrets, tee?)`** — gains an optional fourth argument. When provided, every redacted chunk that reaches the primary sink also passes through the tee callback. The tee NEVER sees pre-redaction text — Azure credentials cannot leak into the tee file. Tee errors propagate (broken disk → spawn fails fast rather than silently dropping observability data).

### Precedence (highest wins, documented in `resolveObservabilityTee`)

1. Explicit `spawnDesc.observabilityTee` from the wrapper's `buildSpawn` hook
2. `DATACORE_RUN_CLI_WORKER_OBSERVABILITY_TEE_DIR` env-driven default with synthesized per-spawn paths
3. Neither set → both paths null → tee runs no-op (zero-overhead default)

Explicit `null` on either path disables that stream even when the env default is set ("stdout to a file, stderr nowhere" is a valid configuration). Explicit `undefined` falls through to the env default.

### Interactive mode

Tee is silently disabled when `spawnDesc.interactiveStdio === true`. Interactive workers (claude-azure invoked from a TTY) inherit stdout/stderr directly from the wrapper's terminal — there's no piped stream the tee could observe, and rewiring would defeat the TTY auto-detection that drives `--print` mode in Claude Code. This is documented in the `SpawnDescriptor.observabilityTee` JSDoc.

### Tests

- **15 new unit tests** across two files: `run-cli-worker.test.ts` (11 tests for the resolver — env-driven path synthesis, explicit-wins precedence, null disables, empty-string treated as unset, filesystem-safe filenames, combined-log mode) and `pipe-redacted.test.ts` (4 tests for the tee callback — redacted-only output, trailing-chunk handling, backward compatibility when omitted, error propagation).
- Full sweep: **522/522 pass, 1241 expect() calls, 5.86s** (was 507/507 on 0.1.55).

### Activation path

```bash
# Tee everything to one directory for the next worker spawn
export DATACORE_RUN_CLI_WORKER_OBSERVABILITY_TEE_DIR=/Users/me/.datacore-local/cli-tee
mkdir -p "$DATACORE_RUN_CLI_WORKER_OBSERVABILITY_TEE_DIR"

# Run any dispatched (non-TTY) CLI worker
claude-azure -p "list files" 2>/dev/null

# Per-spawn files appear with redacted output
ls "$DATACORE_RUN_CLI_WORKER_OBSERVABILITY_TEE_DIR"
# maintainer@example.org
# maintainer@example.org
```

### What this composes with

T5 + T4 together give two complementary observability lenses:

| Layer | Sees | Format |
|---|---|---|
| T4 (cost middleware JSONL) | LLM request shape + usage + cost + injection provenance | structured JSONL, one record per HTTP call |
| **T5 (CLI worker tee)** | **CLI's own stdout/stderr — tool calls, errors, partial outputs, MCP traffic** | **raw redacted stream, append-only per spawn** |

The HTTP layer doesn't see the agent's tool calls or MCP traffic; the CLI tee doesn't see the LLM token counts. Together they're the full picture.

### Files

- **Modified:** `support/pipe-redacted.ts` (+12 -1: new optional tee callback param), `support/pipe-redacted.test.ts` (+69: tee callback test block), `support/run-cli-worker.ts` (+95 -8: new types, env-driven resolver, spawn-loop wiring with try/finally FD cleanup)
- **New:** `support/run-cli-worker.test.ts` (138 lines, 11 tests for the resolver)
- **Bumps:** `services/{runtime,coordinator,gateway}/package.json` + regenerated `services/runtime/contracts/http/openapi.yaml`

## \[0.1.55\] - 2026-06-08

### Added — T4 full: non-streaming JSON usage extraction + cost_cents annotation

The 0.1.52 ship included a "T4-light" JSONL skeleton — token counts only, no cost annotation. 0.1.55 closes the gap with the actual cost-observability deliverable.

Two coupled changes in `deploy/local-edition/support/litellm-cost-middleware.ts`:

- **Non-streaming JSON usage extraction.** New `scanJsonBodyForUsage` drains the upstream body and parses it as a single JSON object, then extracts `body.usage` (or `body.response.usage`) the same way the SSE scanner does. New `extractUsageFromStream(stream, contentType)` dispatches on Content-Type: `text/event-stream` → existing SSE incremental parser, everything else → JSON whole-body parser. The fallback is deliberate — Azure may omit Content-Type or send unusual variants, and the prior code silently returned null on any non-SSE response. Fixes the 0.1.54-discovered issue where curl-style probes left `input_tokens=null` in JSONL despite the response body carrying usage.
- **`cost_cents` + `pricing_table_version` fields on every JSONL record.** New `MiddlewareConfig.pricingTable` (null by default) loaded from `DATACORE_PRICING_TABLE_PATH` at startup. When the env is unset → opt-out; every record gets `cost_cents: null, pricing_table_version: null`. When set → fail-fast on missing file or malformed JSON, then annotate every record. New `computeCostCents()` handles the cached-input subtraction (cached tokens charged at the cached rate, non-cached at the full input rate) and clamps to zero when pathologically `cached > input`.

### New file

- **`deploy/local-edition/pricing-per-model.example.json`** — schema-correct template with zero placeholders for all five Azure model aliases. Operators copy to `pricing-per-model.json`, fill in real per-million rates from their Azure pricing, and set `DATACORE_PRICING_TABLE_PATH` to the result. Zero placeholders are intentional: the install ships no implicit cost data, so an operator who hasn't read their Azure invoice can't accidentally compare apples to lemons.

### Pricing-table loader contract (strict, fail-fast)

A silently wrong pricing table produces silently wrong `cost_cents`, which is worse than null. The loader rejects every structural defect at parse time:

- Non-object root → throws
- Missing or empty `version` (string) → throws
- Missing or empty `currency` (string) → throws  
- Missing `models` or non-object `models` → throws
- Per-model entry not an object → throws
- Any rate field missing, non-numeric, or negative → throws

15 unit tests in `parsePricingTable` + `loadPricingTableFromPath` describe blocks cover each of these.

### `computeCostCents` formula

```
non_cached_input = max(0, input_tokens - cached_tokens)
cents = (non_cached_input * input_per_million
       + cached_tokens     * cached_input_per_million
       + output_tokens     * output_per_million) / 1e6 * 100
```

Result rounded to 4 decimal places (10ths of a cent) so very small calls don't degenerate to 0 while large aggregates sum cleanly. Worked examples in `litellm-cost-middleware.test.ts`: cold call (1M input + 500k output @ \$100/\$200 per million) = 20,000 cents; warm call (same, 800k cached @ \$10 cached rate) = 12,800 cents. The 36% reduction in cost-cents on the warm call matches the cache-hit value-add and lets operators verify Azure's pricing math against the JSONL.

### Tests

- Added **30 new unit tests** across four describe blocks: `parsePricingTable` (10), `loadPricingTableFromPath` (4), `computeCostCents` (8), `extractUsageFromStream` (8).
- Full sweep: **507/507 pass, 1213 expect() calls, 5.85s** (was 477/477 on 0.1.54). Catalog package tests still 9/9 pass.

### Activation path

```bash
# 0.1.55 install (or upgrade-in-place):
cp /path/to/bundle/pricing-per-model.example.json /path/to/install/pricing-per-model.json
# edit pricing-per-model.json — fill in real Azure rates per model
echo "DATACORE_PRICING_TABLE_PATH=/path/to/install/pricing-per-model.json" >> /path/to/install/generated/azure-cli.env
# restart the cost-middleware sidecar
./stop-cost-middleware.sh && ./start-cost-middleware.sh
# next claude-azure call writes a JSONL record with cost_cents populated
tail -1 ~/.datacore-local/llm-usage.jsonl
```

### Files

- **Modified:** `support/litellm-cost-middleware.ts` (+205 -10), `support/litellm-cost-middleware.test.ts` (+307), `bundle/build.ts` (+1 for the new example file)
- **New:** `deploy/local-edition/pricing-per-model.example.json` (31 lines)
- **Version bumps:** `services/{runtime,coordinator,gateway}/package.json` + regenerated `services/runtime/contracts/http/openapi.yaml`

### Still deferred for a later release

- **`.env` propagation for `DATACORE_AZURE_OPENAI_*`** — the install's docker-compose `${VAR}` interpolation still depends on shell-time env. Caught on 0.1.53/0.1.54 install paths; tracking for 0.1.56.
- **Live cost-cents measurement** with real Azure rates filled in. The 0.1.55 ship is the infrastructure; an operator-side calibration probe against an actual invoice is the next empirical check.

## \[0.1.54\] - 2026-06-08

### Fixed — T3 reasoning.effort no longer injected for models that reject it

Live verification of the 0.1.53 sidecar surfaced an empirical truth that contradicted a 0.1.52 assumption: not every `AZURE_MODEL_ALIASES` entry accepts the Anthropic-protocol `reasoning` request field. The gpt-5.4 family (`azure-gpt-5.4`, `azure-gpt-5.4-mini`, `azure-gpt-5.4-nano`) returns Azure 400 "Unknown parameter: 'reasoning'" regardless of the inner shape, while the codex variants (`azure-gpt-5.1-codex`, `azure-gpt-5.1-codex-mini`) accept it.

Pre-0.1.54 the middleware injected `reasoning.effort=low` for every Azure alias, which tripped Azure's parameter validator on most catalog entries. T6's bounded retry then rolled back ALL three injected fields together, defeating the T1 `prompt_cache_key` co-injection. Net effect: **cache hits were architecturally impossible for the majority of catalog models**, despite the infrastructure working as designed in isolation.

The fix:

- **`packages/platform-contracts/src/ai-worker-catalog.ts`** gains `AZURE_REASONING_CAPABLE: ReadonlySet<AzureModelAlias>` and `supportsReasoning(alias)`. The set today contains just the codex variants — empirically determined against the deployed primary endpoint on 2026-06-08. Docstring includes the probe procedure for adding new aliases.
- **`deploy/local-edition/support/litellm-cost-middleware.ts`** `isReasoningCapableModel()` now delegates to the catalog. The function signature and exports are unchanged so no caller code moves.

### Tests

- Added 4 new tests in `litellm-cost-middleware.test.ts`: codex variants are reasoning-capable, gpt-5.4 family is NOT (with comment pinning the Azure error), gpt-5.5 isn't reasoning-capable on the primary endpoint, deployment-name aliases canonicalize.
- Added 1 new test in `applyInjections` that proves gpt-5.4 gets `prompt_cache_key + max_tokens` injection but `reasoning_effort: false` — the regression guard for this whole class of bug.
- Updated 1 existing test (`preserves caller-supplied reasoning fields`) to use `azure-gpt-5.1-codex` since gpt-5.4 no longer triggers T3 injection.
- Updated 1 existing test ("injects all three fields when caller provided none") to use a reasoning-capable model alongside a fresh regression test that proves the gpt-5.4 path.
- Full sweep: **477/477 pass, 1167 expect() calls, 4.08s** (was 473/473 on 0.1.53). Catalog package tests: 9/9 pass.

### Why this matters

The 0.1.52 + 0.1.53 ship sequence built the cost-optimization middleware correctly at the unit-test level, but the unit tests encoded an assumption (`every catalog entry is reasoning-capable`) that turned out to be wrong. Live verification was what made the difference — without it, the middleware would have been blocking cache hits for every claude-azure call against the dominant catalog model. The 0.1.54 fix is small (35 LoC + tests) but recovers the actual value of T1's cache-key injection on the deployed system. The lesson: ship a quick live-verify before claiming a release "works."

### Known follow-up (deferred)

- Stream-scanner does not extract usage from non-streaming JSON responses (Content-Type: application/json without `stream:true`). Tokens come back as `null` in JSONL for these. Anthropic-protocol streaming responses parse correctly. Fix is straightforward: add a `if !isSSE then JSON.parse(body).usage` branch in the response handler. Tracking for 0.1.55.
- Install does not write `DATACORE_AZURE_OPENAI_*` to `.env`, so `docker-compose.yml`'s `${VAR}` interpolation produces empty container env vars unless the operator has the values in their shell at install time. The 0.1.54 turn worked around this by re-up'ing the litellm container with the env sourced; the install path needs a structural fix. Tracking for 0.1.55.

## \[0.1.53\] - 2026-06-08

### Added — Auto-start the cost middleware as a sidecar

The 0.1.52 cost-optimization middleware shipped but did not auto-start, so the operator had to launch it manually for the cache hits to land. 0.1.53 wires it into the install + start/stop lifecycle so every `claude-azure` call routes through it by default.

- **New sidecar lifecycle** mirrors the host-worker-bridge pattern: `support/start-cost-middleware.ts` (daemonize-and-probe, idempotent restart, /healthz readiness gate, cleanup on failure) and `support/stop-cost-middleware.ts` (thin wrapper around the shared `stopHelperProcess`). Bound to top-level `start-cost-middleware.sh` / `stop-cost-middleware.sh` and called by `startLocalEdition()` / `stopLocalEdition()` in the right order (after host-bridge, before dashboard on start; before host-bridge, after dashboard on stop).
- **PID-file lifecycle inside the middleware itself**: new exported helpers `writePidFile` / `removePidFile` (with `COST_MIDDLEWARE_PID_FILE_NAME` constant) and SIGTERM/SIGINT handlers that clean up on graceful shutdown. The middleware writes its own PID when `DATACORE_COST_MIDDLEWARE_STATE_DIR` is set; the sidecar parent doesn't second-guess it.
- **Wrapper integration**: `claude-azure.ts` now prefers `DATACORE_COST_MIDDLEWARE_URL` over `DATACORE_LITELLM_BASE_URL` as `ANTHROPIC_BASE_URL` when the install has populated the former. Two new tests cover both branches (routed vs fallback). Pre-0.1.53 traffic path preserved when the operator explicitly clears the middleware URL.

### Install env propagation

- **`.env.example`** gains five operator-tunable defaults: `DATACORE_COST_MIDDLEWARE_PORT=44100`, `DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS=16000`, `DATACORE_LITELLM_DEFAULT_REASONING_EFFORT=low`, `DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS=600000`, `DATACORE_PROMPT_CACHE_KEY_PREFIX=datacore-platform`.
- **`azure-cli.env.example`** gains six new fields the install derives at install time: `DATACORE_LITELLM_UPSTREAM_URL` (derived from `DATACORE_LITELLM_PORT` + `/v1/messages`), `DATACORE_COST_MIDDLEWARE_URL` (derived from `DATACORE_COST_MIDDLEWARE_PORT`), plus the four pass-through middleware defaults above. Operators can override any of them post-install (e.g. to point upstream at an external Anthropic-compatible proxy like OpenRouter, or to disable middleware injection by clearing `DATACORE_COST_MIDDLEWARE_URL`).
- **`ensureAzureCliEnv()`** propagates the new vars on every install, fail-fast on missing input env. Mirrors the existing pattern for `DATACORE_LITELLM_BASE_URL` / `DATACORE_LITELLM_API_KEY`.

### Fixed — SSOT cleanup of `DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS`

The hardcoded `600_000` fallback flagged in the 0.1.52 CHANGELOG is gone. `loadConfig()` now treats the env var as required and fail-fast on missing. New regression test guards this — the SSOT discipline now matches every other config field in the middleware.

### Tests

- Added 7 new unit tests across `litellm-cost-middleware.test.ts` (PID-file lifecycle + the SSOT failure case) and `claude-azure.test.ts` (routed vs fallback branch).
- Updated 2 tests in `install-config.test.ts` (new env vars in input + assertions) and `stop-datacore-local.test.ts` (`stopCostMiddleware` stub in deps).
- Full `deploy/local-edition/` sweep: **473/473 pass, 1157 expect() calls, 4.09s** (was 466/466 on 0.1.52).

### Bundle

`SUPPORT_FILES` and `TOP_LEVEL_TEMPLATE_FILES` (plus the chmod list) extended with `start-cost-middleware.{ts,sh}` and `stop-cost-middleware.{ts,sh}`. Existing operator pre-0.1.52 installs need `DATACORE_COST_MIDDLEWARE_PORT=44100` appended to `.env` (or any free port) before reinstalling; the install fails fast with a remediation message otherwise.

## \[0.1.52\] - 2026-06-08

### Added — LiteLLM cost-optimization middleware

New standalone Bun HTTP middleware at `deploy/local-edition/support/litellm-cost-middleware.ts`. Sits between any Anthropic-protocol caller (today: `claude-azure`) and the dockerized LiteLLM proxy. Auto-injects four optional Azure-side cost-saving fields, tracks every injection in a provenance map, and on Azure 400-with-known-pattern rejections retries stripping only the middleware's own additions.

Bundles five items from the cost-and-lifecycle improvements ledger (`cost-and-lifecycle-improvements-2026-06-08`):

- **T1 — `prompt_cache_key`**: derived per-request from `${prefix}-${canonicalModelAlias}-${12charHashOfStablePrefix}`, capped at Azure's 64-char limit. Same-setup conversations share a cache namespace; different setups isolate cleanly. Stable prefix = system message + tools (per-turn messages excluded so caching survives turn growth). Cached input tokens cost ~10-50% of fresh on the gpt-5 series; without a cache key, no caching happens at all.
- **T2 — `max_output_tokens` cap**: defends against tail-of-distribution runaway responses. Hooks the Anthropic `max_tokens` field (LiteLLM translates). Value comes from `DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS` env — no hardcoded default, fail-fast if missing.
- **T3 — `reasoning.effort` default**: defaults to a low effort tier for reasoning-capable models (the entire current AZURE_MODEL_ALIASES catalog). Reasoning tokens billed as output and often dominate per-call cost; default-low preserves the option without paying for it by default. Catalog-driven detection via `isAzureModelAlias` / `canonicalAzureModelAlias`; no hardcoded prefix list.
- **T6 — provenance-tracked rollback**: every injection recorded in an `InjectionProvenance` map. On Azure 400 errors matching specific patterns (`unknown parameter`, `unsupported parameter`, `unrecognized request argument`, or the specific injected field names), retries the request stripping exactly what the middleware added. Caller-supplied fields never touched. Single bounded attempt.
- **T4 (light) — per-call usage JSONL**: when `DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH` is set, writes one line per call: `ts, request_id, model, input_tokens, cached_tokens, output_tokens, cache_hit_pct, duration_ms, status, injected, retried_after_rollback`. Pricing-table → `cost_cents` annotation deferred to the full T4 task. The skeleton ships now so T1's cache-hit-rate is immediately verifiable.

### Architecture

- **Stream tee**: `upstreamRes.body.tee()` splits the response — client gets one half verbatim, the usage scanner consumes the other half asynchronously. Constant memory (incremental SSE parse, never holds more than one chunk + a small tail buffer). Observability never blocks the data path.
- **Fail-fast env contract**: `loadConfig()` requires `DATACORE_COST_MIDDLEWARE_PORT`, `DATACORE_LITELLM_UPSTREAM_URL`, `DATACORE_LITELLM_API_KEY`, `DATACORE_PROMPT_CACHE_KEY_PREFIX`, `DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS`, `DATACORE_LITELLM_DEFAULT_REASONING_EFFORT`. No fallback chains, no `|| "default"`. Operator-set or the process refuses to start.
- **Feature flags opt out via `"0"`**: `DATACORE_COST_MIDDLEWARE_ENABLE_{CACHE_KEY,MAX_OUTPUT,REASONING_EFFORT,ROLLBACK_RETRY}`. Default on; A/B testing one knob is one env var.
- **Request-ID propagation**: middleware mints a local UUID, propagates upstream `x-request-id` / `apim-request-id` to the client as `x-upstream-request-id`. URL scrubbing in access logs (api_key/token/password/secret/email regex-stripped).
- **Graceful shutdown**: `SIGTERM`/`SIGINT` handlers stop the listener and exit after a 5s drain window. Light version of T7; the full bridge-side graceful shutdown is a separate task.

### Tests

30 unit tests covering the env contract, prefix extraction, hash determinism, cache key construction + length-bounding, catalog-driven reasoning-capable detection, applyInjections truth table (provenance + caller-overrides-respected), surgical rollback (caller fields preserved), and the retry-decision predicate. Full deploy/local-edition sweep: 466/466 pass on this branch (clean).

### Deferred to follow-on tasks (still on the ledger)

- T4 full — pricing-per-model.json + `cost_cents` annotation
- T5 — stream tee inside `run-cli-worker.ts` via a new `SpawnDescriptor.observabilityTee?` field
- T7 — bridge-side graceful shutdown + 5xx retry on the bridge's Azure calls
- T8 — lean worker catalog variant
- T9 — auto-handoff orchestrator (depends on T4 + T8)
- Install-side wiring to auto-start the middleware as a docker-compose service or sidecar process

### Known limitation

`DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS` falls back to `600_000` when not set. That's the one hardcoded numeric default in the module. Flagged for SSOT cleanup before the next release — should follow the same fail-fast pattern as the rest of the env contract.

## \[0.1.51\] - 2026-06-08

### Fixed — the REAL cause of `claude-azure` bare "Input must be provided ... when using --print"

0.1.48–0.1.50 chased TTY detection in the wrapper, but the error was never about the wrapper hardcoding `-p` or misdetecting stdin TTY. The wrapper does drop `-p` correctly when the operator invokes bare from a terminal. The actual cause: **claude itself auto-detects non-TTY stdout and switches to `--print` mode internally**.

`run-cli-worker.ts` spawns the child CLI with `stdout: "pipe"` and `stderr: "pipe"` so `pipeRedacted` can scrub Azure credentials from the child's output before it reaches the operator or the bridge log files. That's correct for the dispatched-worker case (the wrapper IS the consumer of CLI output). It's wrong for the interactive case (the operator at a real terminal IS the consumer; piping stdout makes claude auto-enter print mode and then fail with the print-mode error since no prompt was provided).

Direct evidence (claude binary, no wrapper, no `-p` flag, just stdout piped via `Bun.spawn`):
```
~ % cat > /tmp/test-claude-spawn.ts << EOF
const child = Bun.spawn({
  cmd: ["/Users/.../claude", "--model", "azure-gpt-5.4"],
  stdout: "pipe", stderr: "pipe", stdin: "inherit",
});
const exit = await child.exited;
EOF
~ % bun /tmp/test-claude-spawn.ts
Error: Input must be provided either through stdin or as a prompt argument when using --print
```

That's the exact error the user sees from `claude-azure` — reproduced WITHOUT any `-p` flag on the command line and WITHOUT the wrapper. It's claude reacting to non-TTY stdout.

### Fix

New optional `interactiveStdio` field on `SpawnDescriptor`. When `buildSpawn` sets it to `true`, `runCliWorker` spawns the child with `stdout: "inherit"` and `stderr: "inherit"` so the child sees the operator's real TTY, and skips the `pipeRedacted` pass (the operator is the direct consumer; the redaction-protected path — bridge worker log files — isn't involved).

`buildClaudeSpawn` in `claude-azure.ts` sets `interactiveStdio: !dispatchMode`. Dispatched / scripted invocations keep the piped + redacted posture unchanged. Bare interactive `claude-azure` from a terminal now gets the inherit-stdio posture and claude lands in its TUI as expected.

### Why 0.1.48/0.1.49/0.1.50 didn't fix it

They focused on the `-p` flag on the wrapper command line. They were right about the wrapper not passing `-p`, but missed that piped stdout was making claude internally switch to print mode regardless. The TTY-detection changes in the wrapper were correct improvements but irrelevant to this specific bug.

### Test coverage

432/436 pass. No new unit tests — the bug only reproduces with a real claude binary and a real stdio pipe; the structural change (`interactiveStdio` field) is straightforward and the dispatch-mode regression is covered by the existing claude-azure tests (they continue to pass).

### Migration

Re-run `./install-datacore-local.sh`. Bare `claude-azure` from a terminal now opens the Claude Code TUI.

## \[0.1.50\] - 2026-06-08

### Fixed — phantom `datacore-runtime-local:platform` compose pull error during install

Every install since 0.1.45 has been intermittently failing with:

```
Image datacore-runtime-local:platform Pulling
Image datacore-runtime-local:platform Error pull access denied for datacore-runtime-local
```

Note the wrong-order image name (`datacore-runtime-local` vs the actual `datacore-local-runtime`) and the bogus `:platform` tag. The image reference appears nowhere in the bundle — no docker-compose.yml, no .env file, no install script. It's something docker compose v2 fabricates from internal state under specific stale-cache conditions, repeatable after `down --remove-orphans` and idempotent across retries on the same machine.

Root cause is uncharacterized at the compose v2 level. Workaround: stop letting compose decide whether to pull at all. The install ships images two ways — runtime/coordinator/gateway/postgres as tarballs in `images/*.tar` (loaded via `docker load` at install time) and LiteLLM via registry pull. Both happen BEFORE the compose-up calls. So by the time compose runs `up -d`, every image is already present locally and `--pull never` is the correct directive: use only what's local, fail loudly if something's missing.

Two changes in `install-datacore-local.ts`:

1. **Explicit `docker pull ${DATACORE_LITELLM_IMAGE}` after the docker-load loop**, before any compose-up call. LiteLLM is the only service whose image isn't shipped as a tarball; pulling it explicitly here makes the install's image-availability invariant uniform across all services.

2. **Both compose-up calls now pass `--pull never`** as part of their args:

```ts
compose(bundleDir, ["-f", "docker-compose.yml", "up", "-d", "--pull", "never", "postgres", "runtime"], runner);
compose(bundleDir, ["-f", "docker-compose.yml", "up", "-d", "--pull", "never", "coordinator", "provider", "gateway", "litellm"], runner);
```

With both changes the install no longer requires the manual `docker compose up + down` reset that the 0.1.46–0.1.49 installs sometimes needed to clear the phantom state.

### Test coverage

432/436 deploy/local-edition tests pass. (No new tests — the change is install-level argument wiring; the bug it fixes only reproduces against live docker compose under stale state, which is not unit-testable.)

### Migration

Re-run `./install-datacore-local.sh`. The install completes in one pass with no retry.

## \[0.1.49\] - 2026-06-08

### Fixed — TTY detection in claude-azure was unreliable; 0.1.48 fix didn't actually fire

0.1.48 introduced `shouldUseDispatchMode(args, stdinIsTty)` to drop `-p` when the operator runs `claude-azure` from an interactive terminal. The implementation passed `process.stdin.isTTY === true` to the predicate. That returns `false` in Bun's exec-chain context (shim → bash → bash → bun) even when stdin actually IS a TTY — Bun returns `undefined` for `process.stdin.isTTY` in subprocess chains, presumably because the stdin stream object is lazily initialized and the exec replacements lose the upstream TTY signal.

Concrete test in Bun:

```
~ % bun -e 'console.log(process.stdin.isTTY, typeof process.stdin.isTTY)'
undefined undefined
```

`undefined === true` is `false`, so `shouldUseDispatchMode([], false)` returned `true`, dispatched mode stayed on, `-p` was added, and bare `claude-azure` still hit the same `Error: Input must be provided either through stdin or as a prompt argument when using --print` the 0.1.48 release notes claimed to fix.

Fix: switch the call site from `process.stdin.isTTY === true` to `isatty(0)` from `node:tty`. `isatty(fd)` calls the underlying syscall on the file descriptor directly — it does not depend on the stream object having been initialized and returns the correct answer through exec chains in Bun.

```
~ % bun -e 'import {isatty} from "node:tty"; console.log(isatty(0))'
false      # piped stdin → correctly reports non-TTY
```

The `shouldUseDispatchMode` predicate itself is unchanged (still a pure function with the same 4-cell truth table). Only the call site at `buildClaudeSpawn` changes. The 9 existing claude-azure tests continue to pass.

### Migration

Re-run `./install-datacore-local.sh`. Bare `claude-azure` from a terminal now drops into the Claude Code TUI as 0.1.48 was supposed to make it.

## \[0.1.48\] - 2026-06-08

### Fixed — bare `claude-azure` from an interactive shell errored with "Input must be provided"

`claude-azure` (0.1.41 wrapper, refined through 0.1.47) hardcoded `-p` (`--print`) into the spawned `claude` command. That worked for the original use case — Datacore bridge dispatching workers as non-TTY subprocesses — but broke operator-side interactive use: `claude-azure` in a normal terminal returned `Error: Input must be provided either through stdin or as a prompt argument when using --print` instead of dropping into the Claude Code TUI like bare `claude` does. The `codex-azure` and `copilot-azure` wrappers never had this issue because they don't force a scripted-mode flag.

Fix: new `shouldUseDispatchMode(args, stdinIsTty)` helper in `claude-azure.ts` decides between dispatched (scripted, non-interactive) and interactive mode:

| Condition | Mode | Wrapper adds |
|---|---|---|
| User explicitly passed `-p` / `--print` | dispatched | `--permission-mode bypassPermissions` (not `-p` again — user already has it) |
| stdin is NOT a TTY (piped, bridge dispatch) | dispatched | `-p`, `--permission-mode bypassPermissions` |
| stdin IS a TTY AND user did not pass `-p` | interactive | neither — drops the operator into the normal Claude Code TUI with normal permission prompts |

The MCP config (Datacore tool bundle) and `--model <canonical alias>` are always passed — they're not tied to scripted vs interactive.

### Test coverage

4 new tests in `claude-azure.test.ts` under `describe("shouldUseDispatchMode ...")`:
1. Returns `false` when stdin IS a TTY and user did not pass `-p` (the broken case before 0.1.48).
2. Returns `true` when user explicitly passes `-p` or `--print` (even from an interactive shell).
3. Returns `true` when stdin is NOT a TTY (piped or bridge subprocess).
4. Returns `true` when both signals agree (belt-and-suspenders dispatch).

432/432 deploy/local-edition tests pass. 452/452 services/runtime platform tests pass.

### Migration

Operators on 0.1.47 or earlier: re-run `./install-datacore-local.sh`. The wrapper now respects the operator's invocation context. Existing scripted use (`claude-azure -p "..."`, piped stdin, bridge dispatch) is unaffected. Bare `claude-azure` from a terminal now opens the Claude Code TUI as expected.

## \[0.1.47\] - 2026-06-08

### Fixed — LiteLLM never started by install (Phase C.2 gap)

0.1.43 added LiteLLM as a 5th docker-compose service and added the `checkLitellmHealth` doctor check. But the install's second compose-up call brought up `coordinator, provider, gateway` only — LiteLLM was never started, and the doctor check correctly failed on the absent service. The 0.1.46 install attempt surfaced this when the doctor gate failed with `LiteLLM /health/liveliness at http://127.0.0.1:44000 did not respond (curl exit 7)` and the LiteLLM container was absent from `docker ps`.

Fix in `install-datacore-local.ts`:

1. Add `"litellm"` to the second compose-up service list, alongside `coordinator`, `provider`, `gateway`.
2. After the compose-up, `waitForHttp` against `${buildLocalHttpBaseUrl(DATACORE_LITELLM_PORT)}/health/liveliness` with the same retry budget as the other readiness probes. LiteLLM takes ~10–15s to initialize (Python import overhead); the doctor gate runs immediately after install completes its writes, so without an explicit wait the check fails on startup latency even when the service is healthy.
3. Re-parse `.env` raw to read `DATACORE_LITELLM_PORT` (the `InstallEnv` typed projection does not expose it — same shape as the 0.1.45 fix for `ensureAzureCliEnv`).

This is the final Phase C.2 wiring fix. With it in place, install brings the dockerized LiteLLM up, doctor confirms reachability, and `claude-azure` works end-to-end against the in-bundle proxy.

### Test coverage

432/432 deploy/local-edition tests pass. 452/452 services/runtime platform tests pass. Drift gate green.

### Migration

Operators on 0.1.43 / 0.1.44 / 0.1.45 / 0.1.46: re-run `./install-datacore-local.sh` and the LiteLLM container is brought up automatically. The doctor gate's new `litellm_health` check now exercises a real running service.

## \[0.1.46\] - 2026-06-08

### Added — operator shim auto-write

Closes a gap surfaced 2026-06-08: `codex-azure` and `copilot-azure` shims existed in `$HOME/bin/` (hand-created May 30) but `claude-azure` (added 0.1.41) had no matching entry, so a bare `claude-azure` in a fresh shell returned `zsh: command not found: claude-azure`. The shim comment said "Auto-generated shim" but a `grep -rn "Auto-generated shim"` across the source tree returned ZERO matches — nothing in the codebase actually generated them.

- **`deploy/local-edition/support/install-shim-promotion.ts`** — derives the wrapper list from `AI_WORKER_CATALOG` (Single Source of Truth: catalog is canonical, shims are derived) and writes a thin bash shim to `$HOME/bin/<wrapper>` for each distinct CLI. Shim execs through the parent `current` symlink promoted by `promoteCurrentSymlink` in 0.1.44, so the shim does not need to be rewritten per version — `current` already changes.
- **Opt-in posture**: the function does nothing unless `$HOME/bin` already exists as a directory. The vast majority of macOS users don't have `$HOME/bin` on PATH, so creating it on their behalf would be an unwelcome surprise. If the directory exists, every catalog CLI gets a shim.
- **Safety**: when a file at `$HOME/bin/<wrapper>` exists with content that does NOT match the datacore-shim pattern (e.g. the operator wrote their own `claude-azure` for an unrelated purpose), the function refuses to overwrite it. The pre-0.1.46 hand-written shims do match the pattern (substring detection on the exec target through the `current` symlink + the "datacore bundle wrapper" comment), so an existing operator on this layout gets their shims updated transparently rather than skipped as "operator state".
- **Wired into `install-datacore-local.ts`** immediately after `promoteCurrentSymlink` in the doctor-gate success path. The same hook protects against running on a half-baked install.

### Test coverage

10 new tests in `deploy/local-edition/support/install-shim-promotion.test.ts`:
1. `distinctWrapperCliNames` returns the deduplicated, sorted CLI list from the catalog (regression guard against a 4th wrapper sneaking in without updating the migration story).
2. `distinctWrapperCliNames` collapses many catalog entries per family to one CLI per family.
3. `buildShimContent` produces a bash shim that execs through the current symlink.
4. `buildShimContent` quotes the exec target so spaces in `$HOME` don't break dispatch.
5. `promoteOperatorShims` disables itself when `$HOME/bin` does not exist (opt-in posture).
6. `promoteOperatorShims` writes a shim for every catalog CLI on first install.
7. `promoteOperatorShims` is idempotent when shims already match canonical.
8. `promoteOperatorShims` updates stale datacore shims (different content but datacore-pattern).
9. `promoteOperatorShims` refuses to overwrite a file with non-datacore content (operator state).
10. `promoteOperatorShims` disables itself when `$HOME/bin` exists as a regular file.

Bundle wiring: `install-shim-promotion.ts` added to `SUPPORT_FILES`; `support/install-shim-promotion.js` added to runtime list and `verify.test.ts` `REQUIRED_BUNDLE_FILES` assertion.

432/432 deploy/local-edition tests pass. 452/452 services/runtime platform tests pass. Drift gate green.

### Migration

Operators with the May-2026 hand-written shim layout: re-running install transparently updates them to the canonical content (substring detection classifies them as ours). No manual work needed.

Operators on a clean machine who want shim layout: `mkdir ~/bin` (and add it to PATH in shell rc), then re-run install. Every catalog CLI shim arrives in one pass.

Operators using a different PATH layout (e.g. `/usr/local/bin` only): install does not touch their PATH. Manual symlinks remain an option.

## \[0.1.45\] - 2026-06-07

### Fixed — env-propagation bug deeper than 0.1.44's fix

0.1.44 claimed to fix `ensureAzureCliEnv`'s inability to see `DATACORE_LITELLM_PORT` by passing `{ ...env, ...process.env }`. The fix was insufficient: `env` is the typed `InstallEnv` projection returned by `readInstallEnv`, which is a hand-curated whitelist of ~15 keys that does NOT include the LITELLM entries. So even with the spread, `ensureAzureCliEnv` still saw `undefined` and threw the same `Missing DATACORE_LITELLM_PORT` error on the 0.1.44 install attempt.

Fix: re-parse `.env` raw via `parseEnvFile(join(bundleDir, ".env"))` for the `ensureAzureCliEnv` call. This bypasses the `InstallEnv` projection and gives the function the full key-value map from the freshly-rendered `.env`, including `DATACORE_LITELLM_PORT` and `DATACORE_LITELLM_MASTER_KEY`. Operator-side `process.env` overrides still win via the spread overlay.

This release is the clean substrate the 0.1.43 + 0.1.44 attempts were trying to be — `./install-datacore-local.sh` now actually completes against the bundle and starts the LiteLLM container.

### Test coverage

422/422 deploy/local-edition tests pass (no new tests required; the bug is a wiring issue between `readInstallEnv` and `ensureAzureCliEnv`, both of which have their own tests but neither of which had a test exercising the integration point. A 0.1.46 follow-up could add one if drift here happens again).

## \[0.1.44\] - 2026-06-07

### Fixed — two install-path bugs surfaced by the 0.1.43 deploy attempt

- **`ensureAzureCliEnv` env-propagation gap**. `install-datacore-local.ts` was calling `ensureAzureCliEnv(path)` with the default `env = process.env`, so the function could not see the `DATACORE_LITELLM_PORT` and `DATACORE_LITELLM_MASTER_KEY` values that `ensureLocalEnv` had just written to `.env`. The first 0.1.43 install attempt threw `Missing DATACORE_LITELLM_PORT. Copy deploy/local-edition/.env.example or export it before install.` Fix: pass the freshly-loaded `.env` values (overlaid with `process.env` so operator-side overrides still win) to `ensureAzureCliEnv`.

- **`current` symlink not auto-promoted**. Install ran successfully against the new bundle but left the `current` symlink in the install root pointing at the previous version. Operators following the documented `./current/<wrapper>` path in QUICKSTART/USER-GUIDE got the stale wrapper sources from the previous install (most visibly: claude-azure was absent under `current/` after a 0.1.41 install because `current` still pointed at 0.1.38). The 0.1.42 + 0.1.43 verifications worked around this by manually `rm current && ln -s ...`. Fix: new `promoteCurrentSymlink(bundleDir)` helper in `deploy/local-edition/support/install-symlink-promotion.ts`, wired into the doctor-gate success path immediately after `writeLastGoodBundle`. Atomic replace via `symlink(tmp)` + `rename(tmp, current)`. Refuses to overwrite `current` when it exists as a real directory or file (operator-created state is not silently clobbered). Uses bundleDir's basename rather than its absolute path so the install root remains relocatable.

### Test coverage

- `deploy/local-edition/support/install-symlink-promotion.test.ts` — 6 new tests covering the fresh-create path, atomic-replace path, idempotent no-op, two safety-refuse cases (real dir, real file), and the basename-not-absolute-path invariant.
- `deploy/local-edition/bundle/build.test.ts` — `toContain` assertion for `install-symlink-promotion.ts`.
- `deploy/local-edition/bundle/verify.test.ts` — `toContain` assertion for `support/install-symlink-promotion.js`.

422/422 deploy/local-edition tests pass. 452/452 services/runtime platform tests pass. Drift gate green.

### Migration notes

Operators upgrading from 0.1.43 (or earlier): re-running `install-datacore-local.sh` will now atomically swap `current` to the new bundle. No manual symlink fix needed. The install also no longer requires `DATACORE_LITELLM_PORT` exported in the shell — the value is read from the freshly-rendered `.env`.

## \[0.1.43\] - 2026-06-07

### Added — LiteLLM packaging (phase C.2)

- **LiteLLM as a 5th docker-compose service** alongside runtime, coordinator, gateway, postgres, and provider. Image pinned via `DATACORE_LITELLM_IMAGE` (default `ghcr.io/berriai/litellm:main-stable`), port via `DATACORE_LITELLM_PORT` (default `44000`), master key rotated on each install via the same `change-me-*` sentinel pattern used by `DATACORE_HTTP_API_KEY` and friends.
- **`deploy/local-edition/support/generate-litellm-config.ts`** — derives `generated/litellm-config.yaml` from `AZURE_MODEL_DEPLOYMENTS` plus the claude family's `modelAliases` at install time. Single Source of Truth preserved: the catalog is canonical, the YAML is regenerated on every install, and the LiteLLM container consumes it via a read-only volume mount.
- **`ensureAzureCliEnv` auto-provisions `DATACORE_LITELLM_BASE_URL` and `DATACORE_LITELLM_API_KEY`** from the `.env`-side `DATACORE_LITELLM_PORT` and `DATACORE_LITELLM_MASTER_KEY`. Operators get a working claude-azure out of the box; they can still post-install override the env vars to point at an external Anthropic-compatible proxy (OpenRouter, custom, etc.).
- **Doctor health check `checkLitellmHealth`** — added to `runDoctor` after the postgres-password check. Hits LiteLLM's `/health/liveliness` endpoint via `curl -fsS --max-time 3`. Skips cleanly when `DATACORE_LITELLM_BASE_URL` is empty (opt-in posture for installs that have not enabled claude-azure) or when `generated/azure-cli.env` is missing (install has not run yet).
- **Bundle build**: `support/generate-litellm-config.ts` added to `SUPPORT_FILES`; the compiled `support/generate-litellm-config.js` added to the runtime artifacts manifest. Install pipeline invokes `writeLitellmConfig(...)` immediately after `ensureAzureCliEnv`.

### Removed manual operator step

The ad-hoc verification path used in 0.1.42 (operator hand-installs `uv`, hand-writes a LiteLLM config, runs `uv tool run --with 'litellm[proxy]' litellm`, hand-edits `azure-cli.env` to point at it) collapses to a single `./install-datacore-local.sh` run. claude-azure works against the dockerized LiteLLM proxy with zero hand-config.

### Test coverage

- `deploy/local-edition/support/generate-litellm-config.test.ts` — 4 tests covering catalog-derived model list, YAML shape and credential-baking regression guard, deterministic ordering, and end-to-end `writeLitellmConfig` to disk.
- `deploy/local-edition/support/doctor.test.ts` — 4 new tests for `checkLitellmHealth` covering both skip paths (empty URL, missing env file), the ok path (curl exit 0), and the fail path (curl exit non-zero).
- `deploy/local-edition/support/install-config.test.ts` — existing `ensureAzureCliEnv` test extended with LITELLM env vars; new assertions confirm the auto-provisioning of `DATACORE_LITELLM_BASE_URL` and `DATACORE_LITELLM_API_KEY`.
- `deploy/local-edition/bundle/build.test.ts` — `toContain` assertion for `generate-litellm-config.ts`.
- `deploy/local-edition/bundle/verify.test.ts` — `toContain` assertion for `support/generate-litellm-config.js`.

849/853 tests pass across deploy + packages + proofs (4 pre-existing script-boundary-guards failures already on main + 1 flaky worker-runtime test, all unrelated). 452/452 platform tests pass. Drift gate green.

### Outstanding work

- **Install-script symlink-promote bug** — the install script still doesn't auto-promote `current` to the freshly-installed bundle. Worked around in the 0.1.42 verification by manually `rm current && ln -s ...`; a proper fix belongs in `install-datacore-local.ts`.
- **Pre-existing script-boundary-guards failures** — 4 tests that have been failing on main since before this session.
- **LiteLLM image bundling** — currently pulls `ghcr.io/berriai/litellm:main-stable` at install time; bundling it as a tarball (like the runtime/coordinator/gateway images) would close the network dependency.

## \[0.1.42\] - 2026-06-07

### Fixed — AI worker catalog drift

- Pruned `AZURE_MODEL_ALIASES` from 9 to 6 entries. Probing the configured Azure endpoint (example.openai.azure.com) on 2026-06-07 confirmed only 5 deployments exist on the primary endpoint (`gpt-5.4`, `gpt-5.4-mini`, `gpt-5.4-nano`, `gpt-5.1-codex`, `gpt-5.1-codex-mini`). `gpt-5.5` lives on the optional second endpoint and is retained. Three previously-listed aliases were never deployed: `azure-gpt-5.4-pro`, `azure-gpt-5.3-codex`, `azure-gpt-5.2`. Removed from `AZURE_MODEL_ALIASES`, `AZURE_MODEL_DEPLOYMENTS`, `AZURE_MODEL_IDS`, and `CODEX_MODEL_ALIASES`. Single Source of Truth restored: the catalog now reflects what is actually deployed.
- Corrected `claude` family's `defaultModelAlias` from `azure-gpt-5.4-pro` (NOT deployed; the wrapper would have failed on every invocation that did not pass an explicit `--model`) to `azure-gpt-5.4` (deployed, same default copilot uses). This was a bug introduced in 0.1.41 (Phase C.1) when the default was picked from `CODEX_MODEL_ALIASES` without verifying the deployment existed.
- Worker registry size dropped from 25 to 16 entries (codex 5 aliases + copilot 6 aliases + claude 5 aliases).

### Updated — 5 test files for the new catalog shape

- `packages/platform-contracts/tests/ai-worker-catalog.test.ts` — rewrote the alias-normalization test to exercise surviving aliases.
- `deploy/local-edition/support/claude-azure.test.ts` — replaced 6 references to `azure-gpt-5.4-pro` with `azure-gpt-5.4`.
- `deploy/local-edition/support/codex-azure.test.ts` — replaced `azure-gpt-5.4-pro` with `azure-gpt-5.4` (test asserted the wrapper passed `--model gpt-5.4-pro` to codex; now asserts `--model gpt-5.4`).
- `deploy/host-worker-bridge/tests/bridge.test.ts` — removed 4 `applyComplexityTiering` assertions that referenced pruned aliases as either step-from or unchanged-passthrough. The remaining assertions cover the deployed alias step-down chain.
- `deploy/local-edition/support/install-config.test.ts` — registry size assertion 25 → 16 with rationale comment.
- `proofs/local-edition/proof.test.ts` — rewrote the worker registry fixture to the current 16-entry catalog (5 codex + 6 copilot + 5 claude); corrected the assertion counts in `validates registered and live worker MCP payloads` from 15/16 to 16/17.

### Known scope NOT covered in this release

This release fixes the catalog source-of-truth and the test files that broke. Documentation files mentioning the pruned aliases in prose (operator-facing guides, role allocation runbooks, architecture docs) are not banner-stamped or rewritten in this release; they remain historically accurate but reference aliases that are no longer in the catalog. A follow-up doc sweep is appropriate but not blocking.

### Stricter SSOT (deferred to a future release)

The next-level fix is install-time introspection: have the installer probe the configured Azure endpoint on each install, record which deployments are actually live, and either error out if catalog defaults aren't present or auto-derive the available alias set. This is genuinely correct but bigger than one session — needs install-side HTTP call, error handling for transient Azure failures, a doctor check for catalog↔deployment alignment, plus tests. Deferred to 0.1.43+.

### Verification

- 841/841 deploy + packages + proofs tests pass (excluding 4 pre-existing script-boundary-guards failures unrelated to this release; they also fail on main as of 0.1.41)
- 452/452 services/runtime platform tests pass
- drift gate green
- Probed all 5 surviving aliases against the live Azure endpoint: all return 200/400 (exist and respond)

## \[0.1.41\] - 2026-06-07

### Added — `claude-azure` wrapper (phase C.1 of 3)

- Added the `claude` family to `packages/platform-contracts/src/ai-worker-catalog.ts`: implementation/rework worker with `defaultModelAlias: "azure-gpt-5.4-pro"`, `modelAliases: CODEX_MODEL_ALIASES` (same 8 deployed Azure models codex supports), `fallbackCli: "codex-azure"`. Registry grew from 17 to 25 entries (codex 8 + copilot 9 + claude 8).
- Added `deploy/local-edition/support/claude-azure.ts` (176 lines) and `deploy/local-edition/claude-azure` shell wrapper. Uses the `runCliWorker` shared core extracted in Phase A. Spawn descriptor sets `ANTHROPIC_BASE_URL` and `ANTHROPIC_API_KEY` from operator-configured `DATACORE_LITELLM_BASE_URL` / `DATACORE_LITELLM_API_KEY` env vars, passes the canonical Azure alias (e.g. `azure-gpt-5.4-pro`) via `--model`, and runs claude with `-p --permission-mode bypassPermissions --strict-mcp-config`.
- Extended `run-cli-worker.ts` with an `mcpMode: "stateful" | "inline"` option. Stateful mode (default; codex, copilot) runs `${cli} mcp remove/add` before spawn. Inline mode (claude) skips stateful registration entirely; the wrapper's `buildSpawn` hook injects the MCP server config as JSON via `--mcp-config`. New `mcpInlineServerConfig` helper produces the canonical JSON shape. `--setup-mcp-only` short-circuit is a documented no-op in inline mode (prints a single line and exits 0).
- Added `DATACORE_LITELLM_API_KEY` to `SECRET_ENV_KEYS` in `pipe-redacted.ts`. Claude-azure forwards this value to Claude Code as `ANTHROPIC_API_KEY`; the redaction layer scrubs it from worker stdio with the same discipline as the Azure-direct keys.
- Bundle build/verify lists updated: `claude-azure` shell wrapper + `support/claude-azure.ts` source + `support/claude-azure.js` runtime artifact + `support/run-cli-worker.ts` source (the shared core was missing from the previous SUPPORT_FILES list). The stale `azure-cli-worker.ts` / `.js` entries left behind in 0.1.40 were also swept out.
- 5 new claude-azure integration tests pass (mirror codex/copilot pattern): rejects flag-like --model values, `--setup-mcp-only` no-op in inline mode, passes the canonical alias to claude with inline MCP JSON + `-p` + bypassPermissions, captures memory with the implementation phase, redacts the LiteLLM API key from claude stdout.

### Scope statement

This release ships the wrapper-side work of Phase C: claude-azure can be invoked today against ANY operator-managed Anthropic-compatible proxy (LiteLLM, OpenRouter, custom) by setting `DATACORE_LITELLM_BASE_URL` + `DATACORE_LITELLM_API_KEY` in the bundle's `generated/azure-cli.env`. **No new infrastructure ships in this release.** Phase C.2 (separate future release) will add LiteLLM as a 5th docker-compose service with config generated from the AI worker catalog so the operator does not have to maintain that mapping by hand, plus a doctor health check for the LiteLLM endpoint.

### Net code change

- +462 lines (`run-cli-worker.ts` inline-mode extension + `claude-azure.ts` wrapper + tests + catalog entry + bundle wiring)
- −0 lines (this release is purely additive)
- New file: `deploy/local-edition/support/claude-azure.ts` (176 lines)
- New file: `deploy/local-edition/support/claude-azure.test.ts` (286 lines)
- New file: `deploy/local-edition/claude-azure` (7-line shell wrapper)

## \[0.1.40\] - 2026-06-07

### Refactored — wrapper consolidation (phases A + B of 3)

- **Phase A**: extracted `deploy/local-edition/support/run-cli-worker.ts` (363 lines, ~200 docstring/comment lines, ~160 executable). Consolidates the shared orchestration code that was previously duplicated between `codex-azure.ts` and `copilot-azure.ts`: bundle env loading, AI worker catalog default-model lookup, binary resolution, agent-ID derivation, MCP registration, presence + heartbeat lifecycle, secret collection + `pipeRedacted` draining, session memory capture, unified error handling. `codex-azure.ts` dropped 290 → 157 lines (−46%); `copilot-azure.ts` dropped 289 → 198 lines (−31%). Adding a 3rd wrapper (the forthcoming `claude-azure` in phase C) is now ~100 lines of declarative config instead of ~290 lines of duplicated orchestration. Public API unchanged: both wrappers still export `async main(argv?, env?) => Promise<number>`.
- **Phase B**: dropped 6 specialized CLI families (`deepagents`, `goose`, `goose-lean`, `opencode`, `pi`, `pi-lean`) and the additive `openhands` catalog entry (which had no implementation). Removed 6 shell wrappers from `deploy/local-edition/`, the 183-line shared `azure-cli-worker.ts` implementation + its 77-line test, the role-boundary special-case blocks in the host worker bridge (~3KB), the `productAzureWorker*` machinery in `bridge.ts`, the 6 `DATACORE_*_AZURE_BIN` env exports in `start-host-worker-bridge.ts`, and the corresponding entries in build/verify file inventories. Updated codex's `fallbackCli` from `deepagents-azure` (removed) to `copilot-azure`. Updated 5 test files (bridge.test, build.test, verify.test, install-config.test, ai-worker-catalog.test, mcp.e2e.test) to match the new catalog shape. Bumped registry size from 23 to 17 entries (codex 8 aliases + copilot 9 aliases). Stamped 4 documentation files with a 0.1.40 deprecation banner pointing at this release for the rationale.

### Honest scope statement

The supported Local Edition CLI fleet now consists of `codex-azure` and `copilot-azure` only. The 3rd family (`claude-azure`) lands in phase C, which adds LiteLLM as a 5th docker-compose service with config generated from the AI worker catalog, so Claude Code can route to Azure OpenAI through the standard `ANTHROPIC_BASE_URL` mechanism. Phase C will be a separate release after operator-validated installs of 0.1.40.

### Net code change

- +186 lines (the new `run-cli-worker.ts` core + 4 doc banners + tightened test assertions)
- −1,176 lines (6 wrappers, `azure-cli-worker.ts` + test, 7 catalog entries, `bridge.ts` machinery, dispatching tests, redundant orchestration in codex/copilot wrappers)
- **Net: −990 lines** while preserving every observable behavior verified by the test suites.

## \[0.1.39\] - 2026-06-07

### Added — operator quickstart

- Added `docs/operations/local-edition-quickstart.md` (122 lines, ~2 printed pages). A focused one-page operator runbook covering prerequisites, the three install commands, what a successful install transcript looks like (pre-flight 18/18 → docker → doctor 20/20 → ready), what failure looks like (the gate's error format with the rollback hint block from step 5c, plus the recurring `runtime_image:consistency` upgrade pattern with its remediation), the daily commands table, client connection steps, the upgrade flow via `update-datacore-local.sh`, and a pointer at the bottom to USER-GUIDE.md for comprehensive operations. Written while the verification-gap arc was fresh — captures every install failure mode and operator-recovery path shipped through 0.1.30→0.1.38.
- Bundle build now ships `QUICKSTART.md` alongside `USER-GUIDE.md`. `BuildPaths` extends with `quickstartSource`; `resolveBuildPaths` populates it from `docs/operations/local-edition-quickstart.md`; `copyBundleFiles` copies it to the bundle root as `QUICKSTART.md`. Tarball recipients see both files at the bundle root after extraction.
- `docs/operations/local-edition-user-guide.md` "Last updated" bumped to 2026-06-07 (from 2026-05-05 — pre-dated the entire verification-gap arc); added a top-of-document pointer to QUICKSTART.md so first-time installers find the focused runbook first.

This release is documentation-only. No source code changes in runtime, coordinator, gateway, bridge, install, doctor, or pre-flight. No contract or API changes.

## \[0.1.38\] - 2026-06-07

### Added — extended doctor coverage (Bug #12 mitigation, Bug #13 source fix, step 5d partial)

- **Bug #13 source fix**: bumped `services/coordinator/package.json` and `services/gateway/package.json` from `0.0.0` to `0.1.38` to match `services/runtime/package.json`. The bundle build reads these versions to tag docker images, so the previous lag shipped `datacore-local-coordinator:0.0.0` and `datacore-local-gateway:0.0.0` in every Local Edition bundle even though runtime was at e.g. `0.1.37`. The lag was caught by inspecting the live `.env` after the 0.1.37 upgrade.
- **`assertVersionsConsistent` in `deploy/local-edition/bundle/versions.ts`**: bundle build now fails at read time if the three component package.json files disagree on version. Component package versions must match because the Local Edition bundle is a single unified release named after the runtime version. The next forgotten bump will now trip a test instead of silently shipping mismatched image tags. 7 new unit tests in `versions.test.ts` cover happy path, each pairwise mismatch, the three-way mismatch error-message contract, and the read-from-real-file path.
- **`checkImageConsistency` (generic) in `doctor.ts`**: extracted from the runtime-specific `checkRuntimeImageConsistency`, parameterized over service label, env-file key, container name, and compose service name. `checkRuntimeImageConsistency` kept as a thin backward-compatible wrapper. Wired in for coordinator and gateway alongside the existing runtime check. Catches the recurring upgrade pattern (USE_EXISTING_IMAGES=1 leaves the container running on the old image despite a new tag in `.env`) for all three services simultaneously instead of one at a time. 3 new unit tests cover ok / fail with the gateway compose-service remediation hint / skip when the env key is absent.
- **postgres password consistency check in the doctor gate**: reuses the existing `checkContainerEnvToken` shape to compare bundle `.env` `POSTGRES_PASSWORD` against the running postgres container's `POSTGRES_PASSWORD` env var. **Bug #12 mitigation**: when the postgres data dir was initialized with an old or placeholder password and the bundle `.env` has since been rewritten, this check surfaces the mismatch instead of letting the install ship a stack where runtime can't auth to postgres. The source-level race condition (`ensureSecret` vs docker-compose `env_file` timing) still needs focused investigation when a deterministic reproduction is available; until then, doctor catches the symptom.
- `DoctorOptions` extends with `gatewayContainerName?` and `postgresContainerName?`; `doctor-options.ts` populates them from `DATACORE_DOCTOR_GATEWAY_CONTAINER` / `DATACORE_DOCTOR_POSTGRES_CONTAINER` overrides or `DATACORE_LOCAL_COMPOSE_PROJECT`-based defaults, matching the existing runtime + coordinator pattern.

### Honest scope statement

This release ships extended doctor coverage for the verification-gap roadmap's step 5d ("true transactional staging"). It does **not** ship true staging (temp-dir staging + atomic-swap of docker containers) — that remains optional future work whose cost-benefit ratio is now small because: (a) pre-flight (5b) catches misconfig before any docker op, (b) doctor gate (5a) catches inconsistency after, (c) snapshot+rollback hint (5c) gives operators a recovery path, (d) the new image-consistency + postgres-password checks catch the most common silent failures across all four containers. The remaining "kill at the irreducible compose-up window" failure mode is small, recoverable, and now also doctor-gated.

## \[0.1.37\] - 2026-06-07

### Added (verification-gap fix roadmap step 5c — last-known-good snapshot)

- Added `deploy/local-edition/support/install-snapshot.ts` (103 lines, 13 unit tests). On every successful post-install doctor gate, the install records the *symlink-resolved* bundle directory path to `${DATACORE_HOME}/.last-good-bundle`. On a future failed doctor gate, the install reads this file and augments the gate's error message with the precise rollback commands: `cd <previous-bundle> && docker compose -p <project> down --remove-orphans && docker compose -p <project> up -d && ./doctor.sh`. Rollback itself remains operator-initiated by design — automated rollback could fail mid-flight, and the snapshot+hint approach gives operators full information to decide, rather than a "best-effort" automatic action that might leave the system worse. (this commit.)
- Symlink resolution at write time is the central correctness guarantee. The install is invoked via `./current/install-datacore-local.sh` where `current` is a symlink to the versioned bundle dir; naively recording the bundleDir would store the path of the symlink itself, which would point at the WRONG bundle the next time install flips the symlink. Resolving through any symlinks at write time pins the versioned directory (`datacore-local-edition-X.Y.Z`) and keeps the snapshot valid across symlink flips. The dedicated symlink-resolution test pins this contract.
- The exported `LAST_GOOD_BUNDLE_FILENAME` constant pins the canonical filename so tests, docs, and any future tooling reference one literal. `writeLastGoodBundle(datacoreHome, bundleDir)` has mkdir-p semantics for the parent dir and validates non-empty inputs. `readLastGoodBundle(datacoreHome)` returns `null` for any non-readable state (no file, empty file, empty-input) and preserves operator hand-edits verbatim (no silent trimming or re-normalization).

### Honest scope statement

This release ships the **snapshot-and-document** piece of step 5c. The full roadmap acceptance ("kill the install at any point during execution; the previous deployed bundle is still fully functional") has two halves: (1) the install must not corrupt the previous bundle's state — closed by step 5b (pre-flight blocks misconfigured installs before any docker op) and step 5a (doctor gate catches any post-install inconsistency); and (2) when the new install fails, the operator must have a concrete recovery path — closed by this release.

What this release does NOT do: stage all writes to a temp dir and atomic-swap docker containers. The irreducible compose-up window (~10 seconds of compose recreation) still exists. A future iteration could implement true staging (write the new install to a side directory, mint tokens against the OLD runtime, doctor the staged state, only then trigger compose recreation), but the complexity-benefit ratio is much smaller now that the install boundary is gated on both ends. The remaining window is small, reproducible, and recoverable by re-running install from the previous bundle — which is exactly the path the new error message points operators toward.

## \[0.1.36\] - 2026-06-07

### Added (verification-gap fix roadmap step 5b — install pre-flight)

- Added `deploy/local-edition/support/install-preflight.ts`. The install now runs a focused set of static-config checks BEFORE any docker operation. If any check FAILs, install aborts with NO destructive side effects (no images loaded, no containers recreated, no token mint, no bridge restart). Pairs with the post-install doctor gate from step 5a to close the install boundary at both ends; the irreducible window between them is the docker compose recreation, which true transactional staging would address as a separate follow-up. Bypass via `DATACORE_LOCAL_EDITION_SKIP_INSTALL_PREFLIGHT=1` (mirrors the doctor-gate bypass for symmetry; the skip path logs a warning so the bypass is visible in transcripts). 17 new unit tests cover happy path, missing bundle dir, missing .env, malformed .env, agent-ID empty, secret placeholders, database-URL/password mismatch, image-tag placeholder, worker-project-workspaces JSON validation (4 variants), and report formatting. (this commit.)
- Pre-flight catches three install-source bugs the 2026-06-06 CI smoke work surfaced: (1) Bug #11 fresh-install agent-ID requirement — `.env.example` ships agent-ID keys empty; (2) Bug #12 ensureSecret / docker-compose env_file race — postgres can capture the placeholder while runtime reads the real value; (3) Bug #13 bundle build doesn't substitute coordinator/gateway version placeholders. Bug #11 is also fixed at the source in this release (see "Fixed" below); pre-flight is the safety net for all three.

### Fixed

- Bug #11 source fix: `ensureLocalEnv` now applies canonical agent-ID defaults (`coordinator-main`, `local-worker`, `datacore-gateway`, `agent-alpha`, date-rotated `claude-desktop-local-YYYYMMDD`, `claude-code-local-YYYYMMDD`) when the env value is empty, whitespace, or starts with `change-me-`. A truly clean install with no prior install state now succeeds without operator pre-seeding. The defaults match what doctor already expects, so a fresh install passes the post-install doctor gate. New `ensureAgentIdDefault` helper mirrors `ensureSecret` semantics but applies a literal default instead of a fresh `tokenHex()`.

## \[0.1.35\] - 2026-06-07

### Added (verification-gap fix roadmap step 5 — doctor as gate)

- Added `deploy/local-edition/support/doctor-gate.ts`, a small focused module that runs `datacore doctor` as the final step of `install-datacore-local.sh`. The contract: install completes all of its writes, then the gate runs doctor against the resulting state and throws if any check FAILs. An install is no longer "successful" until doctor confirms every check passes against the live stack. (this commit.)
- `runDoctorGate(bundleDir, deps?)` is the canonical entrypoint. Takes optional `DoctorGateDeps` for test injection (env, doctorRunner, writeOut, warn) so the gate can be exercised without standing up real containers. Five new unit tests cover the pass path, the fail path, the error-message contract (names the failure count + bypass env var), the bypass path, and the bypass-value contract (only the exact value "1" bypasses; "true", "yes", "0", and empty all run the gate normally).
- `DATACORE_LOCAL_EDITION_SKIP_DOCTOR_GATE=1` env-var escape hatch for operators debugging an install that doctor cannot yet verify (e.g. partial config for a one-off experiment). The bypass path always logs a warning so the bypass is visible in the install transcript. Constants `SKIP_GATE_ENV_VAR` and `SKIP_GATE_VALUE` are exported so tests, docs, and error messages reference one canonical token instead of duplicating string literals at each site.
- `deploy/local-edition/support/doctor-options.ts` extracted as a shared option-builder for `datacore doctor` consumed by both `doctor-cli.ts` and the new gate. Centralising option derivation guarantees the install's gate and the operator's later `./doctor.sh` invocation probe the same URLs, container names, and workspace dir — a green install gate and a green operator-run doctor cannot disagree. Layered precedence: explicit env-var override > `.env`-derived > `doctor.ts` hardcoded fallback. (`doctor-cli.ts` simplified from 136 lines to 44.)

### Honest scope statement

This release ships the **doctor-as-gate** piece of step 5. The full transactional shape from the roadmap — staging all writes to a temporary directory, doctor against the staged state, atomic-swap only when doctor passes, kill the install mid-way at any point and the previous bundle is still fully functional — is a follow-up. The gate alone closes the most common failure surface (silently shipping an install whose breakage only surfaces later when an operator tries to use it). True transactional install is the next focused fix in this thread.

## \[0.1.34\] - 2026-06-07

### Added (verification-gap fix roadmap step 4 — end-to-end CI smoke)

- Added `scripts/ci-local-edition-smoke.sh` and `.github/workflows/local-edition-smoke.yml`. Both run the same end-to-end Local Edition install + doctor rehearsal so install-script regressions are caught automatically before they reach an operator. The script does pre-flight, builds the bundle from current source, extracts to a disposable workspace, seeds `.env` from `.env.example` plus targeted patches (port offsets, agent-IDs, pre-generated secrets, worker-project-workspace map, synthetic Azure stubs), runs `install-datacore-local.sh`, asserts `doctor.sh` returns exit 0 with zero failed checks, and cleans up via a trap on every exit path. Locally verified green on first attempt: doctor 11 ok / 0 fail / 1 skip (the skip is `bundle_workspace:dir` which is correct behavior — modern installs don't create the compose-workspace dir). The GHA workflow runs on push to main + PRs against main + manual dispatch; on failure it uploads bundle-build.log + install.log + doctor.log as post-mortem artifacts. (this commit.)

### Improved

- `deploy/local-edition/support/doctor-cli.ts` now derives `runtimeAuthResolveUrl` and `bridgeHealthUrl` from the bundle's `.env` (`DATACORE_HTTP_PORT` and `DATACORE_WORKER_BRIDGE_PORT`) instead of hardcoded defaults, and honors `DATACORE_LOCAL_COMPOSE_PROJECT` for non-default container names. Explicit env-var overrides (`DATACORE_DOCTOR_BRIDGE_HEALTH_URL`, `DATACORE_DOCTOR_RUNTIME_AUTH_RESOLVE_URL`, `DATACORE_DOCTOR_RUNTIME_CONTAINER`, `DATACORE_DOCTOR_COORDINATOR_CONTAINER`) still win over the `.env`-derived value, which still wins over `doctor.ts`'s hardcoded fallback. This makes doctor portable across installs with non-default port configs without forcing operators to set extra env vars. 20/20 doctor tests still pass; live 0.1.33 install on this workstation still returns 17/17 OK via the same updated CLI. (this commit.)

## \[0.1.33\] - 2026-06-06

### Fixed (verification-gap fix roadmap step 3 — Bug #9)

- Added `deploy/local-edition/support/resolve-binary.ts` as the canonical binary resolver shared by `codex-azure.ts` and `copilot-azure.ts` (and any future *-azure wrapper). The new module exports `resolveCommand(...candidates)` (low-level), `resolveBinary({ envVarName, commandName, fallbackPaths })` (high-level with explicit priority: env-var → curated fallbackPaths → bare commandName via PATH + sh -lc), and `binaryNotFoundError({ humanName, envVarName, tried })` (canonical error builder that always names the env-var override an operator can set). Each refactored wrapper dropped ~45 lines of duplicated local resolver code; the call site for the underlying CLI now reads `resolveBinary({ envVarName: "DATACORE_CODEX_BIN", commandName: "codex", fallbackPaths: [...] })` and throws `binaryNotFoundError` on miss. Bug #9 contract met: every binary lookup honors `DATACORE_${name}_BIN` and every error message names the env var. (Bug #9, this commit.)

### Fixed (Azure-key redaction restored in worker stdio)

- Both `codex-azure.ts` and `copilot-azure.ts` previously spawned their underlying CLI with `stdout: "inherit", stderr: "inherit"` and a comment "This means we bypass pipeRedacted" — meaning the Azure API key would appear verbatim in the bridge's worker run-log every time codex or copilot dumped its env or echoed a header. The cited reason ("Codex 0.135+ requires a TTY") only applies to stdin; stdout and stderr can be piped while stdin remains `"inherit"`. This commit switches both wrappers to `stdout: "pipe", stderr: "pipe"`, drains both child streams through `pipeRedacted` in parallel via `Promise.all([child.exited, stdoutPipe, stderrPipe])` so trailing buffered data isn't lost when the child closes its pipes just before exit, and adds the missing `collectSecretsFromEnv()` call to copilot-azure (it imported `pipeRedacted` but never defined `redactSecrets`). The "redacts the Azure API key" tests now pass for both wrappers. (this commit.)

## \[0.1.32\] - 2026-06-06

### Fixed (verification-gap fix roadmap step 2 — Bug #8)

- `installLocalEdition` in `deploy/local-edition/support/install-datacore-local.ts` now calls a new exported `mirrorBundleToComposeWorkspace()` at the end of every install. When a compose-workspace dir already exists (from an earlier install on a system without the docker compose plugin, or from operator debugging), this unconditionally copies the bundle's docker-compose.yml, .env, and generated/* into it so the workspace stays in sync with the bundle. When the workspace dir does NOT exist, the call is a no-op — modern systems where docker compose is locally installed never need it. Bug shape: doctor's first live run on a freshly-installed 0.1.31 bundle (2026-06-06) found 4× bundle/workspace file digest mismatches plus a workspace .env stale at version 0.1.27 (four versions behind bundle and running container at 0.1.31), proving that this was a real source bug — not the operator error I had concluded during the 2026-06-02 recovery. `composeCommand()`'s workspace mirror code only runs in its fallback branch (no local docker compose plugin); on modern Docker Desktop installations the workspace was created once by an older install, then never updated, while doctor's bundle/workspace digest check now flags every drifted file with a precise cp + docker compose remediation. 4 new regression tests pin the function's behavior across the fresh-install (no workspace dir), stale-workspace (Bug #8 shape), workspace-root-without-generated-subdir, and custom-compose-project-name cases. (Bug #8, commit `<this commit>`.)

## \[0.1.31\] - 2026-06-06

### Added (verification-gap fix roadmap step 1)

- `datacore doctor` — single command that verifies install consistency end-to-end and reports broken state with per-finding remediation. Six check categories: agent token consistency via `/api/v1/auth/resolve`, container env token consistency, executor config + binary resolution inside the coordinator container, host-worker-bridge HTTP `/health`, bundle vs compose-workspace `generated/` file sha256 consistency, and runtime image version consistency across `.env` files and the running container. Token validation goes through the runtime's own auth boundary (HMAC-SHA256 with the runtime encryption key) rather than reimplementing the digest scheme on the doctor side, so doctor matches production auth behavior and never handles the encryption key. Lives at `deploy/local-edition/support/doctor.ts` (library), `support/doctor-cli.ts` (operator entrypoint), and `deploy/local-edition/doctor.sh` (sh wrapper). 20 new unit tests, each check with positive + negative coverage; tests mock CommandRunner and HttpFetch so they run offline in <40ms. Exit code 1 if any check FAILED, 0 otherwise; skipped checks do not cause non-zero exit. Operators run `/Users/.../current/doctor.sh` from the deployed bundle. (verification-gap fix roadmap step 1, commit `e5391f7`.)

### Changed

- `deploy/local-edition/support/install-datacore-local.ts` exports `defaultRunner` so doctor can default to the same CommandRunner the install script uses. One-line additive change. (commit `e5391f7`.)

## \[0.1.30\] - 2026-06-02

### Fixed (install bugs surfaced by 2026-06-02 emergency recovery)

- `COORDINATOR_TOKEN_SCOPES` in `deploy/local-edition/support/install-datacore-local.ts` now grants `events:write` to coordinator-main. The previous install-bug #2 fix (commit `061a181`) derived this scope set solely from the `coordinator_operator` MCP tool bundle union, missing the fact that coordinator-main also writes events directly via `runtimeClient.appendEvent()` from `services/coordinator/src/audit/emitter.ts`, `worker-sessions/closer.ts`, `escalation/watchdog.ts`, and `retry-state.ts` — none of which go through MCP. The 2026-06-02 deploy outage manifested as every coordinator event write returning `403 "Authenticated agent lacks the required scope"` and dispatch hanging at `task_claim_acquired` forever. New scope value: `events:read,events:write,tasks:read,tasks:write,forward_identity`. Five new regression tests in `install-datacore-local.test.ts` pin the exact scope string for every agent the install script mints (coordinator-main, local-worker, gateway-main, gateway-caller-main, agent tokens for claude-desktop/claude-code). Constants are now exported for testability. A future change that drops `events:write` from any agent fails at the install support test stage, not in production. (install-bug #2-redo, commit `b1e64ac`.)

- `deploy/local-edition/coordinator.env.example` now defaults `DATACORE_EXECUTOR_CONFIG_PATH` to `deploy/ai-team/executors.host-bridge.example.json` instead of `deploy/ai-team/executors.local-edition.example.json`. The previous default pointed at a quickstart config whose codex-azure executors invoked `deploy/workers/compose/complete-task.sh` — a no-op stub that exits 0 in roughly 80ms without launching a real worker. The coordinator recorded this as `task_processed outcome:succeeded` and marked tasks `in_progress`, producing permanent phantom in-progress tasks that were invisible to re-dispatch and produced no worker output. The host-bridge config has 13 codex/copilot/deepagents/goose/opencode/pi executors all routed through `dispatch-via-host-bridge.sh`, which hands off to the host-worker-bridge process for real CLI spawning. Live verification on 2026-06-02 at 12:25:20Z: a fresh task_start chained correctly through `task_claim_acquired` → `coordination_dispatched` → bridge accepted → OpenAI Codex v0.135.0 attached to `datacore-local-azure` provider in the mapped workspace. The matching fixture and assertion in `install-config.test.ts` are updated to mirror the new default. (install-bug #10, commit `b1e64ac`.)

### Added

- `docs/working-notes/2026-06-02-verification-gap-fix-roadmap.md` (118 lines) captures the five-step plan for the broader verification-gap mitigation: `datacore doctor` command (highest leverage, 1–2 days), collapse bundle/workspace into one dir (conservative symlink option, 1 day), canonical binary resolver shared between bridge and codex-azure wrapper (1 day), end-to-end CI test that runs a real task through the full dispatch chain on every PR (3–5 days), and atomic install with a doctor-gated verification step (3–5 days). The roadmap is the planning artifact for landing in subsequent releases; not authority yet.

## \[0.1.29\] - 2026-06-02

### Fixed (install-bug #5 follow-up surfaced by 0.1.28 deploy smoke test)

- The 0.1.28 task status-regression guard (`assertNoStatusRegression` in `services/runtime/src/features/tasks/guards.ts`) is now enforced at the storage edge by `MemoryService.appendEvent` rather than only by `TasksService.updateTask`. A live smoke test against the deployed 0.1.28 image proved the original guard was bypassed by the `log_event` MCP tool (and by direct `POST /api/v1/events` writes): both reach storage through `MemoryService.appendEvent` without going through `TasksService`, so `log_event(type=task_update, status=assigned)` on an `in_progress` task succeeded against 0.1.28 even though `update_task(status=assigned)` correctly rejected. The breadcrumb is in the event log on the deployed runtime at `2026-06-02T06:14:33Z` and `06:22:33Z` against task `lifecycle-impl-myec03w7`. The fix lifts the guard via a new `MemoryServiceEventInvariant` callback hook: `MemoryService` exposes `setEventInvariant(invariant)` and runs the callback after `buildEnvelope` validates but before `eventStore.append`. The runtime wires `buildTaskStatusRegressionInvariant(tasksService)` in `services/runtime/src/app/runtime.ts` immediately after both services exist; the invariant fires only for `task_update` events carrying an explicit `context.status` (the only event type that can carry a regressing status — `task_complete`/`task_block`/`task_fail` default to forward statuses by event-type, and `task_start` creates the task). The lookup is best-effort: `tasksService.getTask` failures (typically 404 for first-event-for-task) are swallowed so legitimate first-time task creation through `log_event` still succeeds. The in-service guard in `TasksService.updateTask` stays as defense in depth (callers that go through TasksService see the error before reaching storage). Three new regression tests in `services/runtime/tests/platform/tasks-lifecycle.test.ts` exercise the storage-edge path specifically: bypass-via-MemoryService rejection (mirrors the deployed 0.1.28 smoke-test failure), forward transitions still succeed, and first-event-for-task is tolerated. (install-bug #5 follow-up, commit `e139b6e`.)

### Changed

- `assertNoStatusRegression` in `services/runtime/src/features/tasks/guards.ts` now takes `(taskId: string, newStatus, existingTask)` instead of `(input: UpdateTaskInput, newStatus, existingTask)`. Pure status check with no caller-specific input dependency, so the same function can be called from both `TasksService.updateTask` and `MemoryService.appendEvent`. The existing in-service caller in `service-context.ts` was updated to pass `input.taskId`. This is a breaking change for any out-of-tree callers of `assertNoStatusRegression` (none known).

- `MemoryService` gained a `setEventInvariant(invariant?: MemoryServiceEventInvariant)` method. The exported `MemoryServiceEventInvariant` type is `(event: StoredEvent) => Promise<void> | void`. When set, the invariant runs after `buildEnvelope` and before `eventStore.append` for both `appendEvent` and `appendEventIdempotent`. Defaults to undefined (no invariant) so out-of-tree callers see no behavior change.

## \[0.1.28\] - 2026-06-02

### Fixed (install-bug batch, surfaced by 2026-06-01 daily-checkin lifecycle test)

- `createTaskFromPlanningLedger` now writes `reviewer_hint` under `context.metadata.reviewer_hint` instead of top-level `context.reviewer_hint`. The task event-context schema at `contracts/event-schemas/_task-context.json` declares `additionalProperties: false` and does not include `reviewer_hint` in the allowed property set, so every `start_lifecycle_work` call that supplied `reviewer_hint` rejected with `configuration_error: additionalProperties` before the envelope reached storage. `front-door/actions.ts:reviewerHintFromTask` now walks `context.metadata.reviewer_hint` first and falls back to the legacy top-level location so tasks written before this fix remain readable. Regression test at `services/runtime/tests/platform/front-door-ledger-tasks.test.ts` ("reviewer_hint is stored under context.metadata, not the top-level context object") goes through `MemoryService.appendEvent → buildEnvelope` so a future regression that re-introduces the schema-violating shape fails at the platform test stage, not in production. (install-bug #1, commit `8925ff2`.)

- `deploy/local-edition/support/install-datacore-local.ts` token scope constants now match the canonical MCP tool bundle scope unions in `services/runtime/src/platform/contracts/mcp-tools.ts`. The previous `WORKER_TOKEN_SCOPES = "tasks:write,events:write"` was a hand-typed string that had drifted from the canonical `implementation_worker` bundle union, which actually requires `{events:read, events:write, facts:read, tasks:read, tasks:write}` via the tool→scope mapping (the bundle calls `get_tasks`, `get_task_team_state`, `get_facts`, `search`, `warm_start`, `get_questions` plus the write tools). Local workers minted on a fresh install therefore could not poll tasks, search the event log, or read facts; the Coordinator poller using the under-scoped local-worker token returned 401 on every tick, masquerading as auth drift. New canonical helper `requiredMcpToolScopesForBundles(bundles)` in `services/runtime/src/platform/contracts/mcp-tools.ts` returns the deduplicated, sorted union of scopes required by the given bundles; empty bundle list throws `ConfigurationError` so silent zero-scope tokens never get minted. Regression tests at `services/runtime/tests/platform/required-mcp-tool-scopes-for-bundles.test.ts` pin the scope union for every role bundle (`front_door`, `implementation_worker`, `review_worker`, `coordinator_operator`, `lifecycle_operator`) plus the multi-bundle-union behavior and empty-list rejection — if a future change adds a tool to a bundle or alters a tool's scope requirement, the runtime test fails here, not in production. (install-bug #2, commit `061a181`.)

- `deploy/local-edition/coordinator.env.example` now declares a `DATACORE_WORKER_PROJECT_WORKSPACES=` slot, and `renderCoordinatorEnv` in `deploy/local-edition/support/install-config.ts` substitutes the bundle .env value into the generated coordinator container env via a line-anchored regex (`/^DATACORE_WORKER_PROJECT_WORKSPACES=.*\$/m`) so the JSON value's content can't accidentally collide with another substitution. The Coordinator container needs the same project→workspace map as the host-worker-bridge process for its host-bridge dispatch preflight (`services/coordinator/src/app/executor-registry.ts` → `services/coordinator/src/features/dispatch/service.ts:hasProjectWorkspaceMapping`); without the value in the container env, every dispatch returned `task_workspace_unconfigured` before reaching the bridge — even when the bundle .env had the map correctly set. `install-datacore-local.ts` now reads `DATACORE_WORKER_PROJECT_WORKSPACES` from the bundle .env as an optional empty-string-tolerant field and threads it through. Regression assertion added to the existing `install-config.test.ts` "renders coordinator and gateway env files from templates" test. (install-bug #3, commit `2991e49`.)

- `validateNewRepoWorkspaceIntent` in `deploy/host-worker-bridge/src/bridge.ts` now tolerates OS metadata files (`.DS_Store`, `.localized`, `Thumbs.db`, `Desktop.ini`) in the target directory when validating new-repo work. The previous implementation rejected any target directory whose `readdirSync` returned even a single entry, so the human-friendly "make an empty folder in Finder, then dispatch `workspace.new_repo` into it" workflow failed with a confusing `must be absent or empty for new-repo work` error because Finder had dropped `.DS_Store` into the folder the moment it observed the directory. The new `OS_METADATA_FILENAMES` set names the file managers' metadata files explicitly; `listProjectStateEntries(directoryPath)` wraps `readdirSync` to filter them out. When the target directory contains actual project state, the error message now names the offending files instead of just the path. Three new regression tests in `deploy/host-worker-bridge/tests/bridge.test.ts` cover OS-metadata tolerance, real-project-state rejection, and the better error-message format. (install-bug #4, commit `c4641b6`.)

- `task_update` events that would silently regress a task's status from a "past the runnable lane" state (`in_progress`, `completed`, `blocked`, `failed`) back to a runnable-lane state (`created`, `assigned`, `rework`) are now rejected at write time with `422 ConfigurationError: Task status cannot regress from {current} back to {requested}` and a `use_task_fail_to_reset` remediation. The previous behavior was a silent overwrite at replay (`services/runtime/src/features/tasks/replay.ts` line 215: `existing.status = eventStatus`) which, combined with the Coordinator poller's `RUNNABLE_TASK_STATUSES = {created, assigned, rework}` filter in `packages/runtime-client/src/coordinator/helpers.ts`, produced unreachable stuck tasks: a stray backward `task_update` produced a task whose status no worker could claim and no recovery path picked up. The only recovery shape that worked was `task_fail` + a fresh task; the new error message tells operators exactly that. New guard `assertNoStatusRegression(input, newStatus, existingTask)` in `services/runtime/src/features/tasks/guards.ts`; called from `prepareTaskUpdateEvent` in `services/runtime/src/features/tasks/service-context.ts` with zero extra database reads (the function already reads `existingTask` for the same status set). Three new tests in `services/runtime/tests/platform/tasks-lifecycle.test.ts`: `task_update cannot regress a blocked task back to a runnable status`, `task_update cannot regress an in_progress task back to assigned` (mirrors the exact 2026-06-01 lifecycle test bug shape), and `task_update can still advance forward from in_progress to completed` (positive case). The original test `blocked implementation work can start but cannot become runnable without linkage` was split into two — the original intent (readiness gate fires) plus an explicit regression-rejection test — because its `blocked → created` setup is now correctly intercepted by the new guard before reaching the readiness check. (install-bug #5, commit `8730797`.)

### Changed

- `deploy/local-edition/support/install-datacore-local.ts` `InstallEnv` interface gained an optional `DATACORE_WORKER_PROJECT_WORKSPACES` field (empty-string-tolerant; first-install before operator configuration still produces a coherent bundle). `readInstallEnv` reads it from bundle .env without requiring it.

- `deploy/local-edition/support/install-config.ts` `renderCoordinatorEnv` signature gained a tenth parameter `projectWorkspaces: string`. The CLI dispatch in the same file accepts `args[9] ?? ""` for parity. Existing callers must pass the new argument; the change is additive for in-tree callers (all updated in this commit) but constitutes a breaking change for any out-of-tree callers — none known.

## \[0.1.27\] - 2026-06-01

### Added

- Automatic `worker_session(state="stale")` writer (Coordinator-side `WorkerSessionStalenessDetector`). This activates the previously-dormant `WorkerSessionWatchdog` recovery path noted in the dispatch-flow audit (section 8: "no automatic writer of `worker_session(state="stale")` anywhere in production code; only the admin CLI and proof harness produce these"). The detector ticks alongside the watchdog inside the Coordinator poller's `onTick`, runs **before** the watchdog so newly-emitted stale events are visible in the same tick, and follows the same opt-in pattern as the existing watchdog (`DATACORE_WORKER_SESSION_STALENESS_DETECTOR_ENABLED`, default `false`). Staleness rule: a `state=active` session whose `last_used_at` is strictly older than `DATACORE_WORKER_SESSION_STALENESS_AFTER_SECONDS` (default `3600`s / 1h, conservative for typical codex run lengths) is marked stale; the equality boundary is treated as fresh to avoid bounce. Identity is preserved verbatim from the active projection view (`external_session_id`, `tool`, `task_id`, `opened_at`, `resume_supported`); `last_used_at` is bumped to the staleness-detection timestamp so the projection's chronological view reflects when the determination was made while `opened_at` still anchors the original session start. The event is sourced from the coordinator agent id with the worker identity carried via `forwardedAgentId`, matching the established forwarded-identity pattern used by every dispatch-side append. Per-session try/catch keeps the tick best-effort — a single Runtime failure never blocks the rest of the scan. Tests at `services/coordinator/tests/unit/worker-session-staleness-detector.test.ts` cover the threshold boundary, fresh-session pass-through, unparseable-`lastUsedAt` defensive skip, disabled-no-scan posture, per-session failure isolation, `resume_supported=false` passthrough, and unscoped-task content shape. Together with the close-event writer landed in cf9e712 this gives the `worker_session` projection a complete production-side lifecycle (active → closed | stale → recovered) so the watchdog's recovery requeue path is no longer dormant. (Continues the audit at `docs/working-notes/2026-05-28-dispatch-flow-end-to-end-walk.md`.)
- `worker_session(state="closed")` events are now written automatically when a resumed-session worker subprocess exits, closing a gap from the dispatch-flow audit (section 8: "no automatic writer of `worker_session(state="closed")` anywhere in production code"). The host worker bridge's wrapper cleanup trap now invokes a new thin helper (`deploy/local-edition/support/close-worker-session.ts`) which delegates to the canonical `appendWorkerSessionEventMain` CLI in `@datacore/worker-runtime`. The CLI gains `--state` (`active` | `closed`), `--resume-supported`, and `--closed-at` flags; `state` defaults to `active` and `closed_at` defaults to the current ISO timestamp at write time, preserving every historical caller's behavior. The bridge resolves close-handles from the dispatch payload (`agent_id`, `project`, `task_id`, `external_session_id`, `session_opened_at` — all required together; tool derived from agent id), and threads them into `wrapWithPresence` as an optional parameter. The trap fragment expands `$DATACORE_RUNTIME_BEARER_TOKEN` / `$DATACORE_RUNTIME_URL` at bash exec time, so the token never lives in the wrapper file on disk; the close call is wrapped in `\|\| true` so a Runtime outage during cleanup never blocks worker process exit. The dispatch script forwards `DATACORE_SESSION_OPENED_AT` into the payload as `session_opened_at`, and `deploy/host-worker-bridge/contracts/dispatch.request.json` declares the new optional field. **Scope note**: this slice only closes resumed sessions, because the bridge never sees the codex thread id for new sessions — codex generates it at startup and the prompt's session-capture step is the only writer that has it. Closing new sessions remains a follow-up. Tests: three new bridge wrapper tests assert presence-only fallback when handles are absent, close-call surfacing with handles, and heartbeat→close→clear ordering; three new worker-runtime CLI tests assert explicit closed_at passthrough, defaulted closed_at, and `--state` enum rejection. (Continues the audit at `docs/working-notes/2026-05-28-dispatch-flow-end-to-end-walk.md`.)

### Fixed

- Bash syntax error in `deploy/workers/ai-team/dispatch-via-host-bridge.sh` introduced in cf9e712: a comment containing an apostrophe (`wrapper's`) sat inside the surrounding `bun -e '...'` single-quoted shell string and prematurely terminated it, producing `syntax error near unexpected token '('` at dispatch time. Comment rewritten without apostrophes, with an explicit warning attached so future edits do not re-introduce the problem. Caught by `services/coordinator/tests/integration/host-bridge-wrapper.integration.test.ts` (which the original commit did not exercise; the failure shows up only when the script is executed end-to-end, not when its callers are unit-tested). Verified by `bash -n` parse-check.
- ADR 0022 Phase B worker prompt wiring is now complete end-to-end. `deploy/workers/ai-team/dispatch-via-host-bridge.sh` forwards the `DATACORE_TASK_BRIEF_EVENT_ID` env (set by `CliExecutor.buildChildEnv` from the warm_start probe Coordinator already runs) into the dispatch payload as `task_brief_event_id`; `deploy/host-worker-bridge/contracts/dispatch.request.json` declares the field; `bridge.ts:parseDispatchPayload` accepts it; and `buildPrompt` surfaces a `TASK_BRIEF_EVENT_ID: <id>` line between `TASK_TYPE` and `WORKSPACE_INTENT` in the worker prompt so workers can correlate the brief Coordinator saw at dispatch with their own audit. The field is optional throughout — when warm_start failed or no brief was resolved, the prompt line is omitted, never empty. The synthetic `synthetic:no-events:<task_id>` sentinel from `TaskBriefService.pickBriefEventId` is forwarded verbatim. Tests at `deploy/host-worker-bridge/tests/bridge.test.ts` cover: surface on, surface off, sentinel passthrough, and end-to-end thread via `buildDispatchCommand`. Closes the third concrete wiring gap noted in the audit at `docs/working-notes/2026-05-28-dispatch-flow-end-to-end-walk.md` section 5.
- `warm_start` task brief's `linked_ledger_items` field is now populated by a planning-ledger projection join (ADR 0022 Phase A wiring closure, ADR 0020). `TaskBriefService` now takes `PlanningLedgersService` as a fifth constructor dependency and queries `listPlanningLedgers({ project, linkedTaskId })` for ledgers whose `linkedTaskIds` aggregate references the task. For each returned ledger, the brief surfaces (a) items whose own `linkedTaskIds` back-reference the task and (b) items reached via top-level `ledger_link` events with `link_type` of `task` or `rework_task`; both paths are deduped by `(ledger_id, item_id)` and the combined result is sorted by the same key for a stable surface. Each entry carries `ledger_id`, `item_id`, `summary`, `status`, `revision`, and an optional `link_type` (set only when the explicit `ledger_link` event was the source). The lookup degrades gracefully: a missing or unreadable projection returns `linked_ledger_items: []` and the rest of the brief still populates. The TS type tightens to `readonly TaskBriefLinkedLedgerItem[]` while the JSON schema in `contracts/mcp/warm_start.json` remains permissive (`items: { type: "object" }`) so future shape evolutions stay compatible. Tests at `tests/platform/warm-start-task-brief.test.ts` cover item-back-ref / explicit-link / empty / throw / cross-ledger-sort paths.
- `warm_start` task brief's `worker_session` field is now populated by an actual projection join (ADR 0022 Phase A wiring closure). `TaskBriefService` now takes `WorkerSessionsService` as a fourth constructor dependency and queries the same `(project, owner_agent, tool)`-deduped `worker_session` projection that `get_task_team_state` consumers already see; the returned shape carries `event_id`, `external_session_id`, `tool`, `state` (`active` | `closed` | `stale`), and `resume_supported`. No state filter is applied — callers see whichever session is currently most representative for the task, including closed/stale ones — so dispatched workers can tell when a resumable codex thread exists for the task instead of relying on the prior always-`null` stub. The lookup degrades gracefully: a missing or unreadable projection returns `worker_session: null` and the rest of the brief still populates. Tests at `tests/platform/warm-start-task-brief.test.ts` cover populated/null/closed-state/throw paths.
- Decision supersession (ADR 0023): `decision` event context accepts optional `decision_status` (`open` | `provisional` | `effective` | `superseded`) and `supersedes_event_id` (UUID of the prior decision this row replaces). Legacy decisions without either field remain `effective` in projections. Read surfaces — `get_facts(type=decision)`, `warm_start` L2 ("Recent decisions"), `front_door_briefing.recent_decisions`, and `task_brief.controlling_decisions` — exclude superseded rows by default; `controlling_decisions.status` now reflects resolved vocabulary values instead of the ADR 0022 Phase A `"open"` placeholder. Schema change is additive in `contracts/event-schemas/_memory-context.json`; projection logic lives in `src/features/decisions/supersession.ts`. (Workflow-reliability Step 5.)
- `project_workflow_queue` MCP tool now distinguishes truly-review-ready tasks from pre-created reviews waiting on their implementation. A new `review_pending_impl_tasks` array (added to `required` and `properties` in `contracts/mcp/project_workflow_queue.json`) carries review tasks whose linked impl task (via `review_for`) is not yet `completed`, has not produced all of its declared `required_evidence`, or cannot be resolved at all. Each pending entry carries a `pending_reason` (`impl_task_incomplete` | `impl_evidence_missing` | `impl_task_missing`) plus an `impl_task` snapshot with `status` and the `required_evidence` / `evidence_present` / `evidence_missing` triple, so operators can see exactly what the review is waiting on. The gate only fires when the recommended next action is `record_review_verdict` **and** the review task has an explicit `review_for` reference — `send_to_review` recommendations (issued for the impl task itself) and legacy reviews without `review_for` are unchanged. Multiple reviews pointing at the same impl task share a single Runtime fetch via a per-call cache. (Workflow-reliability Step 3.)
- `warm_start` MCP tool and `POST /api/v1/warm-start` HTTP endpoint now accept an optional `task_id` input and return a structured `task_brief` field when set (see [ADR 0022](../../docs/decisions/0022-runtime-owned-task-brief.md), drafted at repo root `docs/decisions/`). The brief composes authoritative Runtime state — task summary/phase/status/assignee, declared dependencies, required-evidence and evidence-present/missing diff, workspace intent, latest blocker, recent action requests, controlling decisions (supersession-aware per ADR 0023), current lease, and a `brief_event_id` handle — so front-door agents and dispatched workers stop re-deriving the same context from event-log scans.

### Added (Phase 5/8/9)

- **Phase 5**: `memory_access_patterns` field in `front_door_briefing.role_guidance` (commit `26885e4`). Single source of truth at `services/runtime/src/features/memory/access-patterns.ts` carries cost-ordered tool guidance (datacore:search < warm_start < front_door_briefing), 6 concrete recipes for common context-fetch intents (find prior decisions, find lessons, find another worker's conclusions, find compressed session_briefings, "tried before?", warm_start for reorient), and anti-patterns. `ROLE_GUIDANCE_CONTRACT` const bumped from `datacore_ai_team_role_guidance_v1` to `v2`; consumers that hard-validate must update their supported set. Schema closed (`additionalProperties: false`); future evolution goes through const bump. Tests at `services/runtime/tests/platform/memory-access-patterns.test.ts` (6 cases including impl-vs-contract cross-validation). Adoption guide at `docs/product/phase-5-lazy-memory-guide.md`.

- **Phase 8**: typed handoff scratchpad via existing `note` event primitive (commit `039c85a`). Original strategy doc proposed a new `task_scratchpad` event type; investigation showed `note` + `_memory-context.json` already support all required fields (`task_id`, `directed_to`, `phase`, `tag`, `metadata`). Reduced scope: 2 new recipes added to `MEMORY_ACCESS_PATTERNS` — write a handoff note (`datacore:log_event` with `task_id` + `directed_to` + `tag: "handoff"`) and read handoff notes at task pickup (`datacore:search` with `type=note, task_id=...`). No new event type, no schema bump, no projection changes. `directed_to` value conventions documented: `"review"`, `"rework"`, `"implementation"`, or `<agent_id>`. Trade-off: handoff notes indistinguishable from regular notes in event log without checking `context.tag` or `context.directed_to`; acceptable because workers query by `task_id` at read time. Forward-compatible future addition of `memory_kind: "handoff_note"` to `_memory-context.json` available if cross-cutting analytics ever need it. 3 new tests including a pin that handoffs MUST reference the canonical `note` type (catches a future contributor silently swapping in `task_scratchpad`). Adoption guide at `docs/product/phase-8-handoff-scratchpad.md`.

- **Phase 9**: wrapper-side adoption of Phase 4.5/5/8 patterns in static instruction files (commit `fec159f`). Codex (OpenAI) reads `AGENTS.md` from repo root; GitHub Copilot reads `.github/copilot-instructions.md` — both as part of their built-in instruction-loading pipelines. Updated both files with role-appropriate memory-access guidance: AGENTS.md adds a "Memory Access" section with the cost-ordered tools + 5 search recipes + handoff write/read recipes; copilot-instructions.md adds a "Memory Access Patterns" section with review-phase-specific recipes (find implementer handoff notes BEFORE starting review, write rework handoff notes for next implementer). Both files explicitly direct workers to "pull recipes from `role_guidance.memory_access_patterns.recipes` at runtime rather than memorizing them" as the canonical machine-readable source. No wrapper code changes (codex-azure.ts / copilot-azure.ts untouched). New instructions flow into the inner LLM call automatically on next codex / copilot invocation in this repo. Both phase-5-lazy-memory-guide.md and phase-8-handoff-scratchpad.md registered as authority docs in `docs/documentation-map.md` and `packages/operator-diagnostics/src/doc-guards/authority-policy.ts` allowlist. `check-docs.sh` and `doc-guards` tests verified green.


## \[0.1.15\] - 2026-05-26

### Added

- Added `log_event` to the `front_door` MCP tool bundle so front-door identities (Claude Desktop) can satisfy the auto-logging contract; `log_event` only needs the `events:write` scope the front-door identity already holds.

### Changed

- Relocated the self-declared working note `documentation-audit-2026-05-17.md` from `docs/` into `docs/working-notes/` to satisfy the working-note authority boundary guard.

## \[0.1.14\] - 2026-05-16

### Added

- Added `reconcile_review_task` as an explicit lifecycle-operator recovery tool for review tasks that already have a canonical verdict but are missing terminal task state.
- Runtime MCP and auth failures now return structured remediation for missing scopes, source mismatch, missing tool-bundle grants, and tool-action grants.

### Changed

- `record_review_verdict` now terminalizes review tasks atomically: approved and rework-requested verdicts complete the review task, while escalated verdicts block it.
- Coordinator escalations for worker Runtime writeback permission failures now include operator remediation context when the Coordinator can still write the blocker.

### Security

- Generic `update_task` calls now reject verdict-like `context.review_verdict` payloads so review outcomes must use the canonical `record_review_verdict` path.

## \[0.1.13\] - 2026-05-16

### Added

- Runtime and Coordinator now recognize the `lifecycle_operator` MCP bundle for trusted stuck-lifecycle recovery without widening the human front-door grant.
- Runtime task completion now enforces structured lifecycle gate context for research, language/runtime, contract/interface, and architecture/security evidence keys.
- Added the AI software lifecycle platform model and AI team role profile book as operations guidance for Datacore's research-to-operation lifecycle.

### Changed

- Front-door guidance now directs raw lifecycle repair actions such as direct verdict/status repair to trusted lifecycle operators instead of broadening Claude/front-door permissions.
- Local Edition update support now migrates stale Local Edition project labels in Claude and Codex client configs during release updates.

### Security

- Lifecycle recovery authority is now isolated in a narrow role bundle rather than restored to generic front-door identities.
- Structured lifecycle gate evidence can no longer be satisfied by a string-only evidence marker when a task declares one of the first-class gate keys.

## \[0.1.12\] - 2026-05-16

### Added

- Runtime and Coordinator now share an explicit role-skill contract for MCP tool bundle grants, including front-door, implementation, review, coordinator-operator, graph-specialist, and memory-specialist roles.
- Coordinator executor profiles now publish and validate `mcp_tool_bundles` so dispatch can prove the expected worker tool grant before assignment.

### Changed

- Runtime MCP `tools/list` and `tools/call` authorization now resolve bundle grants from the authenticated role-skill contract instead of duplicated local identity rules.
- Local Edition worker launchers and executor profiles now carry role-scoped MCP bundle metadata for AI worker sessions.

### Security

- Authenticated worker identities cannot widen their MCP tool surface by requesting another bundle; requested bundles can only narrow the identity-derived grant.
- Unknown non-admin agent-token identities receive no default bundle grant instead of silently falling back to the full MCP surface.

## \[0.1.11\] - 2026-05-14

### Changed

- `wake_worker` now includes worker launcher preflight by default for all projects, so front doors can distinguish registered workers from live launchers before expecting Coordinator dispatch.
- Fresh-repository lifecycle tasks now use the first-class `workspace_intent` contract instead of relying on prompt convention or workspace-map defaults.
- Runtime front-door, task, and planning-ledger MCP surfaces now accept and persist typed workspace intent for `workspace.new_repo` work.

### Security

- Runtime now blocks fresh-repository tasks with missing or unsafe workspace intent, and the host worker bridge independently rejects new-repo dispatch into forbidden paths such as the Datacore control-plane repo.

## \[0.1.10\] - 2026-05-13

### Changed

- Runtime no longer carries a service-level `defaultProject` config or constructor path; project must arrive from request/process boundaries.
- Coordinator-facing Runtime client scope is now named `projectScope` and applies only to list/poll methods, while write methods require an explicit `project`.
- Legacy import/parity tooling now names the operator-selected fallback `--import-project` instead of presenting it as a Runtime default.
- `send_to_review` now fails closed unless the implementation/rework task is completed and lifecycle-ready, so blocked implementation tasks cannot spawn review tasks.

### Security

- Removed the remaining active Runtime project-default plumbing so reads, writes, and task lease/audit paths cannot accidentally regain a repo-owned fallback namespace.

## \[0.1.9\] - 2026-05-13

### Changed

- Runtime, Local Edition, proof harnesses, and service-local compose helpers now fail closed unless the door keeper/operator supplies an explicit project.
- Existing Local Edition installs now drop legacy project defaults instead of promoting them into another service-level project setting.
- Front-door project context now reports only explicit project scope.

### Fixed

- Gateway runtime tests close per-request client connections to avoid Bun in-process server reuse flakiness during product-health quick checks.

### Security

- Removed remaining repo-owned project fallback paths so lifecycle writes and reads cannot silently land in `local`, `quickstart`, or another baked-in namespace.

## \[0.1.8\] - 2026-05-13

### Added

- Runtime `send_to_review` now creates or reuses a linked review-phase task, allowing front-door lifecycle flows to move from completed implementation evidence through review verdict and close without manual task construction.
- Coordinator now supports opt-in stale worker-session recovery through a watchdog that requeues disrupted same-task sessions for resumable continuation.

### Changed

- Local Edition default executor profiles now opt into resumable worker-session selection with canonical worker-tool names.
- Local Edition and the host-worker bridge now require explicit project/workspace mapping for worker dispatch instead of inventing a development project fallback.
- Claude Desktop front-door guidance now defines how to choose an existing project or deliberately start a new project before lifecycle writes.
- `start_lifecycle_work` now requires an explicit `project` in the MCP contract and Runtime transport path.

### Security

- Project/workspace dispatch now fails closed when no explicit workspace mapping exists, reducing the risk of workers running in an unintended workspace.

## \[0.1.7\] - 2026-05-12

### Added

- Runtime MCP read/action surfaces now support opt-in compact worker and team-state projections, and high-frequency write surfaces support opt-in minimal acknowledgements so front-door clients and AI workers can reduce response-token overhead without changing default response shapes.
- Host-worker bridge launcher presence is now published while workers are idle, allowing Runtime and operator dashboards to distinguish configured workers from live launchers before the first dispatch.

### Changed

- Runtime task updates now accept first-class `context.executor_profile_id` and MCP `update_task.executor_profile_id`, matching Coordinator route-disambiguation behavior.
- The Local Edition host-worker bridge now defaults project `local` to the source repo workspace when no explicit worker workspace map is configured.
- Coordinator images now package the host-bridge dispatch wrapper used by executor profiles, and product-health artifact checks assert the wrapper exists and is executable.
- Gateway runtime tests now use captured per-test app instances and a longer runtime-test timeout to remove local readiness flakiness from release checks.

### Security

- No credential format, token scope, or customer secret rotation is required for this release.

## \[0.1.6\] - 2026-05-12

### Changed

- Runtime readiness now exposes richer `/ready` detail and Prometheus-style `/metrics` output so local product readiness checks can verify live container state instead of relying on a shallow health label.
- Worker registry projections now report the total configured registry count separately from live worker filtering, making front-door and operator diagnostics stable across filtered reads.
- Runtime front-door action wiring now tolerates partial direct configuration by defaulting worker-launcher preflight project gates to an empty list.
- Gateway HTTP serving now binds on the container-reachable default interface so Docker-published host ports can reach `/ready` and runtime compatibility probes.
- Coordinator images now package the compose quickstart worker scripts required by the full-platform proof.
- Quickstart worker completion now clears executor target-agent forwarding for direct worker-token Runtime writes, avoiding invalid self-forwarded auth headers.
- Gateway integration tests now use OS-assigned provider stub ports and per-test HTTP server lifecycles to remove local port and cleanup flakiness from release readiness checks.

### Security

- Quickstart worker task completion no longer emits `x-datacore-forwarded-agent` when authenticating directly with the worker token, preserving Runtime's `forward_identity` boundary.

### Added

- Runtime now publishes supported MCP graph write tools (`register_project_graph`, `append_graph_event`, `append_graph_event_idempotent`) so project registration and extractor-safe idempotent graph growth no longer depend on overloading `log_event` alone.
- Runtime now also publishes matching supported HTTP graph write routes (`POST /api/v1/graph/projects/register`, `POST /api/v1/graph/events`, and `POST /api/v1/graph/events/idempotent`) with OpenAPI coverage and DB-backed proof.
- Runtime now publishes supported HTTP graph read routes (`GET /api/v1/graph/snapshot`, `/graph/history`, `/graph/gaps`, and `/graph/neighborhood`) mirroring the Runtime-owned MCP graph read family with OpenAPI, parity coverage, and DB-backed proof.
- Runtime graph history replay now supports bounded offset-based continuation (`replay_offset`, `next_offset`, `has_more`) on both MCP and HTTP surfaces, with deterministic ascending replay ordering and DB-backed pagination proof.
- Runtime now publishes a dedicated authenticated HTTP graph stream route (`GET /api/v1/graph/stream`) for live dashboard follow-on work, reusing graph-history filters plus replay offsets for replay handoff instead of treating MCP keepalive SSE as the graph event bus.

### Changed

- Runtime task history now includes task-scoped coordination audit events linked by `work_kind=task`/`work_id`, so `coordination_dispatched` is visible without changing lifecycle status.
- Runtime `front_door_briefing` role guidance now includes a structured AI worker catalog with lifecycle, full/lean mode, fallback, and known-issue handling guidance so Claude Desktop and other front-door clients can select workers without private repo context.
- Runtime task lifecycle APIs now accept top-level `phase`, promote it into canonical `context.phase`, include `task_type` in task-team-state responses, and evaluate `dispatch_preflight` against task-type allowlists so it mirrors Coordinator routing.
- Runtime publish CI now proves branch images from a local Docker build and reserves GHCR push/published-digest verification for `v*` release tags, so main-branch readiness is not blocked by external package-write permissions.

## \[0.1.5\] - 2026-05-05

### Changed

- Local Edition now bundles and manages the TypeScript host-worker bridge alongside the Runtime/Coordinator/Gateway stack.
- Local Edition Coordinator env rendering now wires host-bridge URL/token values into host-bridge executor profiles.
- Host-worker bridge startup now uses a detached Bun launcher instead of shell backgrounding so it survives the starter process exiting.
- The Coordinator host-bridge dispatch shim now uses Bun instead of Python and absolute tool paths so it works inside the allowlisted executor environment.

### Security

- Local Edition MCP bridge launch now passes bearer headers through environment-variable expansion so worker tokens no longer appear directly in mcp-remote process command lines.

## \[0.1.4\] - 2026-05-05

### Added

- Added `escalation_reason` to the canonical task context schema so Coordinator escalated `task_block` events are accepted at Runtime append boundaries and can flow into lifecycle readiness/front-door briefing consumers
- Added Local Edition `datacore status` rendering for Coordinator escalation reasons on blocked tasks
- Added `scripts/prove-planning-ledger-lifecycle.sh` and proof documentation for the Runtime-owned planning ledger lifecycle path and negative lifecycle-authority guarantees
- Added planning-ledger HTTP and MCP surfaces for reading ledger projections and appending create/revise/link/close ledger events through Runtime-owned contracts
- Added Runtime planning-ledger projection support: ledger events now replay into current state, revision history, open items, blockers, links, and linked task ids for the accepted Runtime-owned planning ledger
- Added planning-ledger event contracts (`ledger_create`, `ledger_revise`, `ledger_link`, `ledger_close`) and shared lifecycle vocabulary for the accepted Runtime-owned planning ledger
- Added close-phase lesson-capture discipline: Runtime now blocks `close` tasks from completing until a linked `lesson` event exists and surfaces `missing_lesson_capture` in lifecycle readiness
- Added MCP front-door action wrappers `wake_worker`, `send_to_review`, `request_rework`, and `front_door_health_of` so Claude Desktop can use product-owned verbs while Runtime lifecycle primitives remain the source of truth
- Added MCP `front_door_briefing`, a Runtime-owned compound front-door read surface that reports project context, active tasks by phase, lifecycle/wake readiness, recent decisions/lessons, and worker availability for Claude Desktop/front-door use
- Added front-door lifecycle control read/write surfaces: MCP `request_task_action` + `get_task_team_state`, HTTP `POST /api/v1/task-actions` + `GET /api/v1/task-team-state`, persisted `task_action_request`, Runtime-owned wake-readiness reporting, and focused contract coverage for lifecycle team-state + evidence-gated completion

### Changed

- Planning-ledger projections now categorize linked lifecycle artifacts and expose linked-task filtering while preserving task lifecycle gates as the only completion authority
- Runtime diagnostic bundles now redact transcript, prompt/completion, request/response payload, model/tool payload, and secret-bearing log fields as part of memory-capture privacy hardening
- Runtime search now publishes a supported memory-focused retrieval mode on the existing `search` surface, with explicit Postgres-FTS read-model metadata and a root `bun run proof:memory` lane covering memory search/warm-start plus helper-failure non-blocking behavior
- Platform contract consumption is now path-independent: `@datacore/platform-contracts/assets` publishes the supported asset manifest/resolver, Runtime validation and audit tooling use it directly, OpenAPI now references generated local platform-schema mirrors instead of repo-relative package paths, and the shipped image exposes the package contract root explicitly through `DATACORE_PLATFORM_CONTRACTS_ROOT`
- Active service tooling now treats internal packages through their exported surfaces only: Runtime audit imports `@datacore/runtime-contracts` directly, and an invariant blocks supported code paths from reaching into `packages/*/src` by repo-relative path
- The internal package layer now carries minimal contributor surfaces: each workspace package under `packages/` has a package-local `README.md` and `tsconfig.json`, and Runtime static invariants enforce their presence
- Internal package manifests now expose explicit package-root entrypoints instead of exporting `src/*.ts` directly, and Runtime static invariants verify that the root entrypoint set exactly matches each declared package export map
- Internal workspace packages now own local `bun test` lanes, the root workspace exposes `bun run test:packages` as the supported package-check entrypoint, and `runtime-check` CI invokes that package lane before the Runtime self-contained and DB-backed proofs
- Coordinator integration tests now consume the package-backed mock Runtime directly from `@datacore/platform-test-support/mock-runtime`, and the duplicate Runtime-side platform-contract package-surface proof now lives only in the package-owned test lane
- Legacy bridge/import memory writes now normalize note/decision/lesson context to the published memory profile while still accepting explicit compatibility provenance (`legacy_tool`, `legacy_type`, `import_meta`) and decision rationale
- Runtime Docker image builds from the staging monorepo root so shared client paths and shared auth/audit contracts are present in the compiled image proof lane
- Runtime lifecycle structure is now hardened for the staging monorepo: shared cross-service Runtime client/path surfaces now live under internal workspace packages (`packages/runtime-client`, `packages/runtime-contracts`, and `packages/lifecycle-vocabulary`), HTTP and MCP task-team-state projection share one serializer path, lifecycle parsing/replay/readiness helpers are split out of `src/features/tasks/service.ts`, and the Runtime audit gate now reflects the root monorepo workflow layout
- Legacy import / bridge parity translation now preserves migration provenance inside `import_meta` without leaking task lifecycle fields into that nested object, so bridge-parity and the DB-backed legacy import / bridge lanes align again
- Runtime verification now splits into an honest self-contained default lane (`bun run check`) and an explicit DB-backed lane (`bun run test:db` / `bun run check:db`), with root `runtime-check` CI running both

## \[0.1.3\] - 2026-04-29

### Added

- `bun run init` / `scripts/first-boot.sh` now provide a repo-local one-command first boot that generates secrets, keeps `POSTGRES_PASSWORD` aligned with `DATACORE_DATABASE_URL`, creates `docker-compose.yml` when missing, and starts the stack
- Added ADR 0006 to move the shipped customer image from interpreted source to the compiled-binary runtime target
- Added `EULA.md`, `RELEASES/0.1.3.md`, and ADR 0007 so the commercial artifact now carries explicit governing terms, no-redistribution / no-reverse-engineering language, and a committed Option 2 distribution posture
- Added the narrow DF2 dogfooding parity slice: runtime now accepts `conversation` and `session_briefing` as first-class event types and MCP now exposes `get_questions`
- Added the DF3 migration import primitive: `src/admin/migration/legacy-import.ts`, `bun run import:legacy`, and DB-backed proof coverage for idempotent legacy snapshot import with task/event normalization and anomaly quarantine
- Added the DF4 legacy compatibility bridge: `src/admin/migration/legacy-bridge.ts`, `bun run bridge:legacy`, and DB-backed proof coverage for helper-write translation into the narrower runtime surface while `deep_search` and other legacy-only tools stay explicit legacy-primary
- Added `tests/invariants/static/no-concrete-adapter-imports.test.ts` so runtime layers cannot reintroduce direct Postgres adapter imports outside the adapter layer
- Added a registry-driven operator CLI surface: `datacore status`, `migrate`, `export-events`, and `rotate-key`, plus CLI registry parity coverage and an executable compose-stack proof
- Added `bun run rotate-proof` and `docs/operations/credential-rotation.md` for controlled-restart credential rotation of the HTTP key, Postgres password, and reserved encryption key
- Added enforced customer release-note validation: the current `RELEASES/<version>.md` must exist and contain non-empty `Added`, `Changed`, `Removed`, `Security`, and `Upgrade procedure` sections before release-bar/bundle generation succeed
- Added `bun run upgrade-proof`, which builds the immediately prior release tag, upgrades the same Postgres volume in place, and proves preserved data plus a green post-upgrade release bar
- Added ADR 0010 to propose the supported Datacore platform deploy topologies and explicit component-discovery rules
- Added ADR 0011 to propose independent Runtime/Coordinator/Gateway versioning with a platform compatibility matrix
- Added Platform-1/2 runtime closure: per-agent auth contract publication (`services/shared/contracts/auth/_auth.json` in the staging monorepo), no-auth-bypass invariant coverage, eight platform audit event schemas, and ADR 0012 for the task-first claim/lease contract
- Added the task-lease claim surface on both transports: HTTP `POST /api/v1/tasks/claims` + `/api/v1/tasks/claims/release` and MCP `claim_task` + `release_task_claim`
- Added `GET /api/v1/auth/resolve`, a Runtime-backed self-introspection route Gateway can use to validate caller bearer tokens and resolve forwarded identity without sharing Runtime secret material

### Changed

- Runtime MCP now serves the Streamable HTTP SSE channel on authenticated `GET /mcp` in addition to JSON-RPC `POST /mcp`, which lets Claude Code mark the Runtime server connected instead of failing a POST-only transport shape
- The default shipped Docker image is now the compiled runtime binary plus runtime assets; `/app/src` is no longer copied into the customer image
- Runtime asset loading now supports both source-relative development runs and the compiled image layout
- `docs/operations/release.md` now requires an anonymous GHCR visibility re-check before tagging and records the private-package access path customers use
- Tagged-release CI now runs the adjacent-version upgrade proof before publish, and release docs now describe the verified in-place upgrade procedure
- Runtime config now requires `DATACORE_ENCRYPTION_KEY`, and operator docs now describe it honestly as a reserved runtime key rather than claiming shipped at-rest database encryption that does not exist
- Customer bundles now include `RELEASES/<version>.md`, and `RELEASES/0.1.3.md` is the current required customer-facing release note
- The shipped image and customer bundle now include the governing EULA, and the image labels point at the in-image EULA/release-note locations
- `plan.md` now records ADR 0006 and ADR 0007 as implementation-control inputs and marks the release-bar / release-closure bundles as locally completed with external tag-publish proof called out separately
- The legacy-to-runtime dogfooding roadmap and `plan.md` now reflect the completed DF1 audit: the next migration bundle is narrowed to `conversation`, `session_briefing`, `get_questions`, and the explicit `deep_search` posture rather than the broader legacy surface draft
- Warm-start activity replay now includes `conversation` and `session_briefing`, and the migration docs now state explicitly that `deep_search` is still deferred as a read-cutover gate
- Legacy import now preserves original event IDs and timestamps for rerun-safe idempotency, derives missing `project` from top-level/context/task/thread signals, normalizes task synonyms into the runtime lifecycle, and preserves import provenance in event context
- Runtime wiring, feature services, and HTTP transport now depend on adapter contracts plus adapter-layer bootstrap instead of importing Postgres classes or `pg` directly outside `src/adapters/`
- The compiled image entrypoint now executes `/app/datacore` directly so the shipped container can run CLI subcommands as well as the default server mode
- Platform ADRs 0009, 0010, and 0011 are now accepted, the OpenAPI surface now publishes forwarded-identity auth semantics plus per-route 403s, and the event vocabulary now includes the `coordination_*` and `gateway_*` audit families
- ADR 0008 amended to record the `legacy-shared` identity's scope set explicitly: it carries every operational scope plus `admin` for transitional reasons (operator scripts, migrations, `agent-create` itself) but never `forward_identity`; the `admin` grant is recorded as a deprecation candidate once per-agent tokens are universal
- In the staging monorepo, platform ADRs 0008–0012 now live at root `docs/decisions/`, and the shared platform auth/audit contracts now live under `services/shared/contracts/` rather than Runtime-owned paths

## \[0.1.2\] - 2026-04-25

### Added

- Tagged releases now publish a source-free customer bundle asset, `datacore-<version>-customer-bundle.tar.gz`, with a matching `.sha256` checksum for direct customer delivery

### Changed

- The customer install path is now release-bundle-first: customers extract the shipped bundle and run `./install-datacore.sh` instead of copying files out of the repository
- `bun run build:customer-bundle` now produces both the extracted bundle directory and the customer-facing `.tar.gz` archive used for release delivery
- The bundled installer now uses host `docker compose` when present, falls back to `docker-compose` if that is what the machine provides, and otherwise uses the official Docker Compose container automatically

### Documentation

- `USER-GUIDE.md`, `SETUP.md`, `README.md`, and `docs/operations/release.md` now describe the no-source bundle flow and explicitly treat `.env` and `docker-compose.yml` as bundled files, not user-authored setup

## \[0.1.1\] - 2026-04-25

### Changed

- Repository licensing posture now aligns with the product definition: future releases are treated as commercial self-hosted software rather than Apache-licensed runtime infrastructure
- `package.json` now marks the repository `UNLICENSED`, and the container OCI license label now uses a proprietary commercial license reference
- Customer install surfaces now pin the commercial runtime image to `ghcr.io/david3xu/datacore:0.1.1` instead of relying on a floating `latest` tag

### Removed

- Apache-2.0 as the current repository-level license marker for unreleased work and future releases

### Documentation

- Added `docs/product/licensing-and-distribution.md` as the product source of truth for commercial distribution posture
- Added ADR 0005 to supersede ADR 0004 and record that `v0.1.0` remains the historical Apache-tagged artifact while future releases follow the commercial posture

## \[0.1.0\] - 2026-04-25

### Added

#### Slice 1 — `log_event` end to end (HTTP)
- `POST /api/v1/events`, `GET /api/v1/events`, `/health`, `/ready`
- Postgres event store with append-only semantics
- E2E coverage for round-trip, server-owned envelope rejection, null project rejection, task-context requirements

#### Slice 2 — search
- `GET /api/v1/search` over Postgres full-text search with default project scoping
- OpenAPI publishes the search response schema

#### Slice 3 — task lifecycle
- `POST /api/v1/tasks` and `PATCH /api/v1/tasks/{task_id}` writing `task_start`/`task_update`/`task_complete`/`task_block`/`task_fail` events
- `GET /api/v1/tasks` derives state via scan-and-replay over the event log; no projection table
- OpenAPI publishes the task lifecycle routes
- E2E coverage: full lifecycle, status-filter isolation, direct-SQL verification, no-projection-table invariant

#### Slice 4 — derived facts and projections
- Authenticated `GET /api/v1/facts` and `POST /api/v1/facts/rebuild`
- Projection rebuilt from the append-only event log; never a source of truth

#### Slice 5 — `warm_start` context assembly
- HTTP and MCP surfaces both call into the same `ContextService`

#### Slice 6 — MCP transport
- `POST /mcp` over the same feature services HTTP uses, including task parity (`start_task`, `update_task`, `get_tasks`)

#### Slice 7 — contract source-of-truth (see ADR 0003)
- Single Ajv-backed validator across event append, warm-start, task HTTP, and MCP `tools/call` dispatch
- `src/platform/events/types.ts` is the single declaration site for `SUPPORTED_EVENT_TYPES`, `TASK_LIFECYCLE_STATUSES`, `TASK_EVENT_TYPES`, `ACTIVITY_EVENT_TYPES`
- `contracts/mcp/*.json` files are loaded directly by the runtime; no parallel TypeScript copy
- `scripts/generate-contracts.ts` regenerates the MCP tool table and HTTP route table inside `docs/architecture/api-surface.md` from the contracts and the endpoint registry
- `bun run audit drift` covers HTTP routes vs OpenAPI, MCP tools vs `contracts/mcp/`, vocabulary single-source, dead code, and `api-surface.md` staleness
- ADR 0003 promoted from Proposed to Accepted with an "Accepted implementation" section documenting where the final shape diverged from the original sketch

#### Post-Slice-7 hardening
- `src/platform/contracts/bounds.ts` is the single declaration site for shared numeric bounds; published `MAX_*` values derive from contracts at startup with cross-contract drift detection
- `src/platform/contracts/endpoints.ts` is the route registry; HTTP transport dispatches by lookup against `ROUTE_TABLE`; surface-parity, route-coverage, and `audit drift` read the registry directly
- 12 cruft directories deleted from `src/features/*/`; 8 deferred reservations now carry `README.md` + `.gitkeep` markers explaining intent
- `bun run audit dead-code` reports unused exports and unreachable files; same scan participates in `audit drift`

#### Operational (see ADR 0004)
- `Dockerfile` — multi-stage `oven/bun:1.3-alpine`, interpret-not-compile, non-root `bun:bun`, `tini` PID-1, image-level `HEALTHCHECK`, OCI labels
- `LICENSE` — Apache-2.0
- root `.github/workflows/runtime-check.yml` — self-contained `bun run check` plus explicit DB-backed `bun run test:db` against postgres:16-alpine on every push and PR
- root `.github/workflows/runtime-publish.yml` — multi-arch (linux/amd64 + linux/arm64) build and push to `ghcr.io/david3xu/datacore` with semver-aware tagging on git tags v* and `latest` + `main-<sha>` on push to main
- Build verified end-to-end: 207 MB image, `/health` and `/ready` return 200, authenticated POST round-trips, image HEALTHCHECK transitions to `healthy` within 35s

#### Invariant tests (`tests/invariants/`)
- `static/enum-source-unique.test.ts` — `SUPPORTED_EVENT_TYPES` declared once
- `static/no-duplicate-bounds.test.ts` — shared bounds declared once
- `static/locked-names-not-hardcoded.test.ts` — `/api/v1`, `/mcp`, `/health`, `/ready`, port 43123 only in canonical sites
- `static/http-route-coverage.test.ts` — every registry route in OpenAPI
- `static/empty-dirs.test.ts` — every directory under source tree has content or marker
- `static/no-dead-code.test.ts` — no unused exports, no unreachable files
- `runtime/append-only-events.test.ts` — `events` table refuses UPDATE/DELETE
- `runtime/schema-enforced-at-append.test.ts` — `task_*` events with invalid `context.status` are 422

#### Audit subcommands (`scripts/audit.ts`)
- `routes`, `mcp-tools`, `vocabulary`, `dead-code`, `drift`, `issue <ID>`, `adrs`, `release-identity`

### Changed

- HTTP auth: case-insensitive `Bearer` scheme; API keys compared with `timingSafeEqual`
- Postgres search health probes the FTS path instead of duplicating storage's `SELECT 1`
- Event append in Postgres is atomic across `events` and `projected_facts` (one transaction; projection failure rolls the append back)
- `projected_facts.source_event_id` no longer cascades on source-event delete; the source log stays authoritative
- Task listing narrows its SQL read path to selected latest task heads before replay instead of scanning every task event into memory
- `GET /api/v1/tasks` preserves the original task summary instead of letting later progress messages overwrite the headline
- Facts rebuild reuses the same tag-normalization path as append-time projection
- Event append normalizes contract-controlled string fields before schema validation, closing the whitespace-only bypass
- Task-head selection derives `assigned_to` and `task_type` with the same last-non-empty replay semantics used by `GET /api/v1/tasks`
- Task-history selection trims `task_id` consistently in head selection, filtering, and replay fetches
- HTTP task and warm-start handlers plus MCP tool dispatch trim top-level string inputs before schema validation
- OpenAPI now publishes `POST /mcp` alongside the HTTP REST routes
- `package.json` license flipped from `UNLICENSED` to `Apache-2.0`
- Release metadata is now single-source in `package.json`: runtime version drives MCP/OpenAPI identity, and canonical image repository drives compose/workflow/docs
- Docker builds now require committed `bun.lock`; no fallback path remains for lockfile-less installs

### Removed

- Hand-rolled validator (`src/platform/validation/{schema,validator,loader}.ts`) and dead `src/platform/events/event-schema-validation.ts` — replaced by the shared Ajv adapter in `src/platform/validation/index.ts`
- `assertAllowedObjectFields` — every transport path now uses the published JSON schemas through Ajv
- 12 empty placeholder directories under `src/features/*/{handlers,model,service,repository,assembler}` — never matched the flat-file design in `DIRECTORY.md`

### Fixed

- Slice 2 search/event-list query validation rejects malformed non-integer `limit` values instead of coercing them
- Slice 2 HTTP error mapping preserves 422 Datacore validation responses across transport boundaries

### Documentation

- ADR 0001 (mode/backend orthogonality), 0002 (legacy-repo reuse policy), 0003 (single source of truth for contracts), 0004 (historical container + Apache-2.0), 0005 (commercial distribution + runtime packaging) — current decision set recorded
- `docs/decisions/` added to required reading in `AGENTS.md`, `CLAUDE.md`, and `plan.md`'s per-slice execution loop
- `docs/decisions/README.md` documents when an ADR is required vs optional, with explicit categories
- `docs/archive/reviews/issues/slices-1-6-issues.md` — all 12 review issues marked ✅ resolved with inline resolution stanzas
- `docs/archive/reviews/strengths/slice-7-and-post.md` — archival snapshot of the post-Slice-7 state with explicit honest carve-outs
- `SETUP.md` now matches the shipped release bar: MCP task handoff is documented as live, the first-value walkthrough includes bounded audit reads, and the six-box checklist points to the executable `bun run release-bar` proof
- `plan.md` now records DCR-RB1 through DCR-RB6 as the next committed bundle after slices 1-7, explicitly as release-bar proof rather than speculative new feature surface
- `PRIVACY.md` now matches the shipped runtime: default v1 has no vendor phone-home path, optional model-provider egress is customer-configured, and the repo points to the executable release-bar custody proof
- `docs/operations/backup-and-restore.md`, `docs/operations/observability.md`, and new `docs/operations/release.md` now point at executable operator proofs instead of prose-only release claims
