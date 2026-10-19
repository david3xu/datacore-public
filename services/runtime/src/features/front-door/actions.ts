import { readOptionalString, REVIEW_VERDICT, TASK_PHASE, TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import { ConfigurationError } from "../../platform/errors/index.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import {
  type ApiResponseMode,
  toApiTaskActionResponse,
  toApiTaskReviewVerdictResponse,
  toApiTaskTeamState,
} from "../tasks/serializers.js";
import { isPastRunnableLane } from "../tasks/task-lifecycle-guards.js";
import type { TasksService } from "../tasks/service.js";
import type { TaskTeamState, TaskView } from "../tasks/types.js";
import type { WorkersService } from "../workers/service.js";
import {
  preflightWakeWorker,
  type DispatchPreflightResult,
  type ProjectionReaderConfig,
} from "./executor-capability-projection.js";
import {
  evaluateWorkerLauncherPreflight,
  isWorkerLauncherPreflightGated,
  type WorkerLauncherPreflightResult,
} from "./worker-launcher-preflight.js";

interface FrontDoorActionsServiceOptions {
  readonly projectionReaderConfig: ProjectionReaderConfig;
  /**
   * Runtime-owned projection store (ADR 0026). Optional so existing callers and
   * tests that only exercise the file transport stay valid; when present the
   * table is preferred and the file path becomes fallback.
   */
  readonly projectionStore?: Pick<
    StorageAdapter,
    "getExecutorCapabilityProjection"
  >;
  readonly workerLauncherPreflightGateProjects: readonly string[];
}

interface SendToReviewInput {
  readonly content?: string;
  readonly project?: string;
  readonly requestedReviewer?: string;
  readonly responseMode?: ApiResponseMode;
  readonly source: string;
  readonly taskId: string;
}

interface WakeWorkerInput {
  readonly content?: string;
  readonly project?: string;
  readonly requestedAssignedTo?: string;
  readonly responseMode?: ApiResponseMode;
  readonly source: string;
  readonly taskId: string;
}

interface RequestReworkInput {
  readonly content: string;
  readonly evidence?: readonly string[];
  readonly project?: string;
  readonly source: string;
  readonly taskId: string;
}

interface FrontDoorHealthInput {
  readonly project?: string;
  readonly responseMode?: ApiResponseMode;
  readonly taskId: string;
}

interface ReviewTaskSeed {
  readonly assignedExistingTask?: boolean;
  readonly created: boolean;
  readonly event?: Awaited<ReturnType<TasksService["startTask"]>>;
  readonly taskId: string;
}

const REVIEWER_HINT_CONTEXT_KEY = "reviewer_hint";

const TERMINAL_REVIEW_TASK_STATUSES = new Set<string>([
  TASK_STATUS.completed,
  TASK_STATUS.failed,
]);

function reviewerHintFromTask(task: TaskView): string | undefined {
  // Walk events newest-first. For each event, check context.metadata.reviewer_hint
  // (current canonical location) before falling back to context.reviewer_hint
  // (legacy location used by tasks written before the schema-compliance fix).
  // Both locations are searched on the same event so a single rewrite event
  // can either preserve or override the hint without surgery on prior events.
  for (let index = task.events.length - 1; index >= 0; index -= 1) {
    const context = task.events[index]?.context;
    if (!context) continue;
    const metadata = context.metadata;
    const fromMetadata = isJsonObject(metadata)
      ? readOptionalString(metadata[REVIEWER_HINT_CONTEXT_KEY])
      : undefined;
    if (fromMetadata) {
      return fromMetadata;
    }
    const fromLegacyTopLevel = readOptionalString(context[REVIEWER_HINT_CONTEXT_KEY]);
    if (fromLegacyTopLevel) {
      return fromLegacyTopLevel;
    }
  }
  return undefined;
}

function resolveRequestedReviewer(input: SendToReviewInput, task: TaskView): string | undefined {
  return readOptionalString(input.requestedReviewer) ?? reviewerHintFromTask(task);
}

function isReviewHandoffReady(state: TaskTeamState): boolean {
  return (state.phase === TASK_PHASE.implementation || state.phase === TASK_PHASE.rework)
    && state.status === TASK_STATUS.completed
    && state.lifecycleReadiness.ready;
}

function reviewTaskIdFor(implementationTaskId: string, sequence: number): string {
  const lifecyclePrefix = "lifecycle-impl-";
  const base = implementationTaskId.startsWith(lifecyclePrefix)
    ? `lifecycle-review-${implementationTaskId.slice(lifecyclePrefix.length)}`
    : `${implementationTaskId}-review`;
  return sequence <= 1 ? base : `${base}-${sequence}`;
}

export class FrontDoorActionsService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly workersService: WorkersService,
    private readonly options: FrontDoorActionsServiceOptions,
  ) {}

  async sendToReview(
    input: SendToReviewInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const implementationTask = await this.tasksService.getTask(input.taskId, input.project);
    const teamState = await this.tasksService.getTaskTeamState(
      {
        project: implementationTask.project,
        taskId: implementationTask.taskId,
      },
      this.workersService,
    );
    if (!isReviewHandoffReady(teamState)) {
      throw new ConfigurationError(
        "Task is not ready for review handoff.",
        422,
        {
          blockers: teamState.lifecycleReadiness.blockers,
          phase: teamState.phase,
          project: teamState.project,
          status: teamState.status,
          task_id: teamState.taskId,
        },
      );
    }

    const requestedReviewer = resolveRequestedReviewer(input, implementationTask);
    const action = await this.tasksService.requestTaskAction(
      {
        action: "review",
        content: input.content,
        project: input.project,
        requestedAssignedTo: requestedReviewer,
        source: input.source,
        taskId: input.taskId,
      },
      identity,
    );
    const reviewTask = await this.ensureReviewTask(
      implementationTask,
      requestedReviewer,
      input.source,
      identity,
    );

    return {
      action_request: toApiTaskActionResponse(action),
      front_door_action: "send_to_review",
      review_task_created: reviewTask.created,
      ...(reviewTask.event
        ? {
          review_task_event: {
            event_id: reviewTask.event.eventId,
            project: reviewTask.event.project,
            source: reviewTask.event.source,
            timestamp: reviewTask.event.timestamp,
            type: reviewTask.event.type,
          },
        }
        : {}),
      review_task_id: reviewTask.taskId,
      task_team_state: toApiTaskTeamState(teamState, input.responseMode),
    };
  }

  private async ensureReviewTask(
    implementationTask: TaskView,
    requestedReviewer: string | undefined,
    source: string,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<ReviewTaskSeed> {
    const existingTasks = await this.tasksService.listTasks({
      limit: 100,
      project: implementationTask.project,
      status: "all",
    });
    const reviewTasks = existingTasks.tasks.filter(
      (task) => task.phase === TASK_PHASE.review && task.reviewFor === implementationTask.taskId,
    );
    const activeReviewTask = reviewTasks.find(
      (task) => !TERMINAL_REVIEW_TASK_STATUSES.has(task.status),
    );
    if (activeReviewTask) {
      if (requestedReviewer && !activeReviewTask.assignedTo) {
        await this.tasksService.updateTask(
          {
            assignedTo: requestedReviewer,
            content: `Assigned review task ${activeReviewTask.taskId} to ${requestedReviewer}.`,
            context: {
              depends_on: activeReviewTask.dependsOn.length > 0
                ? [...activeReviewTask.dependsOn]
                : [implementationTask.taskId],
              phase: TASK_PHASE.review,
              review_for: implementationTask.taskId,
            },
            project: implementationTask.project,
            source,
            status: TASK_STATUS.assigned,
            taskId: activeReviewTask.taskId,
            taskType: activeReviewTask.taskType ?? implementationTask.taskType,
          },
          identity,
        );
        return {
          assignedExistingTask: true,
          created: false,
          taskId: activeReviewTask.taskId,
        };
      }
      return { created: false, taskId: activeReviewTask.taskId };
    }

    const reviewTaskId = reviewTaskIdFor(implementationTask.taskId, reviewTasks.length + 1);
    const event = await this.tasksService.startTask(
      {
        assignedTo: requestedReviewer,
        context: {
          depends_on: [implementationTask.taskId],
          phase: TASK_PHASE.review,
          review_for: implementationTask.taskId,
        },
        project: implementationTask.project,
        source,
        status: requestedReviewer ? TASK_STATUS.assigned : TASK_STATUS.created,
        summary: `Review ${implementationTask.taskId}: ${implementationTask.summary}`,
        taskId: reviewTaskId,
        taskType: implementationTask.taskType,
      },
      identity,
    );

    return { created: true, event, taskId: reviewTaskId };
  }

  async wakeWorker(
    input: WakeWorkerInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const actionName = input.requestedAssignedTo ? "delegate" : "continue";
    const action = await this.tasksService.requestTaskAction(
      {
        action: actionName,
        content: input.content,
        project: input.project,
        requestedAssignedTo: input.requestedAssignedTo,
        source: input.source,
        taskId: input.taskId,
      },
      identity,
    );
    const teamState = await this.tasksService.getTaskTeamState(
      {
        project: action.event.project,
        taskId: action.taskId,
      },
      this.workersService,
    );

    const preflight: DispatchPreflightResult = await preflightWakeWorker(
      {
        assignedTo: input.requestedAssignedTo ?? action.currentAssignedTo,
        phase: teamState.phase,
        project: teamState.project,
        taskType: teamState.taskType,
      },
      this.options.projectionReaderConfig,
      undefined,
      this.options.projectionStore,
    );

    const response: Record<string, unknown> = {
      action_request: toApiTaskActionResponse(action),
      dispatch_preflight: preflight,
      front_door_action: "wake_worker",
      task_team_state: toApiTaskTeamState(teamState, input.responseMode),
    };
    if (
      isWorkerLauncherPreflightGated(
        teamState.project,
        this.options.workerLauncherPreflightGateProjects,
      )
    ) {
      const workerLauncherPreflight: WorkerLauncherPreflightResult =
        evaluateWorkerLauncherPreflight(teamState.eligibleWorkers);
      response.worker_launcher_preflight = workerLauncherPreflight;
    }

    // The Coordinator poller claims only {created, assigned, rework}. Waking a
    // task outside that lane records an intent nothing can ever act on, and the
    // response otherwise reads as a clean dispatch: accepted_action delegate,
    // dispatch_preflight ok, worker_launcher_preflight ok. An operator watched
    // roughly 27 poll cycles pass on a completed task before concluding the
    // wake had been a no-op. Say so up front, and name the mechanism that does
    // work -- a rework is a NEW task carrying rework_of, never a reopened one,
    // because assertNoStatusRegression forbids returning to the runnable lane.
    if (isPastRunnableLane(teamState.status)) {
      response.workflow_failure_summary = {
        category: "lifecycle_blocked",
        code: "task_past_runnable_lane",
        detail:
          `Task ${teamState.taskId} is ${teamState.status}. The Coordinator poller claims only `
          + "created, assigned, and rework, so this wake was recorded but nothing can act on it.",
        next_step:
          "Create a new task with rework_of set to this task id (create_task_from_planning_ledger "
          + "accepts rework_of) rather than waking this one. A task past the runnable lane cannot "
          + "return to it.",
        owner: "runtime",
        summary: "Blocked by lifecycle state: the wake cannot be claimed by any worker.",
      };
    }

    return response;
  }

  async requestRework(
    input: RequestReworkInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const verdict = await this.tasksService.recordTaskReviewVerdict(
      {
        content: input.content,
        evidence: input.evidence,
        project: input.project,
        source: input.source,
        taskId: input.taskId,
        verdict: REVIEW_VERDICT.reworkRequested,
      },
      identity,
    );
    const [reviewTaskState, reviewedTaskState] = await Promise.all([
      this.tasksService.getTaskTeamState(
        {
          project: verdict.event.project,
          taskId: verdict.taskId,
        },
        this.workersService,
      ),
      this.tasksService.getTaskTeamState(
        {
          project: verdict.event.project,
          taskId: verdict.reviewFor,
        },
        this.workersService,
      ),
    ]);

    return {
      front_door_action: "request_rework",
      review_task_team_state: toApiTaskTeamState(reviewTaskState),
      review_verdict: toApiTaskReviewVerdictResponse(verdict),
      reviewed_task_team_state: toApiTaskTeamState(reviewedTaskState),
    };
  }

  async healthOf(input: FrontDoorHealthInput): Promise<Record<string, unknown>> {
    const teamState = await this.tasksService.getTaskTeamState(
      {
        project: input.project,
        taskId: input.taskId,
      },
      this.workersService,
    );

    return {
      front_door_action: "front_door_health_of",
      task_team_state: toApiTaskTeamState(teamState, input.responseMode),
    };
  }
}
