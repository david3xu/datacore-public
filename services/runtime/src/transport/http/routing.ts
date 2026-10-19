import { ROUTE_TABLE, type RouteEntry } from "../../platform/contracts/endpoints.js";
import { ConfigurationError, PermanentError } from "../../platform/errors/index.js";
import type { RuntimeConfig } from "../../platform/config/index.js";
import type { SearchAdapter } from "../../adapters/search/contract.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import type { IdentityService } from "../../platform/identity/index.js";
import type { ContextService } from "../../features/context/service.js";
import type { FactsService } from "../../features/facts/service.js";
import type { FrontDoorActionsService } from "../../features/front-door/actions.js";
import type { FrontDoorActionHelpersService } from "../../features/front-door/action-helpers.js";
import type { FrontDoorBriefingService } from "../../features/front-door/briefing.js";
import type { FrontDoorCloseFlowService } from "../../features/front-door/close-flow.js";
import type { FrontDoorCloseHandoffService } from "../../features/front-door/close-handoff.js";
import type { FrontDoorExecutionFlowService } from "../../features/front-door/execution-flow.js";
import type { FrontDoorLedgerTasksService } from "../../features/front-door/ledger-tasks.js";
import type { FrontDoorNextActionService } from "../../features/front-door/next-action.js";
import type { FrontDoorProjectNextWorkService } from "../../features/front-door/project-next-work.js";
import type { FrontDoorProjectQueueService } from "../../features/front-door/project-queue.js";
import type { FrontDoorProjectStaffingDashboardService } from "../../features/front-door/project-staffing-dashboard.js";
import type { FrontDoorReviewHandoffEvidenceService } from "../../features/front-door/review-handoff-evidence.js";
import type { FrontDoorReviewHandoffService } from "../../features/front-door/review-handoff.js";
import type { FrontDoorReviewFlowService } from "../../features/front-door/review-flow.js";
import type { FrontDoorReworkFlowService } from "../../features/front-door/rework-flow.js";
import type { FrontDoorShapeTaskService } from "../../features/front-door/shape-task.js";
import type { FrontDoorStartLifecycleWorkService } from "../../features/front-door/start-lifecycle-work.js";
import type { GraphsService } from "../../features/graphs/service.js";
import type { MemoryService } from "../../features/memory/service.js";
import type { PlanningLedgersService } from "../../features/planning-ledgers/service.js";
import type { QuestionsService } from "../../features/questions/service.js";
import type { TasksService } from "../../features/tasks/service.js";
import type { WorkersService } from "../../features/workers/service.js";
import type { WorkerSessionsService } from "../../features/workers/sessions.js";
import type { WorkflowTemplatesService } from "../../features/templates/service.js";

export interface HttpHandlerDependencies {
  readonly config: RuntimeConfig;
  readonly contextService: ContextService;
  readonly eventStore: StorageAdapter;
  readonly factsService: FactsService;
  readonly frontDoorActionsService: FrontDoorActionsService;
  readonly frontDoorActionHelpersService: FrontDoorActionHelpersService;
  readonly frontDoorBriefingService: FrontDoorBriefingService;
  readonly frontDoorCloseFlowService: FrontDoorCloseFlowService;
  readonly frontDoorCloseHandoffService: FrontDoorCloseHandoffService;
  readonly frontDoorExecutionFlowService: FrontDoorExecutionFlowService;
  readonly frontDoorLedgerTasksService: FrontDoorLedgerTasksService;
  readonly frontDoorNextActionService: FrontDoorNextActionService;
  readonly frontDoorProjectNextWorkService: FrontDoorProjectNextWorkService;
  readonly frontDoorProjectQueueService: FrontDoorProjectQueueService;
  readonly frontDoorProjectStaffingDashboardService: FrontDoorProjectStaffingDashboardService;
  readonly frontDoorReviewHandoffEvidenceService: FrontDoorReviewHandoffEvidenceService;
  readonly frontDoorReviewHandoffService: FrontDoorReviewHandoffService;
  readonly frontDoorReviewFlowService: FrontDoorReviewFlowService;
  readonly frontDoorReworkFlowService: FrontDoorReworkFlowService;
  readonly frontDoorShapeTaskService: FrontDoorShapeTaskService;
  readonly frontDoorStartLifecycleWorkService: FrontDoorStartLifecycleWorkService;
  readonly graphsService: GraphsService;
  readonly identityService: IdentityService;
  readonly memoryService: MemoryService;
  readonly mcpSchemaAuditGateProjects: readonly string[];
  readonly planningLedgersService: PlanningLedgersService;
  readonly questionsService: QuestionsService;
  readonly searchAdapter: SearchAdapter;
  readonly tasksService: TasksService;
  readonly workersService: WorkersService;
  readonly workerSessionsService: WorkerSessionsService;
  readonly workflowTemplatesService: WorkflowTemplatesService;
}

interface RouteMatchResult {
  readonly entry: RouteEntry;
  readonly pathParam?: string;
}

function readTaskPathParam(pathname: string, prefix: string): string {
  const encoded = pathname.slice(prefix.length);
  if (!encoded) {
    throw new PermanentError("Route not found.", 404, {
      method: "PATCH",
      path: pathname,
    });
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    throw new ConfigurationError("Path parameter must be valid percent-encoding.", 400, {
      parameter: "task_id",
      value: encoded,
    });
  }

  if (!/^[A-Za-z0-9_-]+$/.test(decoded)) {
    throw new ConfigurationError("Path parameter does not match the published schema.", 400, {
      parameter: "task_id",
      value: decoded,
    });
  }

  return decoded;
}

export function matchRoute(request: Request, url: URL): RouteMatchResult | null {
  for (const entry of ROUTE_TABLE) {
    if (entry.method !== request.method) {
      continue;
    }

    if (entry.match.kind === "exact") {
      if (entry.match.path === url.pathname) {
        return { entry };
      }
      continue;
    }

    if (url.pathname.startsWith(entry.match.prefix)) {
      return {
        entry,
        pathParam: readTaskPathParam(url.pathname, entry.match.prefix),
      };
    }
  }

  return null;
}
