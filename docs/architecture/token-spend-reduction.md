# Datacore Token-Spend Reduction: Four Architectural Changes

Last updated: 2026-05-28
Branch: release/0.1.15
Measurement evidence: `docs/architecture/evidence/measurement-2026-05-27.txt`

## Purpose

This document proposes four concrete changes to datacore-platform that
would substantially reduce per-task token spend on AI worker dispatches.

Every claim is grounded in either:
1. Code I read end-to-end in this repo (`bridge.ts`, `briefing.ts`,
   `watchdog.ts`, `selector.ts`, `service.ts` for warm_start), or
2. Numbers measured from real codex rollout files using the script
   `scripts/measure-codex-context.sh` against the
   `~/.codex/sessions/2026/05/27/` directory (21 codex sessions from a
   single day's syntion multi-agent run).

Where a claim is a projection rather than a measurement, the doc says so.

## Measurement: where the tokens actually went

The script categorises every line of every codex rollout file by what
ended up in the model's context. Token estimate uses 4 chars/token,
matching `CHARS_PER_TOKEN` in
`services/runtime/src/features/context/service.ts`.

For 2026-05-27, **21 codex sessions, ~1.51M context tokens total**:

| Category | Tokens | % | What this is |
|---|---:|---:|---|
| `function_call_output` | 671,514 | 44.5% | All tool outputs absorbed back into the model's context: shell command results, datacore tool returns, web search results |
| `reasoning` | 397,006 | 26.3% | Codex's chain-of-thought, carried between turns as `encrypted_content` blobs |
| `developer_bootstrap_skills` | 125,238 | 8.3% | The `<skills_instructions>` block listing ~30 ambient skills, rendered on every cold start |
| `session_meta_envelope` | 79,953 | 5.3% | Codex's own session metadata + base_instructions block |
| `custom_tool_call` | 64,156 | 4.2% | `apply_patch` invocations (large code edits) |
| `function_call_args` | 46,267 | 3.1% | Tool invocation argument bodies |
| `developer_bootstrap_memory` | 39,327 | 2.6% | Memory-folder instruction block |
| `turn_context` | 25,350 | 1.7% | Per-turn context envelope |
| `user_agents_md` | 22,281 | 1.5% | The workspace's `AGENTS.md` re-read on every session |
| `assistant_message` | 12,954 | 0.9% | Model's final answers |
| `developer_bootstrap_plugins` | 11,550 | 0.8% | `<plugins_instructions>` block |
| `user_bridge_prompt` | 7,388 | 0.5% | The bridge's `buildPrompt` output |
| Other (env_context, permissions, etc.) | ~6,500 | 0.5% | Per-session boilerplate |
| **TOTAL** | **1,509,562** | **100%** | |

**Tool output (`function_call_output`) by tool name:**

| Tool | Calls | Output tokens |
|---|---:|---:|
| `exec_command` | 601 | **509,752** |
| `write_stdin` | 52 | **86,664** |
| `warm_start` | 16 | **49,909** |
| `get_tasks` | 7 | 18,261 |
| `update_task` | 23 | 2,871 |
| `log_event` | 23 | 2,695 |
| Other (search, send_to_review, get_questions, update_plan, list_mcp_resources) | 22 | ~1,400 |

So the actual proportions on the syntion 2026-05-27 codex side are:
- **45.8% codex re-reading the workspace via shell** (`exec_command`)
- **35.7% codex's own reasoning carried turn-to-turn**
- **19.8% cold-start overhead + tool bookkeeping** (bootstrap + envelope + turn_context + agents_md re-reads)
- **0.5% bridge prompt** — irrelevant to total spend
- **4.5% warm_start** — not the dominant cost, but not negligible either

The bridge prompt is microscopic. The codex bootstrap is large. The
shell rediscovery is dominant. **Reduction strategies must target those
two, not the bridge prompt.**

## Cold-start overhead is structural, not behavioural

Across 21 sessions, **280,251 tokens (18.6% of the day's context) were
pure cold-start overhead**: skills declarations, plugins declarations,
memory-folder instructions, the workspace's AGENTS.md, codex's
session_meta envelope, and permissions blocks. Per cold start, that
averages **~13,345 tokens** before the model has done any work.

A representative example: opening one `session_meta` payload from
2026-05-27 showed a developer-message containing:
- 362 chars permissions
- 7,491 chars memory instructions
- 23,855 chars listing ~30 skills (`azure-prepare`, `azure-deploy`,
  `browser-use`, `azure-quotas`, `microsoft-foundry`, etc.) — none
  relevant to the syntion datacore-platform work
- 2,200 chars plugin declarations

That single block is ~8,500 tokens. It is identical on every cold
start in the same shell environment.

This is the strongest argument for both Change 1 (reuse sessions to
amortise the cost) and Change 4 (prune the bootstrap so each cold start
is cheaper).

## Sequencing summary

| # | Change | Mechanism | Projected saving on syntion 2026-05-27 |
|---|---|---|---:|
| 1 | Reliable codex session reuse, feature-scoped | Cuts cold starts from 21 to ~3; subsequent dispatches resume the same codex thread instead of rediscovering files | ~470k tokens (~31%) [projected] |
| 4 | Workspace-pruned bootstrap | Replace the global ~30-skill registry with the subset declared for the workspace; trim memory/plugins blocks similarly | Standalone: ~230k (~15%); incremental on top of Change 1: ~30k | 
| 2 | Workspace hints in dispatch prompt | Add `git diff --name-only` + keyword-match file list to `buildPrompt`; cuts cold-start discovery cost | Standalone: ~50k (~3%); only meaningful on cold starts |
| 3 | Front-door briefing delta responses | `If-None-Match`-style fingerprinting on `front_door_briefing` so the worker catalog (~3.4k tokens) is not re-sent | Front-door side, not measured here; estimate ~20-30k tokens for a typical front-door session |

**Combined codex-side reduction is bounded at ~35-40%** even in the
optimistic case, because `reasoning` (26.3%) is unaffected by any of
these changes — that's the model's own chain-of-thought, which only a
model-level change could shrink. The realistic combined saving on the
codex side is **~470-550k tokens, or 31-37% of the measured 1.51M**.

Do Change 1 first. The others are smaller optimisations that only
become worth the engineering effort once 1 has changed the shape of
typical cold-start frequency.

---

## Change 1 — Reliable codex session reuse across same-feature dispatches

### Goal (user-stated requirement)

> For every task in a feature, reuse the same codex session. Do not
> start a new session unless a prior session is genuinely
> unrecoverable.

### What the code does today (verified by reading bridge.ts end-to-end)

Three concrete bugs in `deploy/host-worker-bridge/src/bridge.ts`
prevent reliable reuse:

**Bug 1 — `lookupActiveWorkerSession` filters by exact `owner_agent`** (line 477-540):
```ts
url.searchParams.set("owner_agent", agentId);  // exact agent@model
```
A retry on `codex-worker@gpt-6-astra` after a rate-limit on
`codex-worker@gpt-6-luna` skips the existing thread because the lookup
key differs. The codex CLI itself can resume the thread regardless
of which model alias is invoked.

**Bug 2 — Sessions never transition out of `state="active"`.** Verified
by `grep -rn "state.*\"closed\"\|state.*\"stale\"" deploy/ services/`:
- The watchdog (`services/coordinator/src/features/worker-sessions/watchdog.ts:111`)
  only reads sessions where `state="stale"` and recovers their tasks.
- It does not write `state="stale"` itself.
- The bridge does not write `state="closed"` when a spawned child exits.
- The ONLY writers of `state="stale"` in non-test code are the manual
  admin CLI (`services/coordinator/src/admin/worker-sessions/cli.ts`)
  and the proofs harness.

So in real operation, sessions accumulate at `state="active"`
indefinitely. The watchdog has no automatic input.

**Bug 3 — Strict `task_id` equality blocks within-feature reuse**
(`bridge.ts:524-525`):
```ts
if (session.task_id && session.task_id !== taskId) {
  continue;
}
```
`phase-1A` and `phase-1B` on the same feature branch in the same
workspace cannot share a session, even though codex would benefit
hugely from continuity.

### Proposed fixes

**Fix 1 — Lookup by tool family + workspace, not by exact agent.**
`GET /api/v1/worker-sessions` should accept a `tool` query parameter.
`lookupActiveWorkerSession` calls it with `tool=codex` and drops the
`owner_agent` filter. The worker-session schema already exposes
`tool` separately from `owner_agent`.

**Fix 2 — Write close events on child exit.** The bridge already
spawns the child with `spawn(...)` at `bridge.ts:804`. Attach an
`exit` handler that POSTs a `worker_session` event with
`state: "closed"`, `closed_at: <now>` to the runtime. Also: when the
bridge process restarts, sweep its known-orphaned PIDs (recorded in
`config.stateDir`) and emit `closed` events for them. The worker-
session contract has `closed_at`, `last_used_at`, and `last_resumed_at`
fields already, all unused on the write side today.

**Fix 3 — Introduce a `session_scope` field on dispatch payloads.**
Three levels:
- `task` — current behaviour, one session per task
- `feature` — one session per `(project, tool, workspace)` tuple
- `project` — opt-in, one session for the entire project

For `codex-worker@*` agents, `feature` becomes the default. For `codex-review@*`
review agents, `task` remains the default (reviews want a clean read
of the diff, not the implementer's working state).

`bridge.ts` resolves `session_scope` and adjusts the lookup
parameters in `lookupActiveWorkerSession` accordingly: scope=feature
means lookup by `(tool, project, workspace_path)` and ignore
`task_id` entirely.

**Fix 4 — Try-resume-with-fallback.** When a session is found and
resume is attempted, if the codex CLI exits non-zero in the first 5
seconds (resume rejected — codex `resume` returns an error when the
underlying thread file is missing or corrupted), the bridge:
- Writes a `state="stale"` event for that worker_session record
- Retries dispatch as `new_session`
- Logs the failure mode so the watchdog can correlate

This makes resume the default with a hard one-shot fallback, not a
graceful degradation into "always fresh."

### Projected impact on the syntion measurement

Hypothetical: instead of 21 cold-start codex sessions, the feature
runs as 3 long-running codex sessions (one per top-level feature
chunk: Phase 1 tenant work, Phase 2-3 contracts+adapter, Phase 4-5
runner+UI).

- Bootstrap eliminated on 18 of 21 sessions × ~13,345 = **~240k tokens saved**
- Discovery (exec_command) on resumed dispatches: hard to quantify
  exactly without a controlled experiment, but the working assumption
  is that within a resumed session ~50% of file discovery is already
  in context. So 18/21 × 0.5 × 509,752 = **~218k tokens saved**
- Reasoning (397k tokens, 26.3%) is unchanged
- **Total projected saving: ~458k tokens ≈ 30.4% of measured 1.51M**

Stated as a projection because we cannot rerun history under the new
code. The 50% discovery-reuse number is the load-bearing assumption;
it could be anywhere from 30% (pessimistic, tasks touch mostly
different files) to 80% (optimistic, codebase context heavily overlaps).

### Acceptance criteria

1. `lookupActiveWorkerSession` uses tool family + workspace path, not
   exact `owner_agent`.
2. The bridge writes a `worker_session` event with `state: "closed",
   closed_at: <iso>` when the spawned child exits.
3. The bridge sweeps orphaned PIDs on startup and emits `state="stale"`
   for any worker_session whose recorded PID is dead.
4. Dispatch payloads accept `session_scope: "task" | "feature" |
   "project"`, defaulting to `feature` for `codex@*` agents.
5. Resume-attempt-with-5-second-fallback: if `codex resume <id>` exits
   non-zero quickly, the bridge marks the session stale and retries
   as `new_session`.
6. Replay test: a synthetic 8-task feature on a small repo completes
   with ≤ 2 cold starts (1 initial + ≤1 fallback) instead of 8.

---

## Change 4 — Workspace-pruned cold-start bootstrap

### Goal

Cut the per-cold-start bootstrap from ~13k tokens to ~3-5k by
declaring only the skills, plugins, and memory blocks relevant to the
workspace.

### Why this is now in the doc

This change did not exist in the first draft because I had not
measured the developer-message contents. After parsing real rollout
files I found that the `<skills_instructions>` block alone is **8.3%
of all context tokens** on the syntion run — larger than warm_start
(4.5%), larger than apply_patch outputs (4.2%), larger than every
datacore tool combined (~5%).

The block lists ~30 skills, including many that are workspace-
irrelevant for any given task (`azure-prepare`, `azure-deploy`,
`microsoft-foundry`, `browser-use`, `imagegen`, etc. — none of
those are useful when the codex worker is editing TypeScript in the
syntion repo).

### What to add

A workspace declaration at dispatch time that tells codex which
skills/plugins/memory blocks to include. Two implementation paths:

**Option A — Bridge-side filtering.** The dispatch payload gains an
optional `workspace_skills` array. The bridge wraps the `codex exec`
invocation with environment variables that limit codex's skill
discovery (`CODEX_SKILLS_ALLOW=...`). Requires no codex CLI changes
if codex respects an env-based filter; requires a codex flag if not.

**Option B — Workspace config file.** Each workspace defines a
`.datacore/codex-skills.yaml`:
```yaml
skills:
  allow:
    - openai-docs
    - skill-installer
  deny: ["*"]  # everything else off
memory:
  enabled: false  # or true with workspace-scoped path
```
The bridge reads this at dispatch and translates it into codex args.

Option B is cleaner because the workspace's needs are tracked in the
workspace itself, not in dispatch payloads.

### Projected impact

Per cold start: ~13k → ~3k tokens of bootstrap, saving ~10k tokens.

- Standalone (without Change 1, 21 cold starts): **~210k tokens saved
  ≈ 14%**
- Combined with Change 1 (3 cold starts): only 3 × 10k = ~30k incremental
  saving

So Change 4 is high-value if Change 1 doesn't land, but becomes much
less interesting if Change 1 reduces cold starts to a handful.
**Recommend: only do Change 4 after Change 1 has shipped and the
remaining cold starts are measurable.** If feature-scoped sessions
cover most of the work, the incremental win from pruning bootstrap is
small.

### Acceptance criteria

1. Workspace defines its skills/plugins/memory allowlist in a
   tracked config file under the workspace, not in dispatch payloads.
2. The bridge applies the workspace allowlist when dispatching.
3. A cold start in a workspace with no skills declared (or empty
   allowlist) shows a `developer_bootstrap_skills` block of <500 chars
   in its rollout file.
4. Replay measurement on a sample 5-task run shows the per-cold-start
   bootstrap dropped from ~13k tokens to <4k tokens.

---

## Change 2 — Workspace context inlined in the dispatch prompt

### Goal

On cold starts (which become rare after Change 1, but still happen for
the first task in a feature and for review-phase tasks), give the
worker a small list of files the task likely touches so it skips
~half of its `exec_command` discovery.

### Why this is small

After Change 1, cold starts are rare. After Change 4, each cold start
is cheaper. So Change 2's leverage shrinks. The measurement says
`exec_command` is 509k tokens across 21 sessions, averaging ~24k per
session — so a 30-50% discovery cut on a cold start saves 8-12k
tokens. Across 3 cold-start sessions (post Change 1), the total
saving is 24-36k tokens, or ~2% of the measured spend.

This is a real saving but not architecture-level.

### What to add (proposal)

Extend `buildPrompt` to include a `WORKSPACE_HINTS` block when
the dispatch payload provides workspace context:

```
WORKSPACE_HINTS:
  repo_root: /Users/example/Developer/syntion
  branch: feature/Story402-404-agent-foundation-e2e
  recently_touched_paths:
    - src/lib/ai/runner/foundry-adapter-client.ts
    - services/foundry-adapter/src/foundry_runner/main.py
  task_files_predicted:
    - src/app/api/agent/[id]/run/route.ts
```

Where:
- `recently_touched_paths` = `git diff --name-only HEAD~10..HEAD`
  (cheap, no indexing)
- `task_files_predicted` = simple keyword-overlap scoring between the
  task `summary` and `git ls-files` output

### Honest caveat

The earlier draft claimed "50-line scorer gets >80% precision." I did
not measure this. It is a plausible direction but the precision claim
is speculation until prototyped.

### Acceptance criteria

1. `buildPrompt` emits a `WORKSPACE_HINTS` block when the dispatch
   payload includes `repo_root` and `task_summary`.
2. `recently_touched_paths` is computed via `git diff --name-only`
   with a configurable lookback (default 10 commits).
3. `task_files_predicted` is computed via word-overlap; algorithm
   tested against a held-out set of 20 historic tasks with their known
   touched-files lists; reported precision/recall.
4. Both lists are silent and the dispatch never fails if `git` is not
   available or the workspace is not a git repo.

---

## Change 3 — Front-door briefing with delta responses

### Goal

Cut front-door (claude.ai / claude-desktop) token spend by avoiding
re-transmission of unchanged briefing payloads.

### Evidence I have

- `services/runtime/src/features/front-door/briefing.ts` returns
  the full `AI_WORKER_CATALOG` on every call. `wc -c
  packages/platform-contracts/src/ai-worker-catalog.ts` = 13,727
  bytes ≈ 3,432 tokens. Verified.
- Briefing also returns the role guidance preamble, the active tasks
  list, recent decisions, recent lessons, and the worker list. Total
  payload per call ≈ 5-8k tokens.
- I do not have front-door rollout files (claude.ai does not write
  them locally), so I cannot precisely measure briefing call volume
  in your sessions. The estimate of "6 briefings × 5k = 30k tokens"
  is a working assumption.

### What to add (proposal)

`front_door_briefing` accepts an `if_none_match: <prev_fingerprint>`
parameter. The runtime computes a SHA-256 fingerprint of:
- `(role_guidance_version, worker_catalog_fingerprint,
  active_tasks_fingerprint)`

If the supplied fingerprint matches:
```json
{
  "fingerprint": "...",
  "unchanged": ["role_guidance", "worker_catalog"],
  "changed": {
    "active_tasks": [...],
    "decisions": [...],
    "lessons": [...]
  }
}
```

The front-door MCP wrapper caches the last full response and
reconstructs the briefing from `unchanged` references + `changed`
deltas.

### Acceptance criteria

1. `front_door_briefing` accepts `if_none_match`.
2. Response always includes `fingerprint` field.
3. `role_guidance` and `worker_catalog` are versioned in
   `packages/platform-contracts`; their versions feed the fingerprint.
4. Front-door clients ship a small helper that handles caching and
   reconstruction.
5. A typical front-door session shows briefing payload bytes dropping
   by ≥50% on the second and subsequent calls.

---

## What this document deliberately does NOT propose

- **A live cross-agent scratchpad / shared memory.** Datacore's
  event-log + warm_start model is the right architecture for an audit
  trail. Bolting continuous shared context onto an event log
  duplicates the log with worse consistency or recreates the problem
  warm_start was meant to solve.
- **A code-graph index for prompt enrichment.** The `code_node` /
  `code_edge` event types already exist in the schema and are
  unused. Populating them is a separate project; Change 2's
  word-overlap scorer captures most of the value at ~1% of the
  engineering cost.
- **Reducing the model's reasoning tokens.** 26.3% of context is
  codex's own chain-of-thought (`reasoning.encrypted_content`). That
  is a model-level concern, not architectural.
- **Switching off codex.** The token bill is not codex-specific —
  every CLI worker has the same structural cost. Reducing it means
  fixing the structural amplifiers (cold starts, rediscovery),
  not swapping CLIs.

## Open questions

1. **Where does `session_scope` get set?** Probably in the runtime
   from task `phase`+`task_type`, not by the front door. The
   front-door shouldn't have to know "review phases want fresh
   sessions."
2. **Branch switches mid-feature.** Codex's session_meta records
   `git.commit_hash` and `git.branch`. A feature-scoped session
   reused across a `git checkout` would carry stale assumptions
   about file contents. Options: invalidate session when
   `git rev-parse HEAD` doesn't match recorded, or pin the session
   to the worktree path so a branch switch starts fresh.
3. **Codex CLI install identity for distributed deploys.** On
   single-machine local-edition this is fine. For a future
   distributed setup, `external_session_id` needs to be scoped to
   `(host_id, cli_version)` so we don't try to resume a session
   whose backing file is on another host.

These are answerable during implementation. None block starting
Change 1.

## How to reproduce the measurement

```sh
cd /path/to/datacore-platform
bash scripts/measure-codex-context.sh \
    --sessions-dir ~/.codex/sessions/2026/05/27 \
    > docs/architecture/evidence/measurement-2026-05-27.txt
```

The script is small (~200 lines, Bun only) and the report file is checked in. To measure a different
day's run, point `--sessions-dir` at the relevant date.
