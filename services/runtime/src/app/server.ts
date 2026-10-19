import { createRuntimeContext } from "./runtime.js";
import { loadConfig, type RuntimeConfig } from "../platform/config/index.js";
import { log } from "../platform/logging/index.js";
import { createHttpHandler } from "../transport/http/index.js";
import { MCP_STREAM_KEEPALIVE_MS } from "../transport/mcp/stream-response.js";

/**
 * How long Bun keeps an idle connection open, in seconds.
 *
 * Unset, Bun closes a connection after 10 s without traffic. The MCP stream
 * sends its first keepalive at MCP_STREAM_KEEPALIVE_MS (15 s), so every idle
 * MCP stream was cut before its first keepalive could arrive and the client had
 * to reconnect -- dcp2 logged "[Bun.serve]: request timed out after 10
 * seconds" (2026-09-24). Four keepalive intervals of headroom, within Bun's
 * 255 s ceiling.
 */
export const RUNTIME_HTTP_IDLE_TIMEOUT_SECONDS = Math.min(255, Math.ceil((MCP_STREAM_KEEPALIVE_MS * 4) / 1000));

interface RuntimeApp {
  readonly fetch: (request: Request) => Promise<Response>;
  shutdown(): Promise<void>;
}

export interface RunningServer {
  readonly port: number;
  shutdown(): Promise<void>;
}

async function createRuntimeApp(
  config: RuntimeConfig,
): Promise<RuntimeApp> {
  const runtime = await createRuntimeContext(config);
  log.debug("event_store_initialized", { backend: config.storageBackend });

  return {
    fetch: createHttpHandler({
      config,
      contextService: runtime.contextService,
      eventStore: runtime.eventStore,
      factsService: runtime.factsService,
      frontDoorActionsService: runtime.frontDoorActionsService,
      frontDoorActionHelpersService: runtime.frontDoorActionHelpersService,
      frontDoorBriefingService: runtime.frontDoorBriefingService,
      frontDoorCloseFlowService: runtime.frontDoorCloseFlowService,
      frontDoorCloseHandoffService: runtime.frontDoorCloseHandoffService,
      frontDoorExecutionFlowService: runtime.frontDoorExecutionFlowService,
      frontDoorLedgerTasksService: runtime.frontDoorLedgerTasksService,
      frontDoorNextActionService: runtime.frontDoorNextActionService,
      frontDoorProjectNextWorkService: runtime.frontDoorProjectNextWorkService,
      frontDoorProjectQueueService: runtime.frontDoorProjectQueueService,
      frontDoorProjectStaffingDashboardService: runtime.frontDoorProjectStaffingDashboardService,
      frontDoorReviewHandoffEvidenceService: runtime.frontDoorReviewHandoffEvidenceService,
      frontDoorReviewHandoffService: runtime.frontDoorReviewHandoffService,
      frontDoorReviewFlowService: runtime.frontDoorReviewFlowService,
      frontDoorReworkFlowService: runtime.frontDoorReworkFlowService,
      frontDoorShapeTaskService: runtime.frontDoorShapeTaskService,
      frontDoorStartLifecycleWorkService: runtime.frontDoorStartLifecycleWorkService,
      graphsService: runtime.graphsService,
      identityService: runtime.identityService,
      memoryService: runtime.memoryService,
      mcpSchemaAuditGateProjects: runtime.mcpSchemaAuditGateProjects,
      planningLedgersService: runtime.planningLedgersService,
      questionsService: runtime.questionsService,
      searchAdapter: runtime.searchAdapter,
      tasksService: runtime.tasksService,
      workersService: runtime.workersService,
      workerSessionsService: runtime.workerSessionsService,
      workflowTemplatesService: runtime.workflowTemplatesService,
    }),
    shutdown: async (): Promise<void> => {
      await runtime.shutdown();
    },
  };
}

export async function startRuntimeServer(
  config: RuntimeConfig = loadConfig(),
): Promise<RunningServer> {
  const app = await createRuntimeApp(config);
  const server = Bun.serve({
    fetch: app.fetch,
    idleTimeout: RUNTIME_HTTP_IDLE_TIMEOUT_SECONDS,
    port: config.httpPort,
  });

  return {
    port: server.port ?? config.httpPort,
    shutdown: async (): Promise<void> => {
      server.stop(true);
      await app.shutdown();
    },
  };
}
