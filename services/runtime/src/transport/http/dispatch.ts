import { jsonResponse } from "../../platform/http/index.js";
import { SERVICE_NAME, RUNTIME_VERSION } from "../../platform/contracts/runtime-identity.js";
import { STORAGE_SCHEMA_VERSION } from "../../platform/contracts/bounds.js";
import { handleMcpRequest, handleMcpStreamRequest } from "../mcp/index.js";
import { handleCreateEvent, handleListEvents, handleSearchEvents } from "../../features/memory/handlers.js";
import {
  handleAppendGraphEvent,
  handleAppendGraphEventIdempotent,
  handleGetProjectGraphGaps,
  handleGetProjectGraphHistory,
  handleGetProjectGraphNeighborhood,
  handleStreamProjectGraph,
  handleGetProjectGraphSnapshot,
  handleRegisterProjectGraph,
} from "../../features/graphs/handlers.js";
import { handleListFacts, handleRebuildFactsProjection } from "../../features/facts/handlers.js";
import {
  handlePublishExecutorCapabilityProjection,
  handleReadExecutorCapabilityProjection,
} from "../../features/executor-capability/handlers.js";
import {
  handlePublishWorkerFleetState,
  handleReadWorkerFleetState,
  handleRetireWorkerFleetState,
} from "../../features/workers/fleet-state-handlers.js";
import {
  handleClaimDispatchIntent,
  handleListUnclaimedDispatchIntents,
  handleRecordDispatchIntentSpawnAttempt,
} from "../../features/dispatch-intents/handlers.js";
import { handleListQuestions } from "../../features/questions/handlers.js";
import { handleCreateAgent, handleResolveAuthIdentity, handleRevokeAgent } from "../../platform/identity/handlers.js";
import {
  handleClaimTask,
  handleGetFrontDoorNextAction,
  handleGetTaskTeamState,
  handleListTasks,
  handleRecordTaskReviewVerdict,
  handleReleaseTaskClaim,
  handleRequestTaskAction,
  handleStartTask,
  handleUpdateTask,
} from "../../features/tasks/handlers.js";
import { handleWarmStart } from "../../features/context/handlers.js";
import { handleMemoryCompressionCandidates } from "../../features/memory/handlers.js";
import {
  handleClosePlanningLedger,
  handleCreatePlanningLedger,
  handleLinkPlanningLedger,
  handleListPlanningLedgers,
  handleRevisePlanningLedger,
} from "../../features/planning-ledgers/handlers.js";
import { handleListWorkerSessions } from "../../features/workers/handlers.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { HttpHandlerDependencies } from "./routing.js";

interface DispatchHttpRequestInput {
  readonly deps: HttpHandlerDependencies;
  readonly identity?: AuthenticatedRequestIdentity;
  readonly pathParam?: string;
  readonly request: Request;
  readonly runtimeStartedAtMs: number;
}

async function buildReadinessPayload(
  input: DispatchHttpRequestInput,
): Promise<Record<string, unknown>> {
  const [storage, search, eventCount, projectedFactCount] = await Promise.all([
    input.deps.eventStore.healthcheck(),
    input.deps.searchAdapter.healthcheck(),
    input.deps.eventStore.eventCount(),
    input.deps.eventStore.projectedFactCount(),
  ]);

  return {
    event_count: eventCount ?? 0,
    projected_fact_count: projectedFactCount ?? 0,
    schema_version: STORAGE_SCHEMA_VERSION,
    search: search.healthy ? "ok" : "degraded",
    service: SERVICE_NAME,
    status: storage.healthy && search.healthy ? "ok" : "degraded",
    storage: storage.healthy ? "ok" : "degraded",
    uptime_seconds: Math.floor((Date.now() - input.runtimeStartedAtMs) / 1000),
    version: RUNTIME_VERSION,
  };
}

function metricGauge(name: string, value: number): string {
  return [`# TYPE ${name} gauge`, `${name} ${value}`].join("\n");
}

async function buildMetricsBody(input: DispatchHttpRequestInput): Promise<string> {
  const ready = await buildReadinessPayload(input);
  return [
    "# HELP datacore_uptime_seconds Runtime uptime in seconds",
    metricGauge("datacore_uptime_seconds", Number(ready.uptime_seconds ?? 0)),
    metricGauge("datacore_schema_version", Number(ready.schema_version ?? 0)),
    metricGauge("datacore_events_total", Number(ready.event_count ?? 0)),
    metricGauge(
      "datacore_projected_facts_total",
      Number(ready.projected_fact_count ?? 0),
    ),
    metricGauge("datacore_storage_up", ready.storage === "ok" ? 1 : 0),
    metricGauge("datacore_search_up", ready.search === "ok" ? 1 : 0),
    "",
  ].join("\n");
}

function requireIdentity(
  identity: AuthenticatedRequestIdentity | undefined,
): AuthenticatedRequestIdentity {
  if (!identity) {
    throw new Error("Authenticated route dispatch requires identity.");
  }

  return identity;
}

export async function dispatchHttpRequest(
  handler: string,
  input: DispatchHttpRequestInput,
): Promise<Response> {
  switch (handler) {
    case "health":
      return jsonResponse({
        service: SERVICE_NAME,
        status: "ok",
        version: RUNTIME_VERSION,
      });
    case "version":
      return jsonResponse({
        service: SERVICE_NAME,
        version: RUNTIME_VERSION,
      });
    case "ready":
      return jsonResponse(await buildReadinessPayload(input));
    case "metrics":
      return new Response(
        await buildMetricsBody(input),
        {
          headers: {
            "content-type": "text/plain; version=0.0.4; charset=utf-8",
          },
          status: 200,
        },
      );
    case "mcp":
      return handleMcpRequest(input.request, input.deps, input.identity);
    case "mcpStream":
      return handleMcpStreamRequest(input.request);
    case "resolveAuthIdentity":
      return handleResolveAuthIdentity(requireIdentity(input.identity));
    case "createAgent":
      return handleCreateAgent(input.request, input.deps.identityService);
    case "revokeAgent":
      return handleRevokeAgent(input.request, input.deps.identityService);
    case "createEvent":
      return handleCreateEvent(input.request, input.deps.memoryService, requireIdentity(input.identity));
    case "listEvents":
      return handleListEvents(input.request, input.deps.memoryService);
    case "registerProjectGraph":
      return handleRegisterProjectGraph(input.request, input.deps.graphsService, requireIdentity(input.identity));
    case "appendGraphEvent":
      return handleAppendGraphEvent(input.request, input.deps.graphsService, requireIdentity(input.identity));
    case "appendGraphEventIdempotent":
      return handleAppendGraphEventIdempotent(input.request, input.deps.graphsService, requireIdentity(input.identity));
    case "getProjectGraphHistory":
      return handleGetProjectGraphHistory(input.request, input.deps.graphsService);
    case "streamProjectGraph":
      return handleStreamProjectGraph(input.request, input.deps.graphsService);
    case "getProjectGraphGaps":
      return handleGetProjectGraphGaps(input.request, input.deps.graphsService);
    case "getProjectGraphNeighborhood":
      return handleGetProjectGraphNeighborhood(input.request, input.deps.graphsService);
    case "getProjectGraphSnapshot":
      return handleGetProjectGraphSnapshot(input.request, input.deps.graphsService);
    case "requestTaskAction":
      return handleRequestTaskAction(input.request, input.deps.tasksService, requireIdentity(input.identity));
    case "recordTaskReviewVerdict":
      return handleRecordTaskReviewVerdict(input.request, input.deps.tasksService, requireIdentity(input.identity));
    case "getTaskTeamState":
      return handleGetTaskTeamState(input.request, input.deps.tasksService, input.deps.workersService);
    case "getFrontDoorNextAction":
      return handleGetFrontDoorNextAction(input.request, input.deps.frontDoorNextActionService);
    case "listWorkerSessions":
      return handleListWorkerSessions(input.request, input.deps.workerSessionsService);
    case "listPlanningLedgers":
      return handleListPlanningLedgers(input.request, input.deps.planningLedgersService);
    case "createPlanningLedger":
      return handleCreatePlanningLedger(input.request, input.deps.memoryService, requireIdentity(input.identity));
    case "revisePlanningLedger":
      return handleRevisePlanningLedger(input.request, input.deps.memoryService, requireIdentity(input.identity));
    case "linkPlanningLedger":
      return handleLinkPlanningLedger(input.request, input.deps.memoryService, requireIdentity(input.identity));
    case "closePlanningLedger":
      return handleClosePlanningLedger(input.request, input.deps.memoryService, requireIdentity(input.identity));
    case "startTask":
      return handleStartTask(input.request, input.deps.tasksService, requireIdentity(input.identity));
    case "listTasks":
      return handleListTasks(input.request, input.deps.tasksService);
    case "claimTask":
      return handleClaimTask(input.request, input.deps.tasksService, requireIdentity(input.identity));
    case "releaseTaskClaim":
      return handleReleaseTaskClaim(input.request, input.deps.tasksService, requireIdentity(input.identity));
    case "updateTask":
      return handleUpdateTask(
        input.request,
        input.deps.tasksService,
        input.pathParam ?? "",
        requireIdentity(input.identity),
      );
    case "searchEvents":
      return handleSearchEvents(input.request, input.deps.memoryService);
    case "memoryCompressionCandidates":
      return handleMemoryCompressionCandidates(input.request, input.deps.memoryService);
    case "warmStart":
      return handleWarmStart(input.request, input.deps.contextService);
    case "listQuestions":
      return handleListQuestions(input.request, input.deps.questionsService);
    case "listFacts":
      return handleListFacts(input.request, input.deps.factsService);
    case "rebuildFacts":
      return handleRebuildFactsProjection(input.deps.factsService);
    case "publishExecutorCapabilityProjection":
      return handlePublishExecutorCapabilityProjection(
        input.request,
        input.deps.eventStore,
        requireIdentity(input.identity).authenticatedAgentId,
      );
    case "readExecutorCapabilityProjection":
      return handleReadExecutorCapabilityProjection(
        input.request,
        input.deps.eventStore,
      );
    case "publishWorkerFleetState":
      return handlePublishWorkerFleetState(
        input.request,
        input.deps.eventStore,
        requireIdentity(input.identity).authenticatedAgentId,
      );
    case "readWorkerFleetState":
      return handleReadWorkerFleetState(
        input.request,
        input.deps.eventStore,
      );
    case "retireWorkerFleetState":
      return handleRetireWorkerFleetState(
        input.request,
        input.deps.eventStore,
      );
    case "listUnclaimedDispatchIntents":
      return handleListUnclaimedDispatchIntents(
        input.request,
        input.deps.eventStore,
      );
    case "claimDispatchIntent":
      return handleClaimDispatchIntent(
        input.request,
        input.deps.eventStore,
        requireIdentity(input.identity).authenticatedAgentId,
      );
    case "recordDispatchIntentSpawnAttempt":
      return handleRecordDispatchIntentSpawnAttempt(
        input.request,
        input.deps.eventStore,
        requireIdentity(input.identity).authenticatedAgentId,
      );
    default:
      throw new Error(`Unsupported HTTP handler \"${handler}\".`);
  }
}
