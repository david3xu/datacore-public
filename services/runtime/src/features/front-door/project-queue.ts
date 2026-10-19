import { summarizeTaskEvidenceCoverage, TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import { readFrontDoorAction } from "./action-parsing.js";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import type { FrontDoorNextActionService } from "./next-action.js";
import type { FrontDoorRoutingExplanationService } from "./routing-explanations.js";
import type { TasksService } from "../tasks/service.js";
import type { TaskView } from "../tasks/types.js";

export interface ProjectQueueInput {
  readonly project?: string;
  readonly taskLimit?: number;
}

/**
 * Why a review task that the next-action service would otherwise call
 * "ready to record a verdict" is being held back. Workflow-reliability
 * Step 3 — front-door consumers (operators, dashboards, Claude Desktop)
 * were classifying pre-created review tasks as review-ready even when
 * the linked implementation task had not produced any evidence yet.
 */
type ReviewPendingReason =
  | "impl_task_incomplete"
  | "impl_evidence_missing"
  | "impl_task_missing";

interface ImplTaskGateInput {
  readonly project: string;
  readonly reviewFor: string;
}

interface ImplTaskGateOutcome {
  readonly pendingReason?: ReviewPendingReason;
  readonly implTaskState?: {
    readonly task_id: string;
    readonly status?: string;
    readonly required_evidence: readonly string[];
    readonly evidence_present: readonly string[];
    readonly evidence_missing: readonly string[];
  };
}

export interface ProjectQueueTask extends Record<string, unknown> {
  readonly assigned_to: string | null;
  readonly phase: string | null;
  readonly route_explanation?: Record<string, unknown>;
  readonly status: string;
  readonly summary: string;
  readonly task_id: string;
  readonly task_type: string | null;
  readonly updated_at: string | null;
  readonly workflow_failure_summary?: Record<string, unknown>;
}

interface ProjectQueueSummary extends Record<string, unknown> {
  readonly blocked_tasks: readonly ProjectQueueTask[];
  readonly close_ready_tasks: readonly ProjectQueueTask[];
  readonly front_door_action: "project_workflow_queue";
  readonly lifecycle_blocked_tasks: readonly ProjectQueueTask[];
  readonly project: string;
  readonly review_pending_impl_tasks: readonly Record<string, unknown>[];
  readonly review_ready_tasks: readonly ProjectQueueTask[];
  readonly routing_blocked_tasks: readonly ProjectQueueTask[];
  readonly runnable_tasks: readonly ProjectQueueTask[];
  readonly total_active_tasks: number;
}

function summarizeTask(task: TaskView): ProjectQueueTask {
  return {
    assigned_to: task.assignedTo ?? null,
    phase: task.phase ?? null,
    status: task.status,
    summary: task.summary,
    task_id: task.taskId,
    task_type: task.taskType ?? null,
    updated_at: task.updatedAt ?? null,
  };
}

export class FrontDoorProjectQueueService {
  constructor(
    private readonly tasksService: Pick<TasksService, "getTask" | "listTasks">,
    private readonly nextActionService: FrontDoorNextActionService,
    private readonly routingExplanationService: FrontDoorRoutingExplanationService,
  ) {}

  async summarizeQueue(
    input: ProjectQueueInput,
  ): Promise<ProjectQueueSummary> {
    const tasks = await this.tasksService.listTasks({
      limit: input.taskLimit ?? 100,
      project: input.project,
      status: "active",
    });

    const nextActions = await Promise.all(
      tasks.tasks.map((task) =>
        this.nextActionService.nextActionOf({
          project: task.project,
          taskId: task.taskId,
        }),
      ),
    );
    const routeExplanations = await Promise.all(
      tasks.tasks.map((task) =>
        this.routingExplanationService.explain({
          project: task.project,
          taskId: task.taskId,
        }),
      ),
    );

    const blockedTasks: ProjectQueueTask[] = [];
    const runnableTasks: ProjectQueueTask[] = [];
    const reviewReadyTasks: ProjectQueueTask[] = [];
    const reviewPendingImplTasks: Array<Record<string, unknown>> = [];
    const closeReadyTasks: ProjectQueueTask[] = [];
    const routingBlockedTasks: ProjectQueueTask[] = [];
    const lifecycleBlockedTasks: ProjectQueueTask[] = [];

    // Per-call cache: multiple review tasks may reference the same impl
    // task. The active-tasks list does not include `completed` impl
    // tasks, so the gating has to refetch; cache keeps it to one fetch
    // per impl task even with many reviews.
    const implTaskCache = new Map<string, TaskView | null>();

    for (let index = 0; index < tasks.tasks.length; index += 1) {
      const task = tasks.tasks[index];
      if (!task) continue;
      const nextAction = nextActions[index] ?? {};
      const actionName = readFrontDoorAction(nextAction.recommended_next_action);
      const failureSummary = isJsonObject(nextAction.workflow_failure_summary)
        ? nextAction.workflow_failure_summary
        : undefined;
      const routeExplanation = routeExplanations[index] ?? null;
      const summarized = summarizeTask(task);

      if (failureSummary) {
        const entry = {
          ...summarized,
          ...(routeExplanation ? { route_explanation: routeExplanation } : {}),
          workflow_failure_summary: failureSummary,
        };
        blockedTasks.push(entry);

        if (failureSummary.owner === "runtime") {
          lifecycleBlockedTasks.push(entry);
        } else {
          routingBlockedTasks.push(entry);
        }
      } else if (actionName === "wake_worker") {
        runnableTasks.push(summarized);
      }

      if (actionName === "send_to_review" || actionName === "record_review_verdict") {
        // Gating only applies when the review task explicitly references
        // an implementation task via `reviewFor`. `send_to_review` is
        // recommended for the impl task itself (no reviewFor), and the
        // next-action service has already verified impl evidence by the
        // time it issues that recommendation.
        if (task.reviewFor && actionName === "record_review_verdict") {
          const gate = await this.gateImplTask(
            { project: task.project, reviewFor: task.reviewFor },
            implTaskCache,
          );
          if (gate.pendingReason) {
            reviewPendingImplTasks.push({
              ...summarized,
              pending_reason: gate.pendingReason,
              review_for: task.reviewFor,
              ...(gate.implTaskState ? { impl_task: gate.implTaskState } : {}),
            });
          } else {
            reviewReadyTasks.push(summarized);
          }
        } else {
          reviewReadyTasks.push(summarized);
        }
      }

      if (actionName === "close_task") {
        closeReadyTasks.push(summarized);
      }
    }

    return {
      blocked_tasks: blockedTasks,
      close_ready_tasks: closeReadyTasks,
      front_door_action: "project_workflow_queue",
      lifecycle_blocked_tasks: lifecycleBlockedTasks,
      project: tasks.project,
      review_pending_impl_tasks: reviewPendingImplTasks,
      review_ready_tasks: reviewReadyTasks,
      routing_blocked_tasks: routingBlockedTasks,
      runnable_tasks: runnableTasks,
      total_active_tasks: tasks.count,
    };
  }

  /**
   * Workflow-reliability Step 3: a pre-created review task is only
   * truly review-ready once the implementation task it references has
   * reached `completed` AND has produced every entry in its declared
   * `requiredEvidence`. Otherwise the review is structurally premature
   * — reviewers would be evaluating an empty implementation.
   */
  private async gateImplTask(
    input: ImplTaskGateInput,
    cache: Map<string, TaskView | null>,
  ): Promise<ImplTaskGateOutcome> {
    const cacheKey = `${input.project}::${input.reviewFor}`;
    let implTask: TaskView | null | undefined = cache.get(cacheKey);
    if (implTask === undefined) {
      try {
        implTask = await this.tasksService.getTask(input.reviewFor, input.project);
      } catch {
        implTask = null;
      }
      cache.set(cacheKey, implTask);
    }

    if (!implTask) {
      return { pendingReason: "impl_task_missing" };
    }

    const required = implTask.requiredEvidence ?? [];
    const present = implTask.evidence ?? [];
    const missing = summarizeTaskEvidenceCoverage(required, present).missing;
    const implState = {
      evidence_missing: missing,
      evidence_present: present,
      required_evidence: required,
      status: implTask.status,
      task_id: implTask.taskId,
    } as const;

    if (implTask.status !== TASK_STATUS.completed) {
      return { implTaskState: implState, pendingReason: "impl_task_incomplete" };
    }
    if (missing.length > 0) {
      return { implTaskState: implState, pendingReason: "impl_evidence_missing" };
    }

    return {};
  }
}
