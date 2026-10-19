# Token-Spend Reduction Roadmap

Status: 2026-06-13, post Release 0.1.65
Baseline: `docs/architecture/evidence/measurement-2026-05-27.txt`
  (1,509,562 tokens across 21 codex sessions in one syntion day)
Companion to: `docs/architecture/token-spend-reduction.md` (the
  Change 1 proposal whose four phases shipped in 0.1.19)

## Why this document exists

The original proposal targets cold-start frequency and projects a
~31% saving (Change 1, shipped in 0.1.19 across commits 0038b1c
through f80f153). Its remaining three changes (Workspace hints,
Front-door briefing delta, Workspace-pruned bootstrap) add ~5-10%
on top. Even fully implemented, the proposal caps around 35-40%
total reduction — leaving the majority of the measured token spend
untouched.

The proposal explicitly excluded the model's own reasoning tokens
(26.3% of context) as "a model-level concern, not architectural."
That framing made sense before 0.1.16-0.1.18 deployed five Azure
model tiers (gpt-5.4-pro, gpt-5.4, gpt-5.4-mini, gpt-5.4-nano,
gpt-5.1-codex, gpt-5.1-codex-mini). With those tiers in place,
**model selection IS architectural**, and routing routine work to
smaller tiers is the largest unaddressed lever in the measurement.

If "handled" means "the problem stops being painful day-to-day,"
shipping Change 1 alone is not enough. This document maps the
remaining levers — including the one the original proposal
missed — and sequences them into a plan that targets a 65-75%
combined reduction.

## What "handled" means here

Concrete target: reduce a syntion-style day's codex-side token
spend from the measured 1,509,562 to **under 500,000**. That's a
67% reduction.

Verification metric: `scripts/measure-codex-context.sh`, run against
the most recent day's `~/.codex/sessions/` directory and compared
to the 2026-05-27 baseline.

## Full picture of where tokens go (from the 2026-05-27 measurement)

| Category                              |   Tokens | Share | Addressable lever              |
|---------------------------------------|---------:|------:|--------------------------------|
| `function_call_output` (mostly exec_command shell rediscovery) | 671,514 | 44.5% | **A** (frequency) + **F** (output budget) |
| `reasoning` (model chain-of-thought)  | 397,006  | 26.3% | **B** (model tiering) — proposal said unaddressable; that was wrong |
| `developer_bootstrap_skills`          | 125,238  |  8.3% | **C** (prune bootstrap)        |
| `session_meta_envelope`               |  79,953  |  5.3% | **B** partially                |
| `custom_tool_call` (apply_patch)      |  64,156  |  4.2% | **F** partially                |
| `function_call_args`                  |  46,267  |  3.1% | Bounded today                  |
| `developer_bootstrap_memory`          |  39,327  |  2.6% | **C**                          |
| `turn_context`                        |  25,350  |  1.7% | Per-turn boilerplate; hard     |
| `user_agents_md` (workspace AGENTS.md)|  22,281  |  1.5% | **C** partially                |
| Smaller (assistant, plugins, etc.)    |  38,470  |  2.5% | Mixed                          |
| **TOTAL**                             | **1,509,562** | **100%** | |

The 26.3% reasoning chunk is the **biggest single unaddressed
lever**. The original proposal dismissed it as "model-level."
That was true when there was one model. Now there are five tiers.

## Shipped architectural levers (post-0.1.23)

These product surfaces reduce briefing/context cost without waiting on the
lever table below:

- **Phase 4.5 cache hints** (`docs/product/phase-4.5-cache-hints-guide.md`) —
  `cache_hints` on `front_door_briefing` for Anthropic prompt-cache reuse.
- **Phase 5 lazy memory** (`docs/product/phase-5-lazy-memory-guide.md`) —
  `memory_access_patterns` so workers pull search recipes at runtime instead
  of re-tokenizing static instruction catalogs.

Treat both as **landed** for roadmap accounting; remaining gaps are in
Levers B–G and production verification of Lever A.

## Levers, sorted by leverage × effort

### Lever A — Cold-start frequency (DONE in 0.1.19)
- Touches: `function_call_output` (shell rediscovery on cold starts)
- Mechanism: session reuse across model aliases (Phase 1), within
  features (Phase 2), with fast recovery on resume failure
  (Phase 3 + 3b)
- Projected: 31% (-470k)
- Status: shipped end-to-end; unverified in production

### Lever B — Model tiering / smart routing
- Touches: `reasoning` (397k), `session_meta_envelope` (80k)
- Mechanism: route routine tasks to a cheaper tier
  (gpt-5.4-mini / gpt-5.4-nano / gpt-5.1-codex-mini); the worker
  emits an explicit escalation signal when it needs more
  capability, and the Coordinator re-dispatches at a higher tier
- Projected: 10-20% additional (-150k to -300k)
- Effort: medium (2-3 sessions). Needs routing policy +
  escalation signal + escalation-rate cap
- Status: **deployment infrastructure ready** (five tiers
  deployed in 0.1.16-0.1.18); routing logic not yet built

### Lever F — Tool output budget
- Touches: `function_call_output` (671k, of which exec_command
  alone is 510k)
- Mechanism: cap shell command stdout/stderr at a configurable
  byte limit by default, with a per-call `--full` opt-in;
  paginate large file reads beyond a per-call line limit
- Projected: 10-15% additional (-150k to -225k)
- Effort: medium (1-2 sessions). Needs canonical env var, wrapper
  modification, worker prompt update, tests
- Status: not started

### Lever C — Workspace-pruned bootstrap (= Change 4 from proposal)
- Touches: `developer_bootstrap_skills` (125k),
  `developer_bootstrap_memory` (39k), `user_agents_md` (22k)
- Mechanism: per-workspace allowlist for codex skills/plugins/memory,
  declared in a tracked workspace config file
- Projected: 2-5% incremental on top of A (-30k to -75k).
  Standalone would be ~15% but A reduces cold-start frequency, so
  this becomes less leveraged.
- Effort: medium (1-2 sessions). Workspace config schema + codex
  CLI integration
- Status: not started

### Lever D — Workspace hints in dispatch prompt (= Change 2)
- Touches: `function_call_output` (cold-start shell rediscovery
  that remains after A reduces frequency)
- Mechanism: include `git diff --name-only HEAD~N..HEAD` file list in
  the dispatch prompt. Keyword-overlap scoring deferred to a follow-up
  (Lever D phase 2) — phase 1 ships the git-diff half only, which
  delivers most of the leverage on its own.
- Projected: 2-3% (-30k to -45k)
- Effort: small (1 session). Extends `buildPrompt`
- Status: shipped phase 1 in 0.1.23

### Lever E — Front-door briefing delta responses (= Change 3)
- Touches: front-door token spend (claude.ai / Claude Desktop),
  not codex
- Mechanism: `If-None-Match`-style fingerprint so the worker
  catalog (~3.4k tokens) is not re-sent on unchanged briefings
- Projected: ~30k tokens per front-door session (small)
- Effort: medium (1-2 sessions). Fingerprint + client cache
  reconstruction
- Status: not started

### Lever G — Verification & monitoring
- Touches: measurement and feedback loop
- Mechanism: daily measurement cron + gateway-events token-spend
  dashboard + anomaly alerts
- Projected: enables every other lever to be validated; saves
  zero tokens directly but prevents projection drift
- Effort: small to medium (1-2 sessions)
- Status: not started

## Combined target

Stacking the addressable levers (with conservative ranges):

| Lever | Saving range | Status |
|-------|-------------:|--------|
| A (done) | -470k (31%) | Shipped |
| B (model tiering) | -150k to -300k (10-20%) | Next up |
| F (output budget) | -150k to -225k (10-15%) | After B |
| C (prune bootstrap) | -30k to -75k (2-5%) | Smaller leverage post-A |
| D (workspace hints) | -30k to -45k (2-3%) | Small |
| E (front-door delta) | -30k (2%, front-door only) | Independent |

**Combined codex-side reduction: 55-75%.** Lands a syntion-style
day at 380-680k tokens. Target <500k is achievable in the
realistic case.

Front-door (E) is independent and additive on its side.

## Sequencing

Order chosen for highest leverage × lowest risk, with explicit
verification gates between phases. Don't build on top of A's
assumption until A is verified to work.

### Step 1 — Verify A is real (before building on top of it)

Before building B-F on top of A's projections, confirm A actually
delivers.

After a real codex-busy day on the 0.1.19 bridge, run the
measurement script and compare to baseline:

```bash
bash scripts/measure-codex-context.sh \
    --sessions-dir ~/.codex/sessions/$(date +%Y/%m/%d)
```

Owner: David
Effort: 30 minutes
Exit criterion: measured saving ≥ 20% (within the proposal's
25-40% projected range). If saving < 20%, investigate before
proceeding — something in Phase 1+2+3 may not be firing.

### Step 2 — Build Lever B (model tiering)

Highest remaining leverage. Routine tasks dispatch to mini/nano;
worker emits "this needs more capability" signal that the
Coordinator uses to retry with a higher tier.

Concrete shape:

- New `task_complexity` dispatch payload field with allowed
  values `routine`, `complex`. Default unspecified.
- Resolver: when `task_complexity=routine` and CLI is codex, swap
  the default alias for its mini variant
  (codex@azure-gpt-5.1-codex → codex@azure-gpt-5.1-codex-mini).
  For complex, keep the existing default.
- Worker prompt includes an escalation signal: "if you determine
  this task needs a more capable model, exit with status 79 and
  the Coordinator will retry at the next tier."
- Coordinator on status 79: re-dispatch as `complex`, increment
  an escalation counter on the worker_session.
- Escalation rate cap: if a CLI family exceeds 30% escalation
  rate over a rolling window, the routing layer disables tiering
  for that family until manual reset (prevents savings evaporation
  from over-eager escalation).
- Tests: predicate, escalation handling, rate cap, end-to-end via
  fake spawn.

Effort: 2-3 sessions.
Exit criterion: routine-tier dispatches account for ≥60% of all
codex dispatches; measured reasoning tokens drop ≥30% on
re-measurement.

#### Step 2 progress

- ✅ **Sub-phase 1** (commit `c482386`): bridge-side mechanism.
  `TaskComplexity` type, `resolveTaskComplexity` resolver
  (conservative default `complex`), `applyComplexityTiering`
  pure function that swaps the alias to its routine variant.
  Canonical `AZURE_ROUTINE_MODEL_ALIAS` map added to
  `packages/platform-contracts/src/ai-worker-catalog.ts`.
  Dispatch handler tiers the agent_id before session lookup.
  8 new tests; 71/71 host-worker-bridge pass.
- ✅ **Sub-phase 2** (commit `5ec8d36`): worker-facing vocabulary.
  `buildPrompt` gains an optional `taskComplexity` argument and
  emits a `TIER: routine` block when the dispatch was tiered.
  The block instructs the worker to write a `task_update` event
  with `status="blocked"`, `context.escalation_requested=true`,
  `context.original_complexity="routine"`, and a one-sentence
  `context.escalation_reason` when capability is the blocker.
  Uses existing event vocabulary; no new event type. 2 new
  tests; 73/73 host-worker-bridge pass.
- ✅ **Sub-phase 3** (commit `a320a50`, Release 0.1.21):
  Coordinator-side escalation watchdog landed.
  `CoordinationEscalationWatchdog` in
  `services/coordinator/src/features/escalation/watchdog.ts`
  polls `status=blocked` tasks, evaluates the latest
  `task_update` for `escalation_requested=true` plus
  `original_complexity="routine"`, and requeues qualifying
  tasks with `task_complexity=complex` so the next dispatch
  runs on the original premium tier. Per-task escalation-
  attempt cap (default 1) prevents thrash. Opt-in via
  `DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED`.
  `dispatch-via-host-bridge.sh` now extracts `task_complexity`
  from `DATACORE_TASK_CONTEXT_JSON` so the rework dispatch
  carries it. `RuntimeTaskEvent` added to the Coordinator's
  Runtime-client re-export surface. 9 new tests; 175/175
  coordinator pass.
- ✅ **Sub-phase 4** (commit `9e1e42b`, Release 0.1.22):
  end-to-end real-subprocess verification.
  `services/coordinator/tests/integration/coordinator-e2e.integration.test.ts`
  gains a Lever B test that exercises the full loop against
  a real Coordinator poll cycle and worker subprocess. The
  test surfaced two real defects in sub-phase 3 that the
  unit tests had missed:
  (1) the watchdog only looked at `task_update` events, but
  `PATCH status=blocked` produces a `task_block` event in
  practice. Fixed by widening
  `ESCALATION_SIGNAL_EVENT_TYPES = {task_block, task_update}`
  with latest-event-wins semantics across the union.
  (2) the existing dispatch service only releases the
  claim on non-success outcomes; a worker that exits 0 with
  `status=blocked` leaves the claim active for the full
  lease TTL, blocking re-dispatch. Fixed by giving the
  watchdog a best-effort `releaseStaleClaim` helper that
  reads the latest `coordination_claimed` event for the
  task and calls `releaseTaskClaim` before the requeue.
  Without (1) the live 0.1.21 install never auto-escalated
  even with the watchdog enabled. Without (2), production
  use would suffer a 30-second delay between escalation
  signal and re-dispatch. 6 new tests; 181/181 coordinator
  pass.

#### Sub-phase 3 design (Coordinator escalation watchdog)

Mirrors the existing `WorkerSessionWatchdog` at
`services/coordinator/src/features/worker-sessions/watchdog.ts:61`
which requeues tasks for stale sessions. The escalation watchdog
requeues tasks for capability ceilings.

**File**: new
`services/coordinator/src/features/escalation/watchdog.ts`.

**Polling loop**: list tasks with status `blocked` in the
project, for each task fetch the most recent `task_update` event
and check `context.escalation_requested === true` plus
`context.original_complexity === "routine"`. If both match, the
task is a candidate.

**Re-dispatch shape**: write a recovery event
(`type: "coordination_escalated"`, parallel to
`coordination_failed`) with context.escalation_attempt counter
derived from prior recovery events for the same task. Update
the task with `status: "rework"`, `assigned_to: <the original
agent>`, `context.task_complexity: "complex"`, and
`context.escalation_resolved_by_watchdog: true`. The dispatch
loop's normal polling picks up rework tasks and re-dispatches
them. The dispatch payload assembly must forward
`task.context.task_complexity` to
`DispatchPayload.task_complexity` so the bridge sees `complex`
and skips `applyComplexityTiering`.

**Dispatch-side wiring** (the load-bearing piece I didn't
verify in this session): trace the path from
`RuntimeClient.updateTask(... context.task_complexity ...)` to
the bridge dispatch payload. This either already happens
(any context field gets forwarded) or needs an explicit field
in `mapRuntimeTask` / `CoordinatorTask` / the dispatch
payload builder. **First task of the next session: read
`services/coordinator/src/features/dispatch/service.ts:211`
(CoordinatorService) and the dispatch payload builder to
confirm the path.**

**Rate cap**: per-task escalation_attempts counter. Default
max = 1 (one escalation per task). If the task escalates and
the complex retry also fails / re-blocks, leave it in `blocked`
status for human triage rather than thrash between tiers
indefinitely. The counter reads from prior
`coordination_escalated` events filtered by task_id, mirroring
how `WorkerSessionWatchdog.recoveryCandidate` counts prior
recoveries at watchdog.ts:122-126.

**Wiring**: register the new watchdog in
`services/coordinator/src/app/executor-registry.ts:76` alongside
the existing `WorkerSessionWatchdog`.

**Tests**: mirror the structure of the existing watchdog tests.
- Blocked task without escalation_requested: no-op.
- Blocked task with escalation_requested + at attempt cap: no-op.
- Blocked task with escalation_requested + under cap: writes
  the recovery event + updates the task to rework with
  task_complexity=complex.
- Concurrent blocked tasks: each evaluated independently.
- Dispatch payload assembly: when the rework task has
  context.task_complexity=complex, the bridge dispatch payload
  carries `task_complexity: "complex"`.

**Effort**: 1.5-2 focused sessions. The watchdog code itself is
small (~150 lines mirroring the existing one). The
dispatch-payload-assembly tracing is where the time will go;
that path was not fully mapped in this session.

**Exit criterion**: a synthetic blocked task with
escalation_requested gets re-dispatched with `task_complexity:
"complex"` within one Coordinator poll cycle, the bridge
launches the complex variant of the alias, and the per-task
escalation counter is enforced at max=1.

### Step 3 — Build Lever F (tool output budget)

Second-highest leverage. Configurable max chars for exec_command
output.

Concrete shape:

- New `DATACORE_WORKER_MAX_EXEC_OUTPUT_BYTES` env var (canonical,
  no fallback chain, no default — operator must set it).
- Wrapper-side: truncate stdout/stderr at the cap with a single
  marker line `[datacore: truncated, N bytes omitted]`. The marker
  must include the byte count so the worker knows how much it
  lost.
- Worker prompt: a short paragraph explaining that exec_command
  outputs are capped, and that the worker can prefix a command
  with `DATACORE_NO_TRUNCATE=1` to request no truncation for that
  one call.
- Tests: cap enforcement on stdout and stderr separately,
  truncation marker shape, env-bypass behaviour, no-truncate
  on small outputs (no false positive).

Effort: 1-2 sessions.
Exit criterion: measured `function_call_output` from exec_command
drops ≥ 30% on re-measurement (from 510k toward ~350k).

### Step 4 — Build Lever C (workspace-pruned bootstrap)

Per the proposal's Change 4. Workspace declares its skill/plugin
allowlist in a tracked config file under the workspace.

Effort: 1-2 sessions.
Exit criterion: a cold start in a workspace with an explicit
allowlist shows `developer_bootstrap_skills` < 4k tokens in its
rollout file (down from ~13k).

### Step 5 — Build Lever D (workspace hints)

Per the proposal's Change 2. Smallest remaining lever; do last on
the codex side.

Status: **phase 1 shipped in 0.1.23**. Adds a `RECENT_WORKSPACE_FILES`
prompt fragment seeded from `git diff --name-only HEAD~N..HEAD`. Opt-in
via `DATACORE_WORKER_WORKSPACE_HINT_DIFF_DEPTH` (positive integer,
throws on invalid input, off when unset). New exports:
`parseWorkspaceHintDiffDepth`, `collectRecentWorkspaceFiles`,
`WORKSPACE_HINT_GIT_TIMEOUT_MS` (5_000), `WORKSPACE_HINT_FILE_LIMIT`
(20). The collector is best-effort: returns `[]` for missing
workspace, non-git directories, or any git error so the dispatch
path is never blocked on the hint lookup. Phase 2 (keyword-overlap
scoring) is deferred — the git-diff half already covers the
common cold-start cases. 16 new tests; 89/89 host-worker-bridge
pass.

Effort: 1 session (phase 1 actual cost). Phase 2 is also 1 session.
Exit criterion: on a cold start, exec_command tokens drop ≥ 30%
relative to a no-hints baseline of the same task.

### Step 6 — Build Lever E (front-door briefing delta)

Per the proposal's Change 3. Independent of codex-side work.

Effort: 1-2 sessions.
Exit criterion: second-and-subsequent briefing payloads drop ≥ 50%
in byte size.

### Step 7 — Build Lever G (verification & monitoring)

Stand up a daily measurement cron + a gateway-events dashboard.

Effort: 1-2 sessions.
Exit criterion: token spend is observable per-day without manual
script invocation; anomalies (a worker burning ≥ 2× baseline) fire
an event the operator can act on.

## What this plan deliberately does NOT include

- **Dropping codex for a different CLI.** The token bill is
  structural to LLM-dispatched coding work, not codex-specific.
  Switching CLIs swaps one cost source for another.
- **Building a code-graph index for prompt enrichment.** The
  `code_node` / `code_edge` schemas exist and are unused;
  populating them is a separate project. Lever D's word-overlap
  scorer captures most of the value at ~1% of the effort.
- **Reducing the model's own reasoning effort via prompt
  engineering.** That's flaky and provider-specific; Lever B
  (model tiering) achieves the same outcome more reliably by
  using smaller models for routine work.
- **Switching providers for routine tasks** (e.g. Anthropic for
  routine, Azure OpenAI for complex). Out of scope; this plan
  stays within the Azure footprint deployed in 0.1.16-0.1.18.

## Open decisions (answered during implementation, not blocking)

1. **Where does `task_complexity` get set?** Probably in the
   planning ledger when the task is created (the ledger knows
   whether the task is routine maintenance vs novel design). The
   front-door shouldn't have to know.
2. **Default `task_complexity` value.** Conservative: `complex`
   (so unspecified tasks keep current behaviour). Aggressive:
   `routine` (so unspecified tasks get the cheap tier by default).
   The aggressive default saves more tokens but risks misrouting;
   the conservative default saves only tokens for tasks that
   explicitly opt in.
3. **Escalation rate cap parameters.** 30% threshold over what
   window? Suggest 30% over the trailing 50 dispatches per CLI
   family; adjustable via env var.
4. **Re-measurement frequency.** Daily during this rollout
   (Steps 1-6), weekly thereafter.

## How to validate this plan delivered

Run the measurement script three times:

1. **Before any of Steps 2-6** — establishes the post-A baseline.
   Should already show ~20-30% reduction from the pre-A baseline.
2. **After Steps 2 and 3** — should show ~50-65% cumulative
   reduction from the pre-A baseline.
3. **After all steps** — should show ≥ 65% cumulative reduction,
   landing under the 500k/day target.

If any of those three checkpoints comes in materially below the
range, stop and investigate before continuing. Projections that
miss by > 10 percentage points usually mean an assumption was wrong
and continuing without diagnosing wastes the next step's effort.

## Document maintenance

- This document supersedes none of `token-spend-reduction.md`. The
  earlier doc remains the authoritative source for the Change 1
  proposal that 0.1.19 shipped.
- Update this document after each step completes with: the
  measurement result, what was learned, and whether the projection
  held. Treat it as a working roadmap, not a finished plan.
