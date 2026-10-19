// Unauthenticated infrastructure endpoints served at the Runtime root
// (outside the versioned API prefix).
export const RUNTIME_HEALTH_PATH = "/health" as const;
export const RUNTIME_READY_PATH = "/ready" as const;

export const RUNTIME_HTTP_API_PREFIX = "/api/v1";

export const RUNTIME_AUTH_RESOLVE_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/auth/resolve` as const;
/**
 * C3 (docs/archive/architecture/azure-hybrid-deployment-plan.md): mints a new agent
 * token remotely over an authenticated HTTPS call, gated by requiredScopes
 * ["admin"] in endpoints.ts. Replaces the docker-exec-only `agent-create`
 * CLI path for any caller that isn't co-located with the Runtime container --
 * the CLI path itself is unchanged and still used for the one bootstrap
 * mint (a hosted deployment's first admin-scoped agent) that has to exist
 * before any HTTP caller has a credential to present here.
 */
export const RUNTIME_AGENTS_PATH = `${RUNTIME_HTTP_API_PREFIX}/agents` as const;
export const RUNTIME_AGENTS_REVOKE_PATH = `${RUNTIME_AGENTS_PATH}/revoke` as const;
export const RUNTIME_EVENTS_PATH = `${RUNTIME_HTTP_API_PREFIX}/events` as const;
export const RUNTIME_GRAPH_EVENTS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/graph/events` as const;
export const RUNTIME_GRAPH_EVENTS_IDEMPOTENT_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/graph/events/idempotent` as const;
export const RUNTIME_GRAPH_PROJECTS_REGISTER_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/graph/projects/register` as const;
export const RUNTIME_GRAPH_HISTORY_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/graph/history` as const;
export const RUNTIME_GRAPH_STREAM_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/graph/stream` as const;
export const RUNTIME_GRAPH_GAPS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/graph/gaps` as const;
export const RUNTIME_GRAPH_NEIGHBORHOOD_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/graph/neighborhood` as const;
export const RUNTIME_GRAPH_SNAPSHOT_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/graph/snapshot` as const;
export const RUNTIME_MEMORY_COMPRESSION_CANDIDATES_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/memory/compression-candidates` as const;
export const RUNTIME_PLANNING_LEDGERS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/planning-ledgers` as const;
export const RUNTIME_PLANNING_LEDGER_REVISIONS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/planning-ledgers/revisions` as const;
export const RUNTIME_PLANNING_LEDGER_LINKS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/planning-ledgers/links` as const;
export const RUNTIME_PLANNING_LEDGER_CLOSE_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/planning-ledgers/close` as const;
export const RUNTIME_TASK_TEAM_STATE_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/task-team-state` as const;
export const RUNTIME_FRONT_DOOR_NEXT_ACTION_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/front-door-next-action` as const;
export const RUNTIME_TASKS_PATH = `${RUNTIME_HTTP_API_PREFIX}/tasks` as const;
export const RUNTIME_TASKS_PREFIX = `${RUNTIME_HTTP_API_PREFIX}/tasks/` as const;
export const RUNTIME_TASK_ACTIONS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/task-actions` as const;
export const RUNTIME_TASK_REVIEW_VERDICTS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/task-review-verdicts` as const;
export const RUNTIME_TASK_CLAIMS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/tasks/claims` as const;
export const RUNTIME_TASK_CLAIMS_RELEASE_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/tasks/claims/release` as const;
export const RUNTIME_WARM_START_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/warm-start` as const;
export const RUNTIME_QUESTIONS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/questions` as const;
export const RUNTIME_WORKER_SESSIONS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/worker-sessions` as const;

/**
 * Runtime-owned executor capability projection (ADR 0026). Coordinator publishes
 * here; dispatch preflight and host-side operator tooling read from here. This
 * replaces the shared-filesystem transport in ADR 0021 section 2.
 */
export const RUNTIME_EXECUTOR_CAPABILITY_PROJECTIONS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/executor-capability-projections` as const;

/**
 * Runtime-owned worker fleet state (ADR 0028). The host bridge publishes worker
 * registry, presence, and project-to-workspace mapping here; the readiness gates
 * read from here with the filesystem paths kept as a fallback. Replaces the two
 * Key Vault secret mounts, which could not carry presence because a mounted
 * secret is fixed for the life of a revision while presence changes every 10s.
 */
export const RUNTIME_WORKER_FLEET_STATE_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/worker-fleet-state` as const;

/**
 * Dispatch intents and their exclusive claims (ADR 0027). The host worker bridge
 * polls the intent list and claims before spawning, replacing the pushed
 * `POST /dispatch` call so the bridge needs no inbound address.
 */
export const RUNTIME_DISPATCH_INTENTS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/dispatch-intents` as const;
export const RUNTIME_DISPATCH_INTENT_CLAIMS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/dispatch-intent-claims` as const;
export const RUNTIME_DISPATCH_INTENT_SPAWN_ATTEMPTS_PATH =
  `${RUNTIME_HTTP_API_PREFIX}/dispatch-intent-spawn-attempts` as const;
