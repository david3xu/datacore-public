import {
  readOptionalString,
  readOptionalStringArray,
} from "@datacore/lifecycle-vocabulary";
import {
  DEFAULT_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS,
  DEFAULT_TASK_EVIDENCE_GATE_PROJECTS,
  type RuntimeCurrentSourceConfig,
} from "../../platform/config/index.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import { type StoredEvent } from "../../platform/events/envelope.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import type { MemoryService } from "../memory/service.js";
import type { WorkerSnapshot, WorkersService } from "../workers/service.js";
import {
  normalizeBoundedInteger,
  resolveProjectScope,
} from "../shared/query.js";
import {
  readExistingTask,
  readExistingTaskHistory,
} from "./access.js";
import {
  assertCompletionEvidence,
  assertRuntimeCurrentSourceCloseout,
} from "./task-completion-guards.js";
import { REVIEW_VERDICTS, TASK_ACTIONS, TASK_PHASES, type LifecycleStatus, readLifecycleStatus, readReviewVerdict, readTaskAction, readTaskId, readTaskPhase } from "./parsing.js";
import {
  defaultActionContent,
  findMissingRequiredEvidence,
  normalizeLeaseIdentifier,
  normalizeStatusFilter,
  normalizeTaskActionInput,
  normalizeTaskIdentifier,
} from "./normalization.js";
import type {
  AggregatingTask,
  LatestTaskActionRequest,
  StartTaskInput,
  TaskActionRequestResult,
  TaskClaim,
  TaskHistoryEvent,
  TaskLifecycleBlocker,
  TaskLifecycleReadiness,
  TaskReviewReconciliationResult,
  TaskReviewVerdictResult,
  TaskTeamState,
  TasksResponse,
  TaskView,
  TaskWakeReadiness,
  UpdateTaskInput,
} from "./types.js";
import { buildLifecycleReadiness } from "./task-lifecycle-guards.js";
import { latestTaskReviewVerdict, replayTaskViews } from "./replay.js";
import { appendTaskActionRequest } from "./commands.js";
import { claimTaskLease, releaseTaskLease } from "./leases.js";
import { buildTaskTeamStateView } from "./team-state.js";
import {
  reconcileReviewTask as reconcileTaskReview,
  recordTaskReviewVerdict as recordTaskReview,
  type ReconcileReviewTaskInput,
  type RecordTaskReviewVerdictInput,
} from "./reviews.js";
import {
  createTasksAccessContext,
  createTasksGuardContext,
  prepareTaskStartEvent,
  prepareTaskUpdateEvent,
  assertExternalTaskEventAllowed as assertExternalTaskEventAllowedFor,
} from "./service-context.js";

import { LIMIT_DEFAULT, LIMIT_MAX } from "../../platform/contracts/bounds.js";

interface ListTasksInput {
  readonly assignedTo?: string;
  readonly limit?: number;
  readonly project?: string;
  readonly status?: string;
  readonly taskId?: string;
  readonly taskType?: string;
}

interface ClaimTaskInput {
  readonly leaseSeconds?: number;
  readonly project?: string;
  readonly taskId: string;
}

interface ReleaseTaskClaimInput {
  readonly leaseId: string;
  readonly project?: string;
  readonly taskId: string;
}

interface RequestTaskActionInput {
  readonly action: string;
  readonly content?: string;
  readonly project?: string;
  readonly requestedAssignedTo?: string;
  readonly source: string;
  readonly taskId: string;
}

interface GetTaskTeamStateInput {
  readonly project?: string;
  readonly taskId: string;
}

export class TasksService {
  constructor(
    private readonly eventStore: StorageAdapter,
    private readonly memoryService: MemoryService,
    private readonly taskEvidenceGateProjects: readonly string[] = DEFAULT_TASK_EVIDENCE_GATE_PROJECTS,
    private readonly runtimeCurrentSourceGateProjects: readonly string[] = DEFAULT_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS,
    private readonly runtimeCurrentSource: RuntimeCurrentSourceConfig = {
      diagnostic: "Runtime current-source status was not configured.",
      status: "unknown",
      version: "0.0.0-unknown",
    },
  ) {}

  private accessContext() {
    return createTasksAccessContext(
      this.eventStore,
      async (input: {
        readonly limit?: number;
        readonly project?: string;
        readonly status?: string;
        readonly taskId?: string;
        readonly taskType?: string;
      }) => await this.listTasks(input),
    );
  }

  /**
   * Run completion guards for an event arriving at the storage edge.
   *
   * Completion evidence and current-source checks also run here because a
   * `task_complete` written through log_event or POST /api/v1/events bypasses
   * TasksService.updateTask. Keep the gate scope and image-derived status from
   * this service's guard context at the storage edge.
   *
   * Exposed rather than inlined at the edge because these guards need this
   * service's own gate scopes, Runtime current-source status, and task-history
   * reader.
   */
  async assertAppendCompletionGuards(input: {
    readonly project?: string;
    readonly taskId?: string;
    readonly status: LifecycleStatus;
    readonly context?: Record<string, unknown>;
  }): Promise<void> {
    const context = this.guardContext();
    if (input.taskId) {
      await assertCompletionEvidence(
        context,
        {
          context: input.context,
          project: input.project,
          source: "",
          taskId: input.taskId,
        } as UpdateTaskInput,
        input.status,
      );
    }
    assertRuntimeCurrentSourceCloseout(context, input, input.status);
  }

  /**
   * Runs the task write guards on a task lifecycle event arriving through a
   * generic append surface (log_event, POST /api/v1/events). Wired as the
   * MemoryService external event guard in app/runtime.ts.
   */
  async assertExternalTaskEventAllowed(event: StoredEvent): Promise<void> {
    await assertExternalTaskEventAllowedFor(this.guardContext(), event);
  }

  private guardContext() {
    return createTasksGuardContext(
      this.accessContext(),
      this.taskEvidenceGateProjects,
      this.runtimeCurrentSourceGateProjects,
      this.runtimeCurrentSource,
    );
  }

  async startTask(
    input: StartTaskInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<StoredEvent> {
    const event = await prepareTaskStartEvent(
      this.guardContext(),
      input,
    );

    return this.memoryService.appendEvent(event, identity);
  }

  async updateTask(
    input: UpdateTaskInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<StoredEvent> {
    if (input.context?.review_verdict !== undefined) {
      throw new ConfigurationError(
        "Review verdicts must be recorded with record_review_verdict, not update_task.",
        422,
        {
          parameter: "context.review_verdict",
          remediation: {
            action_required:
              "Call record_review_verdict with task_id, verdict, content, and evidence for review-phase verdicts.",
            remediation_kind: "record_review_verdict_required",
          },
          task_id: normalizeTaskIdentifier(input.taskId),
          value: input.context.review_verdict,
          ...(readReviewVerdict(input.context.review_verdict)
            ? { verdict: input.context.review_verdict }
            : {}),
        },
      );
    }
    const event = await prepareTaskUpdateEvent(this.guardContext(), input);
    return this.memoryService.appendEvent(event, identity);
  }

  async requestTaskAction(
    input: RequestTaskActionInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<TaskActionRequestResult> {
    return appendTaskActionRequest({
      defaultActionContent,
      identity,
      memoryService: this.memoryService,
      normalizeTaskAction: normalizeTaskActionInput,
      normalizeTaskId: normalizeTaskIdentifier,
      readExistingTask: async (project, taskId) =>
        await readExistingTask(this.accessContext(), project, taskId),
      request: input,
    });
  }

  async recordTaskReviewVerdict(
    input: RecordTaskReviewVerdictInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<TaskReviewVerdictResult> {
    return recordTaskReview(input, {
      identity,
      memoryService: this.memoryService,
      readExistingTask: async (project, taskId) => await readExistingTask(
        this.accessContext(),
        project,
        taskId,
      ),
    });
  }

  async reconcileReviewTask(
    input: ReconcileReviewTaskInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<TaskReviewReconciliationResult> {
    return reconcileTaskReview(input, {
      identity,
      memoryService: this.memoryService,
      readExistingTask: async (project, taskId) => await readExistingTask(
        this.accessContext(),
        project,
        taskId,
      ),
    });
  }

  async getTaskTeamState(
    input: GetTaskTeamStateInput,
    workersService: WorkersService,
    // Optional shared registry+presence read. Callers assembling one response
    // over several tasks should pass a single snapshot so the response cannot
    // contradict itself about a worker's liveness.
    workerSnapshot?: WorkerSnapshot,
  ): Promise<TaskTeamState> {
    const taskId = normalizeTaskIdentifier(input.taskId);
    const task = await readExistingTask(this.accessContext(), input.project, taskId);
    // ADR 0028: when no shared snapshot is threaded in, resolve one that
    // consults the Runtime worker-fleet-state TABLE (bridge-published on the
    // hosted profile) before the file. Without this the wake-readiness /
    // dispatch path fell back to listWorkers' file-only loadSnapshot, so a
    // worker registered via the bridge read as "not registered in Datacore".
    const resolvedSnapshot = workerSnapshot ?? (await workersService.resolveSnapshot());
    return buildTaskTeamStateView({
      buildLifecycleReadiness: async (candidateTask, history, wakeReadiness) =>
        await buildLifecycleReadiness(this.guardContext(), candidateTask, history, wakeReadiness),
      eventStore: this.eventStore,
      readExistingTask: async (project, candidateTaskId) =>
        await readExistingTask(this.accessContext(), project, candidateTaskId),
      readExistingTaskHistory: async (project, candidateTaskId) =>
        await readExistingTaskHistory(this.accessContext(), project, candidateTaskId),
      task,
      workerSnapshot: resolvedSnapshot,
      workersService,
    });
  }

  async getTask(taskId: string, project?: string): Promise<TaskView> {
    return await readExistingTask(
      this.accessContext(),
      project,
      normalizeTaskIdentifier(taskId),
    );
  }

  async claimTask(
    input: ClaimTaskInput,
    identity: AuthenticatedRequestIdentity,
  ): Promise<TaskClaim> {
    return claimTaskLease({
      eventStore: this.eventStore,
      identity,
      leaseSeconds: input.leaseSeconds,
      normalizeTaskId: normalizeTaskIdentifier,
      project: input.project,
      taskId: input.taskId,
    });
  }

  async releaseTaskClaim(
    input: ReleaseTaskClaimInput,
    identity: AuthenticatedRequestIdentity,
  ): Promise<TaskClaim> {
    return releaseTaskLease({
      eventStore: this.eventStore,
      identity,
      leaseId: input.leaseId,
      normalizeLeaseId: normalizeLeaseIdentifier,
      normalizeTaskId: normalizeTaskIdentifier,
      project: input.project,
      taskId: input.taskId,
    });
  }

  async listTasks(input: ListTasksInput): Promise<TasksResponse> {
    const projectScope = resolveProjectScope(input.project);
    const statusFilter = normalizeStatusFilter(input.status);
    const limit = normalizeBoundedInteger(input.limit, {
      defaultValue: LIMIT_DEFAULT,
      maxValue: LIMIT_MAX,
      parameter: "limit",
    });
    const taskHistory = await this.eventStore.listTaskHistory({
      assignedTo: readOptionalString(input.assignedTo),
      limit,
      projects: projectScope.projects,
      statusFilter,
      taskId: readOptionalString(input.taskId),
      taskType: readOptionalString(input.taskType),
    });

    const taskViews = replayTaskViews(taskHistory.events);

    return {
      count: taskViews.length,
      project: projectScope.label,
      statusFilter,
      tasks: taskViews,
      totalTasks: taskHistory.totalTasks,
    };
  }
}
