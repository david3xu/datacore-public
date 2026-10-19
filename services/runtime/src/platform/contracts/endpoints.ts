import type { AgentScope } from "../identity/index.js";
import {
  RUNTIME_AGENTS_PATH,
  RUNTIME_AGENTS_REVOKE_PATH,
  RUNTIME_AUTH_RESOLVE_PATH,
  RUNTIME_EVENTS_PATH,
  RUNTIME_FRONT_DOOR_NEXT_ACTION_PATH,
  RUNTIME_GRAPH_EVENTS_IDEMPOTENT_PATH,
  RUNTIME_GRAPH_EVENTS_PATH,
  RUNTIME_GRAPH_GAPS_PATH,
  RUNTIME_GRAPH_HISTORY_PATH,
  RUNTIME_DISPATCH_INTENT_CLAIMS_PATH,
  RUNTIME_DISPATCH_INTENT_SPAWN_ATTEMPTS_PATH,
  RUNTIME_DISPATCH_INTENTS_PATH,
  RUNTIME_EXECUTOR_CAPABILITY_PROJECTIONS_PATH,
  RUNTIME_WORKER_FLEET_STATE_PATH,
  RUNTIME_GRAPH_STREAM_PATH,
  RUNTIME_GRAPH_NEIGHBORHOOD_PATH,
  RUNTIME_GRAPH_PROJECTS_REGISTER_PATH,
  RUNTIME_GRAPH_SNAPSHOT_PATH,
  RUNTIME_HEALTH_PATH,
  RUNTIME_MEMORY_COMPRESSION_CANDIDATES_PATH,
  RUNTIME_PLANNING_LEDGER_CLOSE_PATH,
  RUNTIME_PLANNING_LEDGER_LINKS_PATH,
  RUNTIME_PLANNING_LEDGER_REVISIONS_PATH,
  RUNTIME_PLANNING_LEDGERS_PATH,
  RUNTIME_QUESTIONS_PATH,
  RUNTIME_HTTP_API_PREFIX,
  RUNTIME_READY_PATH,
  RUNTIME_TASK_ACTIONS_PATH,
  RUNTIME_TASK_CLAIMS_PATH,
  RUNTIME_TASK_CLAIMS_RELEASE_PATH,
  RUNTIME_TASK_REVIEW_VERDICTS_PATH,
  RUNTIME_TASK_TEAM_STATE_PATH,
  RUNTIME_TASKS_PATH,
  RUNTIME_TASKS_PREFIX,
  RUNTIME_WORKER_SESSIONS_PATH,
} from "@datacore/runtime-contracts/runtime-http-paths";
import { RUNTIME_MCP_PATH } from "@datacore/runtime-contracts/runtime-mcp";

/**
 * Single source of truth for Runtime's route registry and the routing
 * rules that bind paths to handlers. Cross-package paths come from
 * Runtime Contracts; Runtime-only paths remain local. The
 * HTTP transport (`src/transport/http/index.ts`) imports the registry
 * here and dispatches by lookup; it does NOT compare `url.pathname`
 * against bare string literals anywhere in the codebase.
 *
 * If a future change adds a route, it is added here, picked up by the
 * surface-parity test (`tests/platform/surface-parity.test.ts`) which
 * cross-checks against `contracts/http/openapi.yaml`, and asserted by
 * the locked-name invariant which forbids hardcoded path literals
 * elsewhere.
 *
 * See ADR 0003 for the broader principle: published contracts and
 * runtime are projections of one canonical model; nothing else holds
 * a parallel copy.
 */

// ─── Locked endpoint paths ─────────────────────────────────────────
//
// Cross-package paths are imported from Runtime Contracts. Runtime-only
// path values are declared here; renaming a locked path requires a
// `docs/decisions/` entry.

const HEALTH_PATH = RUNTIME_HEALTH_PATH;
const READY_PATH = RUNTIME_READY_PATH;
const VERSION_PATH = "/version";
export const MCP_PATH = RUNTIME_MCP_PATH;
const METRICS_PATH = "/metrics";
export const HTTP_API_PREFIX = RUNTIME_HTTP_API_PREFIX;

// ─── Composed paths ────────────────────────────────────────────────
//
// Routes built by composing the prefix with feature-specific suffixes.
// Composing here keeps every endpoint a derived value of the locked
// prefix; nobody else needs to know that the prefix is "/api/v1".

const ROUTE_EVENTS = RUNTIME_EVENTS_PATH;
const ROUTE_AUTH_RESOLVE = RUNTIME_AUTH_RESOLVE_PATH;
const ROUTE_AGENTS = RUNTIME_AGENTS_PATH;
const ROUTE_AGENTS_REVOKE = RUNTIME_AGENTS_REVOKE_PATH;
const ROUTE_GRAPH_EVENTS = RUNTIME_GRAPH_EVENTS_PATH;
const ROUTE_GRAPH_EVENTS_IDEMPOTENT = RUNTIME_GRAPH_EVENTS_IDEMPOTENT_PATH;
const ROUTE_GRAPH_GAPS = RUNTIME_GRAPH_GAPS_PATH;
const ROUTE_GRAPH_HISTORY = RUNTIME_GRAPH_HISTORY_PATH;
const ROUTE_GRAPH_STREAM = RUNTIME_GRAPH_STREAM_PATH;
const ROUTE_GRAPH_NEIGHBORHOOD = RUNTIME_GRAPH_NEIGHBORHOOD_PATH;
const ROUTE_GRAPH_PROJECTS_REGISTER = RUNTIME_GRAPH_PROJECTS_REGISTER_PATH;
const ROUTE_GRAPH_SNAPSHOT = RUNTIME_GRAPH_SNAPSHOT_PATH;
const ROUTE_SEARCH = `${HTTP_API_PREFIX}/search` as const;
const ROUTE_MEMORY_COMPRESSION_CANDIDATES = RUNTIME_MEMORY_COMPRESSION_CANDIDATES_PATH;
const ROUTE_WARM_START = `${HTTP_API_PREFIX}/warm-start` as const;
const ROUTE_TASK_ACTIONS = RUNTIME_TASK_ACTIONS_PATH;
const ROUTE_TASK_REVIEW_VERDICTS = RUNTIME_TASK_REVIEW_VERDICTS_PATH;
const ROUTE_TASK_TEAM_STATE = RUNTIME_TASK_TEAM_STATE_PATH;
const ROUTE_FRONT_DOOR_NEXT_ACTION = RUNTIME_FRONT_DOOR_NEXT_ACTION_PATH;
const ROUTE_TASKS = RUNTIME_TASKS_PATH;
const ROUTE_TASK_CLAIMS = RUNTIME_TASK_CLAIMS_PATH;
const ROUTE_TASK_CLAIMS_RELEASE = RUNTIME_TASK_CLAIMS_RELEASE_PATH;
const ROUTE_TASKS_PREFIX = RUNTIME_TASKS_PREFIX;
const ROUTE_WORKER_SESSIONS = RUNTIME_WORKER_SESSIONS_PATH;
const ROUTE_PLANNING_LEDGERS = RUNTIME_PLANNING_LEDGERS_PATH;
const ROUTE_PLANNING_LEDGER_REVISIONS = RUNTIME_PLANNING_LEDGER_REVISIONS_PATH;
const ROUTE_PLANNING_LEDGER_LINKS = RUNTIME_PLANNING_LEDGER_LINKS_PATH;
const ROUTE_PLANNING_LEDGER_CLOSE = RUNTIME_PLANNING_LEDGER_CLOSE_PATH;
const ROUTE_FACTS = `${HTTP_API_PREFIX}/facts` as const;
const ROUTE_FACTS_REBUILD = `${HTTP_API_PREFIX}/facts/rebuild` as const;
const ROUTE_QUESTIONS_PATH = RUNTIME_QUESTIONS_PATH;
const ROUTE_EXECUTOR_CAPABILITY_PROJECTIONS =
  RUNTIME_EXECUTOR_CAPABILITY_PROJECTIONS_PATH;
const ROUTE_WORKER_FLEET_STATE = RUNTIME_WORKER_FLEET_STATE_PATH;
const ROUTE_DISPATCH_INTENTS = RUNTIME_DISPATCH_INTENTS_PATH;
const ROUTE_DISPATCH_INTENT_CLAIMS = RUNTIME_DISPATCH_INTENT_CLAIMS_PATH;
const ROUTE_DISPATCH_INTENT_SPAWN_ATTEMPTS =
  RUNTIME_DISPATCH_INTENT_SPAWN_ATTEMPTS_PATH;

// ─── Auth classification ───────────────────────────────────────────
//
// `/health` and `/ready` are intentionally unauthenticated — the
// Docker healthcheck and orchestrator probes need to reach them. Every
// other route is gated by bearer auth. This list is the explicit
// allowlist; the dispatcher in transport/http imports it and runs the
// auth check after the unauthenticated routes return.

// ─── Route table ───────────────────────────────────────────────────
//
// Method + match shape + handler key. The handler key is a string
// rather than a function reference so that this module stays free of
// transport-specific imports — the http transport maps the key to a
// handler at dispatch time.

type RouteMatch =
  | { readonly kind: "exact"; readonly path: string }
  | { readonly kind: "prefix"; readonly prefix: string };

export interface RouteEntry {
  readonly method:
    | "GET"
    | "POST"
    | "PATCH"
    | "DELETE"
    | "PUT";
  readonly match: RouteMatch;
  /** Stable identifier the dispatcher uses to look up the handler. */
  readonly handler: string;
  /** Whether this route requires bearer auth. Defaults to true. */
  readonly authenticated?: boolean;
  /** Scopes required after bearer auth succeeds. */
  readonly requiredScopes?: readonly AgentScope[];
  /** OpenAPI canonical path (e.g. with `{task_id}`). Used for parity tests. */
  readonly openApiPath: string;
  /** Narrative "Maps to" label used by api-surface.md generation. */
  readonly apiSurfaceMapTo?: string;
}

export const ROUTE_TABLE: readonly RouteEntry[] = [
  {
    method: "GET",
    match: { kind: "exact", path: HEALTH_PATH },
    handler: "health",
    authenticated: false,
    openApiPath: HEALTH_PATH,
  },
  {
    method: "GET",
    match: { kind: "exact", path: READY_PATH },
    handler: "ready",
    authenticated: false,
    openApiPath: READY_PATH,
  },
  {
    method: "GET",
    match: { kind: "exact", path: VERSION_PATH },
    handler: "version",
    authenticated: false,
    openApiPath: VERSION_PATH,
  },
  {
    method: "GET",
    match: { kind: "exact", path: METRICS_PATH },
    handler: "metrics",
    authenticated: false,
    openApiPath: METRICS_PATH,
  },
  {
    method: "GET",
    match: { kind: "exact", path: MCP_PATH },
    handler: "mcpStream",
    openApiPath: MCP_PATH,
  },
  {
    method: "POST",
    match: { kind: "exact", path: MCP_PATH },
    handler: "mcp",
    openApiPath: MCP_PATH,
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_AUTH_RESOLVE },
    handler: "resolveAuthIdentity",
    openApiPath: ROUTE_AUTH_RESOLVE,
    apiSurfaceMapTo: "resolve authenticated agent identity",
  },
  {
    // C3: remote agent minting requires an explicitly admin-scoped agent
    // token. The transitional shared key no longer carries admin.
    method: "POST",
    match: { kind: "exact", path: ROUTE_AGENTS },
    handler: "createAgent",
    requiredScopes: ["admin"],
    openApiPath: ROUTE_AGENTS,
    apiSurfaceMapTo: "mint a new agent token (C3 remote identity minting)",
  },
  {
    // Token lifecycle part A (approved 2026-09-25). Admin-only like minting;
    // before this, revocation needed the CLI, which on dcp2 means an
    // interactive `az containerapp exec`.
    method: "POST",
    match: { kind: "exact", path: ROUTE_AGENTS_REVOKE },
    handler: "revokeAgent",
    requiredScopes: ["admin"],
    openApiPath: ROUTE_AGENTS_REVOKE,
    apiSurfaceMapTo: "revoke an agent token",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_EVENTS },
    handler: "createEvent",
    requiredScopes: ["events:write"],
    openApiPath: ROUTE_EVENTS,
    apiSurfaceMapTo: "log_event",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_EVENTS },
    handler: "listEvents",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_EVENTS,
    apiSurfaceMapTo: "recent event-log scan",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_GRAPH_PROJECTS_REGISTER },
    handler: "registerProjectGraph",
    requiredScopes: ["events:write"],
    openApiPath: ROUTE_GRAPH_PROJECTS_REGISTER,
    apiSurfaceMapTo: "register_project_graph",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_GRAPH_EVENTS },
    handler: "appendGraphEvent",
    requiredScopes: ["events:write"],
    openApiPath: ROUTE_GRAPH_EVENTS,
    apiSurfaceMapTo: "append_graph_event",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_GRAPH_EVENTS_IDEMPOTENT },
    handler: "appendGraphEventIdempotent",
    requiredScopes: ["events:write"],
    openApiPath: ROUTE_GRAPH_EVENTS_IDEMPOTENT,
    apiSurfaceMapTo: "append_graph_event_idempotent",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_GRAPH_HISTORY },
    handler: "getProjectGraphHistory",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_GRAPH_HISTORY,
    apiSurfaceMapTo: "get_project_graph_history",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_GRAPH_STREAM },
    handler: "streamProjectGraph",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_GRAPH_STREAM,
    apiSurfaceMapTo: "stream_project_graph_events",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_GRAPH_GAPS },
    handler: "getProjectGraphGaps",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_GRAPH_GAPS,
    apiSurfaceMapTo: "get_project_graph_gaps",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_GRAPH_NEIGHBORHOOD },
    handler: "getProjectGraphNeighborhood",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_GRAPH_NEIGHBORHOOD,
    apiSurfaceMapTo: "get_project_graph_neighborhood",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_GRAPH_SNAPSHOT },
    handler: "getProjectGraphSnapshot",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_GRAPH_SNAPSHOT,
    apiSurfaceMapTo: "get_project_graph_snapshot",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_TASK_ACTIONS },
    handler: "requestTaskAction",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_TASK_ACTIONS,
    apiSurfaceMapTo: "request_task_action",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_TASK_REVIEW_VERDICTS },
    handler: "recordTaskReviewVerdict",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_TASK_REVIEW_VERDICTS,
    apiSurfaceMapTo: "record_review_verdict",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_TASK_TEAM_STATE },
    handler: "getTaskTeamState",
    requiredScopes: ["tasks:read"],
    openApiPath: ROUTE_TASK_TEAM_STATE,
    apiSurfaceMapTo: "get_task_team_state",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_FRONT_DOOR_NEXT_ACTION },
    handler: "getFrontDoorNextAction",
    requiredScopes: ["tasks:read"],
    openApiPath: ROUTE_FRONT_DOOR_NEXT_ACTION,
    apiSurfaceMapTo: "front_door_next_action_of",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_WORKER_SESSIONS },
    handler: "listWorkerSessions",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_WORKER_SESSIONS,
    apiSurfaceMapTo: "inspect Runtime-owned worker session metadata",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_PLANNING_LEDGERS },
    handler: "listPlanningLedgers",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_PLANNING_LEDGERS,
    apiSurfaceMapTo: "inspect Runtime-owned planning ledgers",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_PLANNING_LEDGERS },
    handler: "createPlanningLedger",
    requiredScopes: ["events:write"],
    openApiPath: ROUTE_PLANNING_LEDGERS,
    apiSurfaceMapTo: "create_planning_ledger",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_PLANNING_LEDGER_REVISIONS },
    handler: "revisePlanningLedger",
    requiredScopes: ["events:write"],
    openApiPath: ROUTE_PLANNING_LEDGER_REVISIONS,
    apiSurfaceMapTo: "revise_planning_ledger",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_PLANNING_LEDGER_LINKS },
    handler: "linkPlanningLedger",
    requiredScopes: ["events:write"],
    openApiPath: ROUTE_PLANNING_LEDGER_LINKS,
    apiSurfaceMapTo: "link_planning_ledger",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_PLANNING_LEDGER_CLOSE },
    handler: "closePlanningLedger",
    requiredScopes: ["events:write"],
    openApiPath: ROUTE_PLANNING_LEDGER_CLOSE,
    apiSurfaceMapTo: "close_planning_ledger",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_TASKS },
    handler: "startTask",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_TASKS,
    apiSurfaceMapTo: "start_task",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_TASKS },
    handler: "listTasks",
    requiredScopes: ["tasks:read"],
    openApiPath: ROUTE_TASKS,
    apiSurfaceMapTo: "get_tasks",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_TASK_CLAIMS },
    handler: "claimTask",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_TASK_CLAIMS,
    apiSurfaceMapTo: "claim_task",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_TASK_CLAIMS_RELEASE },
    handler: "releaseTaskClaim",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_TASK_CLAIMS_RELEASE,
    apiSurfaceMapTo: "release_task_claim",
  },
  {
    method: "PATCH",
    match: { kind: "prefix", prefix: ROUTE_TASKS_PREFIX },
    handler: "updateTask",
    requiredScopes: ["tasks:write"],
    openApiPath: `${HTTP_API_PREFIX}/tasks/{task_id}`,
    apiSurfaceMapTo: "update_task + transitions",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_SEARCH },
    handler: "searchEvents",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_SEARCH,
    apiSurfaceMapTo: "search",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_MEMORY_COMPRESSION_CANDIDATES },
    handler: "memoryCompressionCandidates",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_MEMORY_COMPRESSION_CANDIDATES,
    apiSurfaceMapTo: "get_memory_compression_candidates",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_WARM_START },
    handler: "warmStart",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_WARM_START,
    apiSurfaceMapTo: "warm_start",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_QUESTIONS_PATH },
    handler: "listQuestions",
    requiredScopes: ["events:read"],
    openApiPath: ROUTE_QUESTIONS_PATH,
    apiSurfaceMapTo: "get_questions",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_FACTS },
    handler: "listFacts",
    requiredScopes: ["facts:read"],
    openApiPath: ROUTE_FACTS,
    apiSurfaceMapTo: "get_facts",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_FACTS_REBUILD },
    handler: "rebuildFacts",
    requiredScopes: ["facts:rebuild"],
    openApiPath: ROUTE_FACTS_REBUILD,
    apiSurfaceMapTo: "rebuild projected facts from the event log",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_EXECUTOR_CAPABILITY_PROJECTIONS },
    handler: "publishExecutorCapabilityProjection",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_EXECUTOR_CAPABILITY_PROJECTIONS,
    apiSurfaceMapTo: "publish the executor capability projection",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_EXECUTOR_CAPABILITY_PROJECTIONS },
    handler: "readExecutorCapabilityProjection",
    requiredScopes: ["tasks:read"],
    openApiPath: ROUTE_EXECUTOR_CAPABILITY_PROJECTIONS,
    apiSurfaceMapTo: "read the executor capability projection",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_WORKER_FLEET_STATE },
    handler: "publishWorkerFleetState",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_WORKER_FLEET_STATE,
    apiSurfaceMapTo: "publish worker fleet state",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_WORKER_FLEET_STATE },
    handler: "readWorkerFleetState",
    requiredScopes: ["tasks:read"],
    openApiPath: ROUTE_WORKER_FLEET_STATE,
    apiSurfaceMapTo: "read worker fleet state",
  },
  {
    // Operator retirement of one publisher's row. Registry rows never age out
    // and are otherwise writable only by their publisher, so a retired host
    // bridge stayed on the roster indefinitely. Admin scope: removing another
    // identity's roster is an operator action.
    method: "DELETE",
    match: { kind: "exact", path: ROUTE_WORKER_FLEET_STATE },
    handler: "retireWorkerFleetState",
    requiredScopes: ["admin"],
    openApiPath: ROUTE_WORKER_FLEET_STATE,
    apiSurfaceMapTo: "retire one publisher's worker fleet state",
  },
  {
    method: "GET",
    match: { kind: "exact", path: ROUTE_DISPATCH_INTENTS },
    handler: "listUnclaimedDispatchIntents",
    requiredScopes: ["tasks:read"],
    openApiPath: ROUTE_DISPATCH_INTENTS,
    apiSurfaceMapTo: "list unclaimed dispatch intents",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_DISPATCH_INTENT_CLAIMS },
    handler: "claimDispatchIntent",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_DISPATCH_INTENT_CLAIMS,
    apiSurfaceMapTo: "claim a dispatch intent before spawning",
  },
  {
    method: "POST",
    match: { kind: "exact", path: ROUTE_DISPATCH_INTENT_SPAWN_ATTEMPTS },
    handler: "recordDispatchIntentSpawnAttempt",
    requiredScopes: ["tasks:write"],
    openApiPath: ROUTE_DISPATCH_INTENT_SPAWN_ATTEMPTS,
    apiSurfaceMapTo: "record that a claimed dispatch intent was spawned",
  },
];

/** Set of OpenAPI canonical paths declared by the registry. Used by tests. */
export function registeredOpenApiPaths(): Set<string> {
  return new Set(ROUTE_TABLE.map((entry) => entry.openApiPath));
}

/** Set of OpenAPI canonical method/path operations declared by the registry. */
export function registeredOpenApiOperations(): Set<string> {
  return new Set(
    ROUTE_TABLE.map((entry) => `${entry.method} ${entry.openApiPath}`),
  );
}
