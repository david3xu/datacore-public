# AI-Team Worker Bundle

This is the dispatch-oriented Coordinator worker bundle for the local
AI-team tools currently on hand.

It is intentionally narrow:

- Coordinator owns polling, claim, route selection, retry, escalation,
  and Runtime audit
- the legacy office remains only the worker-launch substrate
- the bundle is **profile-driven**, so operators can inspect exactly
  which agent target, command, env allowlist, timeout, and retry policy
  each worker uses

This document does **not** replace the current `DCP-PL4-6` /
`DCP-MIG13` operational cutover path. For the supported host-bridge
operator surface, use
[Private record excluded](../../../../docs/public-source-scope.md)
and
[services/coordinator/deploy/ai-team/executors.host-bridge.example.json](../../deploy/ai-team/executors.host-bridge.example.json).
This note remains the bundle reference for the mixed-worker
dispatch/proof path that still uses the legacy launcher directly.

## Bundle files

- Dispatch/proof profiles:
  [services/coordinator/deploy/ai-team/executors.ai-team.example.json](../../deploy/ai-team/executors.ai-team.example.json)
- Generic worker wrapper:
  [deploy/workers/ai-team/dispatch-to-ai-agent.sh](../../../../deploy/workers/ai-team/dispatch-to-ai-agent.sh)
- Codex resume-capable worker:
  [deploy/workers/ai-team/codex-resume-worker.sh](../../../../deploy/workers/ai-team/codex-resume-worker.sh)
- Operator session inspector:
  [scripts/worker-session-inspect.sh](../../scripts/worker-session-inspect.sh)
- Operator session state writer:
  [scripts/worker-session-set-state.sh](../../scripts/worker-session-set-state.sh)
- Proof override:
  [services/coordinator/deploy/compose/docker-compose.ai-team-proof.override.yml](../../deploy/compose/docker-compose.ai-team-proof.override.yml)

## Supported profiles

The shipped example set contains:

- `ai-team-claude-desktop`
- `ai-team-codex`
- `ai-team-gemini`

`ai-team-claude-desktop` and `ai-team-gemini` stay on the generic
dispatch wrapper. `ai-team-codex` is now the first
resume-capable profile and uses the dedicated Codex worker.

## Operator contract

Common execution rules:

- `working_directory`:
  `.`
- `timeout_seconds`:
  `30`
- `retry_budget`:
  `1`
- `max_parallelism`:
  `1`

Dispatch-only profiles keep the env allowlist intentionally small:

- `DATACORE_LEGACY_OFFICE_ROOT`
  required; points at the mounted legacy office root that still holds
  `scripts/dispatch-to.sh`
- `DATACORE_LEGACY_DISPATCH_DRY_RUN`
  optional; proof-only safety switch that tells the legacy dispatcher to
  print the handoff rather than wake a real AI surface

The Codex profile is different on purpose. It needs enough local shell
state to run the real `codex` CLI, a Runtime URL for worker-side state
writes, and a forwardable Coordinator Runtime token so the host-bridge
acceptance update can mark the task `in_progress` immediately:

- `PATH`, `HOME`, `CODEX_HOME`
- model-provider credentials such as `AZURE_SYNTION_API_KEY`
- `WORKER_RUNTIME_URL`, `WORKER_RUNTIME_TOKEN`
- `DATACORE_RUNTIME_BEARER_TOKEN`
- optional override: `DATACORE_WORKER_RUNTIME_PACKAGE`
  (defaults to `@datacore/worker-runtime`)
- optional override: `DATACORE_CODEX_BIN`

Why the extra Runtime token exists:

- `dispatch-via-host-bridge.sh` now writes the first
  `task_update(status=in_progress)` itself as soon as the host bridge
  accepts the wake
- deploy worker scripts route those Runtime task/event writes through
  `@datacore/worker-runtime` rather than owning direct Runtime endpoint
  wiring
- that update uses the Coordinator token plus
  `X-Datacore-Forwarded-Agent: <target-agent>` so Runtime attributes the
  write to the real worker identity without requiring a separate
  per-worker proxy token inside Coordinator
- this prevents the old lease-expiry redispatch loop where the worker
  was already running on the laptop but Runtime still showed the task as
  `created`

## Session-capable profile fields

Coordinator now understands two optional executor-profile fields for the
session-continuity follow-on:

- `session_policy`
  `new_session` (default) or `resume_if_possible`
- `worker_tool`
  required when `session_policy` is `resume_if_possible`; matches the
  Runtime `worker_session.tool` value to query

When a profile uses `resume_if_possible`, Coordinator asks Runtime for
the latest `(project, owner_agent, tool)` session snapshot and then
passes the selection into the child process as environment variables:

- `DATACORE_SESSION_DISPATCH_MODE`
  `resumed` or `new_session`
- `DATACORE_SESSION_FALLBACK_REASON`
  present on `new_session` fallback (`missing_session`,
  `stale_session`, `closed_session`, `resume_unsupported`)
- `DATACORE_EXTERNAL_SESSION_ID`
  present when Coordinator selected `resumed`
- `DATACORE_WORKER_SESSION_EVENT_ID`
  the Runtime `worker_session` event used for the resumed selection
- `DATACORE_SESSION_OPENED_AT`
  the original `opened_at` timestamp from Runtime so the worker can
  preserve it when appending the refreshed snapshot
- `DATACORE_WORKER_TOOL`
  the tool key Coordinator matched

The generic ai-team wrapper still ignores these fields on purpose.
`ai-team-codex` is the exception: its dedicated worker now consumes
them and persists the resulting Codex thread id back to Runtime as a
`worker_session` event.

## Operator session controls

The shipped operator surface for resume-capable sessions is still
intentionally small and proof-backed:

- inspect the latest Runtime-owned session snapshot for a worker tool
- mark that snapshot `stale` when the next task must start fresh
- mark that snapshot `closed` when the session is intentionally retired

The helpers are:

- `bash scripts/worker-session-inspect.sh`
- `bash scripts/worker-session-set-state.sh`

Example:

```bash
bash scripts/worker-session-inspect.sh \
  --runtime-url "$DATACORE_RUNTIME_URL" \
  --runtime-token "$DATACORE_RUNTIME_BEARER_TOKEN" \
  --project "$WORK_PROJECT" \
  --owner-agent codex \
  --tool codex
```

Recovery rule:

- operators do not resume Codex directly through Coordinator
- operators change Runtime-owned session state
- the next routed task reads that state and either dispatches as
  `resumed` or falls back to `new_session`

## Required operator setup

1. make the legacy office available to Coordinator
2. copy the example profile file to the configured executor registry
3. set `DATACORE_EXECUTOR_CONFIG_PATH` to that copied file
4. for the Codex profile, ensure the Coordinator host can execute the
   `codex` launcher and that the worker token has `events:write`

Minimal example:

```bash
export DATACORE_LEGACY_OFFICE_ROOT=/Users/example/Developer/datacore
cp services/coordinator/deploy/ai-team/executors.ai-team.example.json ./executors.json
export DATACORE_EXECUTOR_CONFIG_PATH=executors.json
export WORK_PROJECT=ai-team
export DATACORE_COORDINATOR_PROJECT_SCOPE=ai-team
```

Routing rule:

- create Runtime tasks in project `ai-team`
- set `assigned_to` to the worker identity you want Coordinator to wake

Coordinator must poll the same Runtime project:

- set `DATACORE_COORDINATOR_PROJECT_SCOPE=ai-team` in the Coordinator environment
- if you omit that, Coordinator fails configuration instead of selecting a default project

Example:

```json
{
  "project": "ai-team",
  "assigned_to": "claude-desktop"
}
```

## Proof

Executable proof:

```bash
bun run ai-team-bundle-proof
```

That proof:

1. boots the Runtime + Coordinator compose stack
2. restarts Coordinator with the shipped ai-team profiles
3. mounts the legacy office read-only
4. enables `DATACORE_LEGACY_DISPATCH_DRY_RUN=1`
5. creates a real Runtime task assigned to `claude-desktop`
6. waits until Runtime shows `coordination_claimed` and
   `coordination_dispatched` for that exact task

The bundle therefore has two truthful proof levels:

- `bun run ai-team-bundle-proof`
  dispatch-only proof for the public mixed-worker bundle
- `bun run codex-session-proof`
  cross-component proof for the Codex-only continuity path: first task
  creates a session, second task resumes it, third task proves
  `stale_session` fallback back to `new_session`
- `bun run codex-session-ops-proof`
  operator proof for the same Codex-only path: inspect latest session,
  mark it stale through Runtime, then prove the next task falls back to
  `new_session` with `stale_session` recorded in audit
- `tests/integration/codex-resume-worker.integration.test.ts`
  deterministic adapter proof that Codex creates a session on first run,
  resumes the same thread id on the next run, and falls back cleanly
  when resume input is missing or stale

What is still **not** claimed here is generic worker continuity.
Claude, Gemini, Copilot, VS Code, Cursor, and Gateway-integrated paths
remain dispatch-based until each gets its own proof.
