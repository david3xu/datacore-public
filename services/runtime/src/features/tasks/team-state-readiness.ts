import {
  isFrontDoorOwnedTaskPhase,
  TASK_PHASE,
  TASK_WAKE_READINESS_STATE,
} from "@datacore/lifecycle-vocabulary";

import type { WorkersService, WorkerSnapshot, WorkerView } from "../workers/service.js";
import { hasDeclaredPhaseSupport } from "./readiness.js";
import type { TaskView, TaskWakeReadiness } from "./types.js";

export async function resolveBlockedReviewAgent(input: {
  readonly task: TaskView;
  readonly readExistingTask: (
    project: string | undefined,
    taskId: string,
  ) => Promise<TaskView>;
}): Promise<string | undefined> {
  if (input.task.phase !== TASK_PHASE.review || !input.task.reviewFor) {
    return undefined;
  }

  const reviewedTask = await input.readExistingTask(
    input.task.project,
    input.task.reviewFor,
  );
  return reviewedTask.assignedTo;
}

export function buildWakeReadiness(input: {
  readonly blockedAgentId?: string;
  readonly eligibleWorkers: readonly WorkerView[];
  readonly task: TaskView;
  // Optional shared read for this request. When present every worker lookup in
  // this team state uses it, so one response cannot contradict itself about the
  // same worker's liveness.
  readonly workerSnapshot?: WorkerSnapshot;
  readonly workersService: WorkersService;
  readonly activeLease?: {
    readonly claimantAgentId: string;
    readonly expiresAt: string;
  } | null;
}): TaskWakeReadiness {
  if (input.activeLease) {
    return {
      reason: `Task is currently leased by ${input.activeLease.claimantAgentId} until ${input.activeLease.expiresAt}.`,
      state: TASK_WAKE_READINESS_STATE.leased,
    };
  }

  // Research, design, decision, and close phases belong to the Front Door. A
  // missing worker in those phases is expected and must not make lifecycle
  // readiness false or strand an otherwise close-ready task.
  if (
    isFrontDoorOwnedTaskPhase(input.task.phase)
    && input.eligibleWorkers.length === 0
  ) {
    return {
      reason: `Front Door owns the ${input.task.phase} phase; worker dispatch is not required.`,
      state: TASK_WAKE_READINESS_STATE.ready,
    };
  }

  if (input.eligibleWorkers.length > 0) {
    return {
      reason:
        input.eligibleWorkers.length === 1
          ? "1 eligible worker matches the current lifecycle state."
          : `${input.eligibleWorkers.length} eligible workers match the current lifecycle state.`,
      state: TASK_WAKE_READINESS_STATE.ready,
    };
  }

  if (input.task.assignedTo) {
    if (input.blockedAgentId && input.task.assignedTo === input.blockedAgentId) {
      return {
        blockedAgentId: input.blockedAgentId,
        reason: `Review phase cannot target the same assignee as the reviewed task (${input.blockedAgentId}).`,
        state: TASK_WAKE_READINESS_STATE.noEligibleWorker,
      };
    }

    const assignedWorker = input.workersService
      .listWorkers({ state: "all" }, input.workerSnapshot)
      .workers.find((worker) => worker.agentId === input.task.assignedTo);

    if (!assignedWorker || !assignedWorker.registered) {
      return {
        reason: `Assigned worker "${input.task.assignedTo}" is not registered in Datacore.`,
        state: TASK_WAKE_READINESS_STATE.noEligibleWorker,
      };
    }
    if (!hasDeclaredPhaseSupport(assignedWorker, input.task.phase)) {
      return {
        reason: `Assigned worker "${input.task.assignedTo}" does not advertise support for phase "${input.task.phase}".`,
        state: TASK_WAKE_READINESS_STATE.noEligibleWorker,
      };
    }
    return {
      reason: `Assigned worker "${input.task.assignedTo}" is not currently eligible for routing.`,
      state: TASK_WAKE_READINESS_STATE.noEligibleWorker,
    };
  }

  if (input.task.phase === TASK_PHASE.review && input.blockedAgentId) {
    return {
      blockedAgentId: input.blockedAgentId,
      reason: `No eligible reviewer remains after reviewer isolation excluded "${input.blockedAgentId}".`,
      state: TASK_WAKE_READINESS_STATE.noEligibleWorker,
    };
  }

  return {
    reason: input.task.phase
      ? `No registered workers advertise support for phase "${input.task.phase}".`
      : "No registered workers are available in Datacore.",
    state: TASK_WAKE_READINESS_STATE.noEligibleWorker,
  };
}
