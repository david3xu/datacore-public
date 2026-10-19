# Datacore Coordinator Operator Runbook

This runbook covers the shipped Platform-3 MVP:

- Runtime task polling
- atomic task claim
- CLI executor dispatch
- Runtime audit events for dispatch / failure / escalation

## Prerequisites

- Datacore Runtime reachable over HTTP
- a Coordinator agent token created in Runtime with scopes:
  - `tasks:read`
  - `tasks:write`
  - `events:read`
  - `events:write`
  - `forward_identity`
- one or more worker agent tokens if worker scripts need to write
  `task_complete`, `task_block`, or `task_fail`
- Bun available on the coordinator host

## Install

```bash
bun install
```

## Required environment

```bash
export DATACORE_RUNTIME_URL=http://127.0.0.1:4100
export DATACORE_RUNTIME_BEARER_TOKEN=dc_...
export DATACORE_COORDINATOR_AGENT_ID=coordinator-main
export DATACORE_EXECUTOR_CONFIG_PATH=executors.json
export DATACORE_HTTP_PORT=44110
```

Optional tuning:

```bash
export DATACORE_POLL_INTERVAL_SECONDS=10
export DATACORE_TASK_BACKOFF_MAX_SECONDS=60
export DATACORE_TASK_SCAN_LIMIT=100
export DATACORE_TASK_LEASE_SECONDS=900
export DATACORE_RUNTIME_CA_CERT_PATH=/etc/datacore/runtime-ca.pem
```

Discovery rules:

- Runtime location is always explicit via `DATACORE_RUNTIME_URL`
- no localhost fallback is inferred
- no Docker service-name discovery is inferred
- no service-mesh discovery is assumed
- if `DATACORE_RUNTIME_CA_CERT_PATH` is set, Runtime URL must use
  `https://` and the CA file must be readable and non-empty

## Executor profile

`DATACORE_EXECUTOR_CONFIG_PATH` points to a JSON array. MVP supports
`mode: "cli"` only.

Example:

```json
[
  {
    "executor_id": "worker-cli",
    "mode": "cli",
    "target_agent": "worker-alpha",
    "projects": ["customer-a"],
    "command": ["/opt/datacore-workers/worker-alpha.sh"],
    "env_allowlist": ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
    "timeout_seconds": 120,
    "retry_budget": 3,
    "max_parallelism": 1,
    "working_directory": "/opt/datacore-workers"
  }
]
```

Field meaning:

- `executor_id`: stable audit identifier written into
  `coordination_dispatched` and `coordination_failed`
- `target_agent`: worker identity used for routing and forwarded audit
  attribution
- `projects`: optional filter; omit to accept any project
- `command`: executable plus arguments
- `env_allowlist`: only these parent env vars flow into the child
  process
- `session_policy`: `new_session` (default) or `resume_if_possible`
- `worker_tool`: required when `session_policy` is
  `resume_if_possible`; used to query Runtime `worker_session` state
- `timeout_seconds`: hard kill bound for runaway workers
- `retry_budget`: max automated attempts before Coordinator emits
  `coordination_escalated` and stops retrying this task until manual
  reset; defaults to `3` if omitted
- `max_parallelism`: concurrent run cap for this profile
- `working_directory`: optional child-process cwd

For resume-capable Codex profiles, the worker token used by the child
process must include `events:write` as well as any task scope the worker
needs. The worker adapter itself appends the refreshed `worker_session`
snapshot after each Codex run.

Proof:

```bash
bun run codex-session-proof
```

This boots Runtime + Coordinator, routes two real sequential tasks
through the shipped Codex profile, proves `new_session` on the first
dispatch and `resumed` on the second, then marks that session stale and
proves the fallback dispatch returns to `new_session`.

Operator recovery proof:

```bash
bun run codex-session-ops-proof
```

This reuses the same Codex continuity stack, inspects the latest
Runtime-owned worker session, marks it stale through the operator helper,
then proves the next routed task falls back to `new_session` and records
`stale_session` in Runtime audit.

## Start

```bash
bun run start
```

## Health and readiness

Coordinator exposes two unauthenticated probe endpoints:

- `GET /health` — lightweight process liveness
- `GET /ready` — readiness gate

Readiness is `200` only when both checks pass:

1. Coordinator can authenticate to Runtime over a protected API call
2. the executor registry loaded successfully at startup

If Runtime is unreachable or the executor registry failed to load,
`/ready` returns `503` with per-check detail.

## Honest execution guardrails

Coordinator now preflights worker Runtime targets before dispatch when a
profile allowlists `WORKER_RUNTIME_URL`. If that value does not match the
Coordinator Runtime URL, dispatch is refused, Runtime receives
`coordination_failed` / `coordination_escalated` events with
`worker_mcp_target_mismatch`, and the task is blocked with visible
evidence.

A worker process that exits `0` without writing stdout or stderr is
treated as `executor_silent_success`, not a successful completion. When
that failure escalates, Coordinator writes a Runtime `task_block` event so
front-door users do not see an indefinitely active task with no evidence.

## How workers complete tasks

Coordinator does **not** write success events. The worker process is
responsible for writing domain closure such as `task_complete`.

Typical worker pattern:

1. read `DATACORE_TASK_ID` and `DATACORE_TASK_PROJECT`
2. perform work
3. call Runtime `PATCH /api/v1/tasks/{task_id}` with the worker's own
   bearer token and `status: "completed"` (or `blocked` / `failed`)

If a worker cannot write back to Runtime, operators will still see
`coordination_dispatched`, but not domain success closure.

## Inspect and recover Codex worker sessions

Only the shipped Codex profile currently has a proof-backed resumed
session path. Operators manage that state through Runtime, not through a
Coordinator-local cache.

Inspect the latest session snapshot:

```bash
bash scripts/worker-session-inspect.sh \
  --runtime-url "$DATACORE_RUNTIME_URL" \
  --runtime-token "$DATACORE_RUNTIME_BEARER_TOKEN" \
  --project "$WORK_PROJECT" \
  --owner-agent codex \
  --tool codex
```

Useful flags:

- `--raw` prints the raw Runtime JSON payload
- `--limit <n>` returns more than one recent session snapshot
- `--state active|stale|closed` filters by Runtime session state

Mark the latest session stale so the next task starts fresh:

```bash
bash scripts/worker-session-set-state.sh \
  --runtime-url "$DATACORE_RUNTIME_URL" \
  --runtime-token "$DATACORE_RUNTIME_BEARER_TOKEN" \
  --project "$WORK_PROJECT" \
  --owner-agent codex \
  --tool codex \
  --external-session-id "$SESSION_ID" \
  --opened-at "$OPENED_AT" \
  --task-id operator-session-reset-001 \
  --state stale
```

Close a session explicitly:

```bash
bash scripts/worker-session-set-state.sh \
  --runtime-url "$DATACORE_RUNTIME_URL" \
  --runtime-token "$DATACORE_RUNTIME_BEARER_TOKEN" \
  --project "$WORK_PROJECT" \
  --owner-agent codex \
  --tool codex \
  --external-session-id "$SESSION_ID" \
  --opened-at "$OPENED_AT" \
  --task-id operator-session-close-001 \
  --state closed
```

Recovery semantics:

- `stale` means the next routed task must create a new external session
- `closed` means the old session is retired and cannot be resumed
- operators do not attach Coordinator directly to a chosen Codex thread;
  the next task proves recovery by normal routing through Runtime state

## Observe coordination events

Read audit evidence from Runtime:

```bash
curl -sS "$DATACORE_RUNTIME_URL/api/v1/events?project=customer-a&type=coordination_claimed&limit=20" \
  -H "Authorization: Bearer $DATACORE_RUNTIME_BEARER_TOKEN"
```

Useful event types:

- `coordination_claimed`: Runtime wrote the lease-acquisition fact
- `coordination_dispatched`: Coordinator handed work to an executor
- `coordination_failed`: dispatch or observed execution failed
- `coordination_escalated`: automation stopped and handed off
- `task_complete`: worker-recorded success

Reconstruction rule:

- success = `coordination_claimed` + `coordination_dispatched` +
  worker-owned success event such as `task_complete`
- failure = `coordination_claimed` + `coordination_dispatched` +
  `coordination_failed`
- escalation = `coordination_failed` + `coordination_escalated`

## Retry and escalation semantics

Coordinator derives retry state from Runtime rather than local memory:

- each failed automated attempt writes `coordination_failed`
- when the current attempt reaches the executor profile's
  `retry_budget`, Coordinator also writes `coordination_escalated`
- after escalation, later polls suppress re-dispatch for that task even
  if the lease was already released
- a newer task lifecycle event resets the retry window

Operationally:

- below budget: the lease is released and the next poll may retry
- at budget: the lease is released, escalation is visible, and
  automation stops
- after reset: the next automated attempt starts back at `attempt = 1`

Manual reset example:

```bash
curl -sS -X PATCH "$DATACORE_RUNTIME_URL/api/v1/tasks/task-123" \
  -H "Authorization: Bearer $DATACORE_RUNTIME_BEARER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content":"operator reset after escalation","source":"operator","status":"rework"}'
```

Use `status: "rework"` when the task should re-enter automation after
human review. Use `status: "assigned"` when the task is being handed
back to a specific worker owner.

## Recover from a stuck lease

MVP uses Runtime ADR 0012 semantics:

- lease expiry only
- optional explicit release
- no heartbeat renewal

Operationally:

1. Find the `coordination_claimed` event for the task and note
   `context.lease_id`
2. If the coordinator is dead and the lease can simply age out, wait
   until `expires_at`
3. If you need early release and you know the original claimant token,
   call:

```bash
curl -sS -X POST "$DATACORE_RUNTIME_URL/api/v1/tasks/claims/release" \
  -H "Authorization: Bearer $DATACORE_RUNTIME_BEARER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"project":"customer-a","task_id":"task-123","lease_id":"019dc..."}'
```

If the task is still active after release or expiry, Coordinator can
claim it again on the next poll.

## Rotate the Coordinator bearer token

1. Create a replacement Runtime agent token for the same coordinator
   identity and scopes
2. Update `DATACORE_RUNTIME_BEARER_TOKEN` on the coordinator host
3. Restart the coordinator process
4. Confirm new audit events show the expected
   `context.authenticated_agent_id`

MVP does not support live token reload without restart.
