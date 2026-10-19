import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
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
import type { ContextService } from "../../features/context/service.js";
import type { MemoryService } from "../../features/memory/service.js";
import type { PlanningLedgersService } from "../../features/planning-ledgers/service.js";
import type { QuestionsService } from "../../features/questions/service.js";
import type { TasksService } from "../../features/tasks/service.js";
import type { WorkersService } from "../../features/workers/service.js";
import type { WorkflowTemplatesService } from "../../features/templates/service.js";

export interface ToolCallParams {
  readonly arguments: Record<string, unknown>;
  readonly name: string;
}

export interface McpHandlerDependencies {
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
  readonly memoryService: MemoryService;
  readonly mcpSchemaAuditGateProjects: readonly string[];
  readonly planningLedgersService: PlanningLedgersService;
  readonly questionsService: QuestionsService;
  readonly tasksService: TasksService;
  readonly workersService: WorkersService;
  readonly workflowTemplatesService: WorkflowTemplatesService;
}

export type McpAuthenticatedIdentity = AuthenticatedRequestIdentity;
