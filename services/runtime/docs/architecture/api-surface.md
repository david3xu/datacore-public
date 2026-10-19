# API Surface

Datacore exposes exactly two transport surfaces in v1: MCP over Streamable HTTP and a plain HTTP/REST API. Both share the same port (`DATACORE_HTTP_PORT`, default `43123`) and the same authentication.

## Authentication

All authenticated routes use a bearer token in the `Authorization` header.

- **Normal v1 path:** per-agent tokens created through `agent-create`
- **Transitional path:** `DATACORE_HTTP_API_KEY` from `.env`, which retains
  data and task scopes but cannot perform admin-only actions. Use an
  admin-scoped per-agent token for agent minting and revocation. The local
  `migrate` command runs through the Runtime CLI.

Requests without a valid token return `401 Unauthorized`. Requests with a
valid token but missing the required scope return `403 Forbidden`.

For per-agent tokens, write requests must use a `source` that matches the
authenticated agent. The only exception is forwarded identity via
`X-Datacore-Forwarded-Agent`, which is honored only for callers holding the
`forward_identity` scope. The shared bootstrap key does not permit forwarded
identity or admin-only actions.

## Health endpoints (unauthenticated)

- `GET /health` — liveness. Returns `{status, service, version}`. Used by the Docker healthcheck.
- `GET /ready` — readiness. Returns `{status, storage, search}`. Reflects adapter health; fails until all adapters report healthy.

## MCP surface

Endpoint: `POST /mcp` (Streamable HTTP).

The current runtime exposes these MCP tools. Tool names are locked — no rename
without a `docs/decisions/` entry.

<!-- GENERATE:mcp-tools -->

| Tool | Purpose |
| --- | --- |
| `append_graph_event` | Append one non-envelope graph event through the supported Runtime graph write surface. |
| `append_graph_event_idempotent` | Append one non-envelope graph event idempotently through the supported Runtime graph write surface. |
| `claim_task` | Atomically claim one runnable task lease for Coordinator-style work dispatch. |
| `close_handoff_of` | Task-scoped Runtime read model for richer close handoff context, including close readiness, required evidence coverage, latest review verdict, missing close requirements, and workflow failure summary. |
| `close_planning_ledger` | Append a ledger_close event through the Runtime planning-ledger surface. Context must include ledger_id, revision (positive integer), ledger_status ("closed" or "abandoned"), and rationale. Runtime rejects closure while any item remains open or blocked: revise items to done before closing, or to done/abandoned before abandoning. Final item snapshots may be included in context.items. For lifecycle tasks, explicitly link their review verdict and lesson artifacts to the ledger item with link_planning_ledger; closure does not infer those links. See Runtime event-schemas/ledger_close.json for the envelope contract. |
| `continue_task` | Front-door helper that attempts the next recommended continuation step for one task and wakes a worker only when Runtime says wake_worker is the valid next action. |
| `create_planning_ledger` | Append a ledger_create event through the Runtime planning-ledger surface. Context must include ledger_id, revision (positive integer), ledger_status (must be "open"), and goal; see Runtime event-schemas/ledger_create.json for the authoritative envelope contract. |
| `create_task_from_planning_ledger` | Create a Runtime task from an open Runtime planning-ledger item, then append the ledger link event. This is a front-door helper over existing task_start and ledger_link primitives; it does not create a second planner or routing model. |
| `explain_task_blockers` | Front-door helper that explains the current blocker/failure summary for one Runtime task. |
| `front_door_briefing` | Front-door read-side briefing. Joins listTasks, getTaskTeamState (per active task), listFacts(type=decision), listFacts(type=lesson), and listWorkers into one project-scoped response so a Claude Desktop front door can orient in one round-trip instead of five. This is a thin join with no synthesis or recommendations beyond surfacing existing Runtime-owned readiness and blocker signals. The response also carries product-safe role guidance and the product-owned AI worker catalog so front-door AIs can choose workers without reading private source docs. |
| `front_door_health_of` | Thin front-door wrapper that returns Runtime-owned lifecycle and wake health for one task. |
| `front_door_next_action_of` | Front-door read model that explains the next valid actor and action for one Runtime task. |
| `get_facts` | Read projected facts derived from stored decision and lesson events. |
| `get_memory_compression_candidates` | List Runtime-derived memory compression candidates and freshness metadata from append-only event truth. |
| `get_planning_ledgers` | Read Runtime-owned planning ledger projections. Optionally narrow by ledger_id, project, ledger_status, and limit. |
| `get_project_graph_events` | Read Runtime project graph events, including project envelopes and materialized graph-growth entries. |
| `get_project_graph_gaps` | Read Runtime project graph coverage gaps, including unbridged code nodes and unbridged doc nodes. |
| `get_project_graph_history` | Read Runtime project graph event history for replay, with explicit graph-family filtering, timestamp bounds, and bounded offset continuation semantics. |
| `get_project_graph_neighborhood` | Read the local Runtime graph neighborhood for one doc or code node, including adjacent edges and directly connected neighbors. |
| `get_project_graph_snapshot` | Read a project-scoped graph snapshot grouped by current graph event family, including per-family truncation metadata. |
| `get_questions` | List recent question threads, filtered by target agent, status, task, and project scope. |
| `get_task_team_state` | Read the front-door team state for one task, including current assignee, active lease, eligible workers, wake readiness, and Runtime-owned lifecycle blockers/readiness. |
| `get_tasks` | List current task states derived from the task event log. |
| `get_workers` | List Datacore worker identities from the canonical registry and the current best-effort live-presence view. |
| `get_workflow_templates` | List the workflow templates the Runtime has loaded for this project scope. When DATACORE_WORKFLOW_TEMPLATES_PATH is unset the result is an empty list. Optionally narrow to a single template id. |
| `instantiate_template` | Materialize a saved workflow template into a new task_start event. Caller-provided overrides win over template defaults. The produced event carries template_id and template_version in its context for audit correlation. |
| `link_planning_ledger` | Append a ledger_link event through the Runtime planning-ledger surface. Context must include ledger_id, revision (positive integer), and link (with item_id, link_type, target_id); see Runtime event-schemas/ledger_link.json for the authoritative envelope contract. |
| `log_event` | Append one event to the shared event log. |
| `memory_compress` | Execute memory compression: read candidates from the compression-candidates detector and emit a session_briefing event for each candidate with uncompressed events. Append-only and idempotent. |
| `prepare_close_transition` | Front-door helper that assesses whether a task is ready to close and reports exact missing close requirements without auto-closing in the first slice. |
| `prepare_execution_transition` | Front-door transition helper that checks whether a task is shape-ready for execution and only continues/wakes work when Runtime says the next valid step is wake_worker. |
| `prepare_review_flow` | The supported front-door review transition. Checks Runtime readiness, reuses existing review context, and starts review only when allowed. Front-door callers should use this instead of send_to_review, which is not in the front_door tool bundle. |
| `project_next_work_set` | Project-scoped Runtime helper that prioritizes the visible workflow queue into the most actionable next work set. |
| `project_staffing_dashboard` | Project-scoped Runtime staffing dashboard that highlights worker assignment mismatches, review assignment conflicts, and routing/staffing hotspots across the visible queue. |
| `project_workflow_queue` | Project-scoped Runtime workflow queue summary that groups active tasks into runnable, review-ready, close-ready, lifecycle-blocked, and routing-blocked buckets. |
| `reconcile_review_task` | Idempotently reconcile a review-phase task that already has a canonical review verdict into the matching terminal Runtime task state. |
| `record_review_verdict` | Record an explicit Runtime-owned verdict for a review-phase task. |
| `register_project_graph` | Append a project_register envelope event through the supported Runtime graph write surface. |
| `release_task_claim` | Release an active task lease held by the authenticated claimant before it expires. |
| `request_rework` | Thin front-door wrapper that records a rework_requested verdict against a review task and returns review/reviewed task state. |
| `request_task_action` | Record an explicit front-door lifecycle action request against an existing task. |
| `resume_rework_flow` | Front-door transition helper that resumes an active rework loop by reusing review handoff context and execution-transition guidance, continuing execution only when Runtime says the next step is valid. |
| `review_handoff_evidence` | Task-scoped Runtime read model for richer review handoff evidence coverage, including required evidence coverage, review readiness, blockers, and the latest review verdict. |
| `review_handoff_of` | Task-scoped Runtime read model for structured review handoff context. |
| `revise_planning_ledger` | Append a ledger_revise event through the Runtime planning-ledger surface. Context must include ledger_id, revision (positive integer), and rationale; see Runtime event-schemas/ledger_revise.json for the authoritative envelope contract. |
| `search` | Search stored events with project-scoped full-text search, including an optional memory-focused retrieval mode. |
| `send_to_review` | Thin front-door wrapper that records a Runtime task_action_request with action=review and returns current team state. |
| `shape_task_for_execution` | Front-door helper that assesses whether a task is shape-ready for execution and explains missing readiness/context requirements. |
| `start_lifecycle_work` | Front-door one-shot lifecycle bootstrap. Composes planning-ledger creation and create_task_from_planning_ledger into one call so the front door can convert a user ask into a Runtime ledger plus an implementation task. It does not create a review task. When implementation is ready, use prepare_review_flow; direct send_to_review is not in the front_door tool bundle. |
| `start_task` | Start a new task by writing a task_start event. |
| `update_task` | Update a task lifecycle by writing a task_update, task_complete, task_block, or task_fail event. |
| `wake_worker` | Thin front-door wrapper that records continue or delegate intent for Coordinator wake/routing and returns current team state. |
| `warm_start` | Assemble project-scoped warm-start context from recent events. |
| `worker_session_evict_stale` | Evict stale worker sessions by appending a closed state event for each session whose last_used_at exceeds the configured retention window. Append-only and idempotent. |

<!-- /GENERATE:mcp-tools -->

Full tool input/output schemas live in `contracts/mcp/`. The HTTP OpenAPI
surface also publishes `POST /mcp` as the transport entrypoint; the detailed
tool contracts remain in `contracts/mcp/`.

## HTTP/REST surface

Prefix: `/api/v1`.

<!-- GENERATE:http-routes -->

| Method | Path | Maps to |
| --- | --- | --- |
| `GET` | `/api/v1/auth/resolve` | `resolve` authenticated agent identity |
| `POST` | `/api/v1/agents` | `mint` a new agent token (C3 remote identity minting) |
| `POST` | `/api/v1/agents/revoke` | `revoke` an agent token |
| `POST` | `/api/v1/events` | `log_event` |
| `GET` | `/api/v1/events` | `recent` event-log scan |
| `POST` | `/api/v1/graph/projects/register` | `register_project_graph` |
| `POST` | `/api/v1/graph/events` | `append_graph_event` |
| `POST` | `/api/v1/graph/events/idempotent` | `append_graph_event_idempotent` |
| `GET` | `/api/v1/graph/history` | `get_project_graph_history` |
| `GET` | `/api/v1/graph/stream` | `stream_project_graph_events` |
| `GET` | `/api/v1/graph/gaps` | `get_project_graph_gaps` |
| `GET` | `/api/v1/graph/neighborhood` | `get_project_graph_neighborhood` |
| `GET` | `/api/v1/graph/snapshot` | `get_project_graph_snapshot` |
| `POST` | `/api/v1/task-actions` | `request_task_action` |
| `POST` | `/api/v1/task-review-verdicts` | `record_review_verdict` |
| `GET` | `/api/v1/task-team-state` | `get_task_team_state` |
| `GET` | `/api/v1/front-door-next-action` | `front_door_next_action_of` |
| `GET` | `/api/v1/worker-sessions` | `inspect` Runtime-owned worker session metadata |
| `GET` | `/api/v1/planning-ledgers` | `inspect` Runtime-owned planning ledgers |
| `POST` | `/api/v1/planning-ledgers` | `create_planning_ledger` |
| `POST` | `/api/v1/planning-ledgers/revisions` | `revise_planning_ledger` |
| `POST` | `/api/v1/planning-ledgers/links` | `link_planning_ledger` |
| `POST` | `/api/v1/planning-ledgers/close` | `close_planning_ledger` |
| `POST` | `/api/v1/tasks` | `start_task` |
| `GET` | `/api/v1/tasks` | `get_tasks` |
| `POST` | `/api/v1/tasks/claims` | `claim_task` |
| `POST` | `/api/v1/tasks/claims/release` | `release_task_claim` |
| `PATCH` | `/api/v1/tasks/{task_id}` | `update_task` + transitions |
| `GET` | `/api/v1/search` | `search` |
| `GET` | `/api/v1/memory/compression-candidates` | `get_memory_compression_candidates` |
| `POST` | `/api/v1/warm-start` | `warm_start` |
| `GET` | `/api/v1/questions` | `get_questions` |
| `GET` | `/api/v1/facts` | `get_facts` |
| `POST` | `/api/v1/facts/rebuild` | `rebuild` projected facts from the event log |
| `POST` | `/api/v1/executor-capability-projections` | `publish` the executor capability projection |
| `GET` | `/api/v1/executor-capability-projections` | `read` the executor capability projection |
| `POST` | `/api/v1/worker-fleet-state` | `publish` worker fleet state |
| `GET` | `/api/v1/worker-fleet-state` | `read` worker fleet state |
| `DELETE` | `/api/v1/worker-fleet-state` | `retire` one publisher's worker fleet state |
| `GET` | `/api/v1/dispatch-intents` | `list` unclaimed dispatch intents |
| `POST` | `/api/v1/dispatch-intent-claims` | `claim` a dispatch intent before spawning |
| `POST` | `/api/v1/dispatch-intent-spawn-attempts` | `record` that a claimed dispatch intent was spawned |

<!-- /GENERATE:http-routes -->

Full OpenAPI lives in `contracts/http/`.

`GET /api/v1/events` is the operator-facing read route for recent-event verification, backup/restore checks, and bounded event-log inspection. It supports `project`, `limit`, `since`, `until`, `source`, and `type` query parameters.

## CLI surface

The compiled `datacore` binary also exposes operator-facing subcommands.
These commands are registry-driven in the same way HTTP routes are:
`src/platform/contracts/cli.ts` is the source of truth, the CLI transport
dispatches by handler key, and this table is generated from the registry.

<!-- GENERATE:cli-commands -->

| Command | Flags | Purpose |
| --- | --- | --- |
| `status` |  | Show runtime readiness, adapter health, and event/fact counters. |
| `migrate` |  | Apply the selected storage adapter's idempotent startup migration. |
| `export-events` | `[--project=<name\|*>] [--limit=<n>] [--since=<iso>] [--until=<iso>] [--source=<name>] [--type=<event>] [--output=<path>]` | Export events through the same memory-service read path the HTTP API uses. |
| `relevance-projection-rebuild` | `[--project=<name\|*>] [--limit=<n>] [--output=<path>]` | Backfill or rebuild the optional relevance projection manifest from Runtime events. |
| `relevance-projection-status` | `[--project=<name\|*>] [--limit=<n>] [--output=<path>]` | Drift-check the optional relevance projection manifest against Runtime events. |
| `agent-create` | `--agent-id=<id> --scopes=<scope[,scope...]>` | Create a per-agent bearer credential and print the token once. |
| `agent-revoke` | `--agent-id=<id>` | Revoke an active per-agent bearer credential immediately. |
| `agent-list` | `[--include-revoked]` | List active per-agent credentials, optionally including revoked ones. |
| `rotate-key` | `--key=<DATACORE_HTTP_API_KEY\|DATACORE_ENCRYPTION_KEY\|POSTGRES_PASSWORD> [--env-file=.env]` | Rotate operator-managed secrets inside an env file. |
| `diagnose` | `[--output=<path>] [--event-limit=<n>] [--log-lines=<n>] [--log-file=<path>]` | Create a redacted support bundle with runtime identity, health, ready, env, event-sample, and log-tail snapshots. |

<!-- /GENERATE:cli-commands -->

## Versioning

- `/api/v1` is the public HTTP version. A `/api/v2` prefix is introduced only when a breaking HTTP change is made.
- `/api/v1` remains supported for one full major version after `v2` ships.
- MCP tool shapes follow the additive-only rule in `event-model.md`.

## Error shape

All errors return JSON:

```json
{
  "error": {
    "class": "configuration_error | transient_error | permanent_error",
    "message": "human-readable description",
    "detail": { "optional": "structured fields" }
  }
}
```

HTTP status codes follow the class:

| Class | Status |
| --- | --- |
| `configuration_error` | `400` or `422` |
| `transient_error` | `503` |
| `permanent_error` | `404`, `409`, or `422` as appropriate |
| auth failure | `401` / `403` |

## Out of scope for v1

- WebSocket event streams
- GraphQL surface
- Batch endpoints
- Pagination cursor beyond `limit` + timestamp range
