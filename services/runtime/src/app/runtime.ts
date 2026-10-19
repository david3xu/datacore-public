import { createAdapterRuntime } from "../adapters/index.js";
import type { RuntimeConfig } from "../platform/config/index.js";
import { ContextService } from "../features/context/service.js";
import { FactsService } from "../features/facts/service.js";
import { FrontDoorActionsService } from "../features/front-door/actions.js";
import { FrontDoorActionHelpersService } from "../features/front-door/action-helpers.js";
import { FrontDoorBriefingService } from "../features/front-door/briefing.js";
import { FrontDoorCloseFlowService } from "../features/front-door/close-flow.js";
import { FrontDoorExecutionFlowService } from "../features/front-door/execution-flow.js";
import { resolveProjectionReaderConfig } from "../features/front-door/executor-capability-projection.js";
import { FrontDoorLedgerTasksService } from "../features/front-door/ledger-tasks.js";
import { FrontDoorNextActionService } from "../features/front-door/next-action.js";
import { FrontDoorCloseHandoffService } from "../features/front-door/close-handoff.js";
import { FrontDoorProjectNextWorkService } from "../features/front-door/project-next-work.js";
import { FrontDoorProjectQueueService } from "../features/front-door/project-queue.js";
import { FrontDoorProjectStaffingDashboardService } from "../features/front-door/project-staffing-dashboard.js";
import { FrontDoorReviewHandoffEvidenceService } from "../features/front-door/review-handoff-evidence.js";
import { FrontDoorReviewHandoffService } from "../features/front-door/review-handoff.js";
import { FrontDoorReviewFlowService } from "../features/front-door/review-flow.js";
import { FrontDoorReworkFlowService } from "../features/front-door/rework-flow.js";
import { FrontDoorRoutingExplanationService } from "../features/front-door/routing-explanations.js";
import { FrontDoorShapeTaskService } from "../features/front-door/shape-task.js";
import { FrontDoorStartLifecycleWorkService } from "../features/front-door/start-lifecycle-work.js";
import { TaskBriefService } from "../features/front-door/task-brief.js";
import { WorkflowFailureSummaryService } from "../features/front-door/workflow-failure.js";
import { GraphsService } from "../features/graphs/service.js";
import {
  MemoryService,
  type MemoryServiceEventInvariant,
  type MemoryServiceExternalEventGuard,
} from "../features/memory/service.js";
import { assertNoStatusRegression } from "../features/tasks/task-lifecycle-guards.js";
import { readLifecycleStatus, readTaskId } from "../features/tasks/parsing.js";
import { PlanningLedgersService } from "../features/planning-ledgers/service.js";
import { FileRelevanceProjectionStatusProvider } from "../features/memory/relevance-projection.js";
import { IdentityService } from "../platform/identity/index.js";
import { QuestionsService } from "../features/questions/service.js";
import { TasksService } from "../features/tasks/service.js";
import {
  loadWorkflowTemplates,
  WorkflowTemplatesService,
} from "../features/templates/service.js";
import { WorkersService } from "../features/workers/service.js";
import { WorkerSessionsService } from "../features/workers/sessions.js";
import type { SearchAdapter } from "../adapters/search/contract.js";
import type { StorageAdapter } from "../adapters/storage/contract.js";
import {
  DEFAULT_MCP_SCHEMA_AUDIT_GATE_PROJECTS,
  DEFAULT_WORKER_PRESENCE_PATH,
  DEFAULT_WORKER_REGISTRY_PATH,
} from "../platform/config/index.js";

export interface RuntimeContext {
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
  shutdown(): Promise<void>;
}


/**
 * Build the MemoryService pre-append invariant for task completion guards
 * and status-regression rejection on log_event and direct event-POST paths.
 * See install-bug-5-followup-2026-06-02 for the status-regression context.
 *
 * Completion evidence and current-source checks run for any event asserting
 * completion. The task lookup is best-effort and applies only to explicit
 * runnable-lane task_update statuses (created/assigned/rework): if reading the
 * existing task fails, the invariant allows the append so first-time task
 * creation through log_event still succeeds. Actual regressions surface as
 * 422 ConfigurationError, matching TasksService.updateTask.
 */
export function buildExternalTaskEventGuard(
  tasksService: TasksService,
): MemoryServiceExternalEventGuard {
  return async (event) => {
    await tasksService.assertExternalTaskEventAllowed(event);
  };
}

export function buildTaskStatusRegressionInvariant(
  tasksService: TasksService,
): MemoryServiceEventInvariant {
  return async (event) => {
    // Completion evidence and current-source checks used to live only on
    // TasksService.updateTask, so a completion written straight to
    // MemoryService could bypass them. Run both at the same storage edge for
    // any event asserting completion, regardless of its event type.
    const assertedStatus = event.type === "task_complete"
      ? "completed"
      : readLifecycleStatus(event.context?.status);
    if (assertedStatus === "completed") {
      const completingTaskId = readTaskId(event.context);
      await tasksService.assertAppendCompletionGuards({
        context: event.context as Record<string, unknown> | undefined,
        project: event.project,
        status: "completed",
        taskId: completingTaskId,
      });
    }

    if (event.type !== "task_update") {
      return;
    }
    const newStatus = readLifecycleStatus(event.context?.status);
    if (!newStatus) {
      return;
    }
    const taskId = readTaskId(event.context);
    if (!taskId) {
      return;
    }
    let existingTask;
    try {
      existingTask = await tasksService.getTask(taskId, event.project);
    } catch {
      // First event for this task, or projection unreadable. The
      // guard cannot meaningfully run without an existingTask shape;
      // let the append proceed and rely on schema validation upstream
      // to catch anything malformed.
      return;
    }
    assertNoStatusRegression(taskId, newStatus, existingTask);
  };
}

function buildPlanningLedgerCloseInvariant(
  planningLedgersService: PlanningLedgersService,
): MemoryServiceEventInvariant {
  return async (event) => {
    await planningLedgersService.assertCloseEventAllowed(event);
  };
}

export async function createRuntimeContext(
  config: RuntimeConfig,
): Promise<RuntimeContext> {
  const mcpSchemaAuditGateProjects =
    config.mcpSchemaAuditGateProjects ?? DEFAULT_MCP_SCHEMA_AUDIT_GATE_PROJECTS;
  const adapters = createAdapterRuntime({
    databaseUrl: config.databaseUrl,
    searchBackend: config.searchBackend,
    storageBackend: config.storageBackend,
  });
  await adapters.init();
  const identityService = new IdentityService(adapters.storage, config);
  const relevanceProjection = config.relevanceProjectionEnabled
    ? new FileRelevanceProjectionStatusProvider(
        adapters.storage,
        config.relevanceProjectionManifestPath,
      )
    : undefined;

  const memoryService = new MemoryService(
    adapters.storage,
    adapters.search,
    relevanceProjection,
  );
  const factsService = new FactsService(adapters.storage);
  const questionsService = new QuestionsService(adapters.storage);
  const planningLedgersService = new PlanningLedgersService(adapters.storage);
  const tasksService = new TasksService(
    adapters.storage,
    memoryService,
    config.taskEvidenceGateProjects,
    config.runtimeCurrentSourceGateProjects,
    config.runtimeCurrentSource,
  );

  // Status-regression invariant (install-bug #5 follow-up, 2026-06-02).
  // The original install-bug #5 fix added assertNoStatusRegression to
  // TasksService.updateTask, but a smoke test on the deployed 0.1.28
  // image proved the guard was bypassed by the log_event MCP tool and
  // direct POST /api/v1/events writes — both reach storage through
  // MemoryService.appendEvent without going through TasksService.
  //
  // Lift the guard to the storage-edge by attaching it as a
  // MemoryService pre-append invariant. The invariant runs for every
  // task_update event regardless of which entry point produced it:
  //   - TasksService.updateTask (defense in depth — the in-service
  //     guard still surfaces the error with full UpdateTaskInput
  //     context before reaching this layer)
  //   - log_event MCP tool → memoryService.appendEvent (NEW guard path)
  //   - POST /api/v1/events HTTP → memoryService.appendEvent (NEW)
  //   - any future entry point that uses MemoryService directly
  const taskStatusRegressionInvariant = buildTaskStatusRegressionInvariant(tasksService);
  const planningLedgerCloseInvariant = buildPlanningLedgerCloseInvariant(planningLedgersService);
  memoryService.setEventInvariant(async (event) => {
    await taskStatusRegressionInvariant(event);
    await planningLedgerCloseInvariant(event);
  });
  // External callers of the generic append surfaces get the same task write
  // guards start_task, update_task and record_review_verdict apply (Stage 0b.1).
  memoryService.setExternalEventGuard(buildExternalTaskEventGuard(tasksService));

  const workersService = new WorkersService(
    config.workerRegistryPath ?? DEFAULT_WORKER_REGISTRY_PATH,
    config.workerPresencePath ?? DEFAULT_WORKER_PRESENCE_PATH,
    // ADR 0028: table state takes precedence over the two files. Passing the
    // store here is what makes a hosted Runtime able to see presence at all;
    // without it the service stays file-only, which is what a local install
    // that publishes nothing still gets.
    adapters.storage,
  );
  // TaskBriefService composes Runtime-owned task state for the
  // task-scoped warm_start surface (ADR 0022). It is constructed after
  // its dependencies and injected into ContextService so that warm_start
  // remains the single front-door context tool. WorkerSessionsService
  // must be constructed first so the brief can surface the latest
  // worker_session for the task via the same projection consumers of
  // get_task_team_state already use. PlanningLedgersService is already
  // constructed above and feeds the brief's linked_ledger_items field
  // via the (ADR 0020) `listPlanningLedgers({linkedTaskId})` projection.
  const workerSessionsService = new WorkerSessionsService(
    adapters.storage,
  );
  const taskBriefService = new TaskBriefService(
    tasksService,
    factsService,
    workersService,
    workerSessionsService,
    planningLedgersService,
  );
  const contextService = new ContextService(adapters.storage, taskBriefService);
  const frontDoorBriefingService = new FrontDoorBriefingService(
    tasksService,
    factsService,
    workersService,
  );
  const frontDoorActionsService = new FrontDoorActionsService(
    tasksService,
    workersService,
    {
      projectionReaderConfig: resolveProjectionReaderConfig(process.env),
      projectionStore: adapters.storage,
      workerLauncherPreflightGateProjects:
        config.workerLauncherPreflightGateProjects ?? [],
    },
  );
  const frontDoorLedgerTasksService = new FrontDoorLedgerTasksService(
    tasksService,
    planningLedgersService,
    memoryService,
    workersService,
  );
  const workflowFailureSummaryService = new WorkflowFailureSummaryService(
    memoryService,
  );
  const frontDoorRoutingExplanationService = new FrontDoorRoutingExplanationService(
    memoryService,
  );
  const frontDoorNextActionService = new FrontDoorNextActionService(
    tasksService,
    workersService,
    workflowFailureSummaryService,
  );
  const frontDoorCloseFlowService = new FrontDoorCloseFlowService(
    tasksService,
    frontDoorNextActionService,
  );
  const frontDoorCloseHandoffService = new FrontDoorCloseHandoffService(
    tasksService,
    frontDoorCloseFlowService,
  );
  const frontDoorReviewHandoffService = new FrontDoorReviewHandoffService(
    tasksService,
    workersService,
  );
  const frontDoorReviewFlowService = new FrontDoorReviewFlowService(
    tasksService,
    frontDoorNextActionService,
    frontDoorReviewHandoffService,
    frontDoorActionsService,
  );
  const frontDoorShapeTaskService = new FrontDoorShapeTaskService(
    tasksService,
    frontDoorNextActionService,
    frontDoorReviewHandoffService,
  );
  const graphsService = new GraphsService({
    appendEvent: (payload, identity) => memoryService.appendEvent(payload, identity),
    appendEventIdempotent: (payload, eventId, identity) => memoryService.appendEventIdempotent(payload, eventId, identity),
    listEvents: (input) => memoryService.listEvents(input),
  });
  const frontDoorActionHelpersService = new FrontDoorActionHelpersService(
    frontDoorNextActionService,
    frontDoorActionsService,
  );
  const frontDoorExecutionFlowService = new FrontDoorExecutionFlowService(
    tasksService,
    frontDoorShapeTaskService,
    frontDoorActionHelpersService,
  );
  const frontDoorReworkFlowService = new FrontDoorReworkFlowService(
    tasksService,
    frontDoorReviewHandoffService,
    frontDoorExecutionFlowService,
  );
  const frontDoorProjectQueueService = new FrontDoorProjectQueueService(
    tasksService,
    frontDoorNextActionService,
    frontDoorRoutingExplanationService,
  );
  const frontDoorProjectNextWorkService = new FrontDoorProjectNextWorkService(
    frontDoorProjectQueueService,
  );
  const frontDoorProjectStaffingDashboardService = new FrontDoorProjectStaffingDashboardService(
    frontDoorProjectQueueService,
  );
  const frontDoorReviewHandoffEvidenceService = new FrontDoorReviewHandoffEvidenceService(
    tasksService,
    workersService,
  );
  const frontDoorStartLifecycleWorkService = new FrontDoorStartLifecycleWorkService(
    memoryService,
    frontDoorLedgerTasksService,
    planningLedgersService,
  );
  const workflowTemplates = config.workflowTemplatesPath
    ? loadWorkflowTemplates(config.workflowTemplatesPath)
    : [];
  const workflowTemplatesService = new WorkflowTemplatesService(
    tasksService,
    workflowTemplates,
  );

  return {
    config,
    contextService,
    eventStore: adapters.storage,
    factsService,
    frontDoorActionsService,
    frontDoorActionHelpersService,
    frontDoorBriefingService,
    frontDoorCloseFlowService,
    frontDoorCloseHandoffService,
    frontDoorExecutionFlowService,
    frontDoorLedgerTasksService,
    frontDoorNextActionService,
    frontDoorProjectNextWorkService,
    frontDoorProjectQueueService,
    frontDoorProjectStaffingDashboardService,
    frontDoorReviewHandoffEvidenceService,
    frontDoorReviewHandoffService,
    frontDoorReviewFlowService,
    frontDoorReworkFlowService,
    frontDoorShapeTaskService,
    frontDoorStartLifecycleWorkService,
    graphsService,
    identityService,
    memoryService,
    mcpSchemaAuditGateProjects,
    planningLedgersService,
    questionsService,
    searchAdapter: adapters.search,
    tasksService,
    workersService,
    workerSessionsService,
    workflowTemplatesService,
    shutdown: async (): Promise<void> => {
      await adapters.shutdown();
    },
  };
}
