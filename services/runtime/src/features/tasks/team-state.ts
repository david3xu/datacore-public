import type { StorageAdapter } from "../../adapters/storage/contract.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import type { WorkersService, WorkerSnapshot } from "../workers/service.js";
import {
  buildWakeReadiness,
  resolveBlockedReviewAgent,
} from "./team-state-readiness.js";
import {
  latestTaskActionRequest,
  latestTaskReviewVerdict,
  mapTaskClaim,
} from "./replay.js";
import type {
  TaskLifecycleReadiness,
  TaskTeamState,
  TaskView,
  TaskWakeReadiness,
} from "./types.js";

export async function buildTaskTeamStateView(input: {
  readonly buildLifecycleReadiness: (
    task: TaskView,
    history: readonly StoredEvent[],
    wakeReadiness: TaskWakeReadiness,
  ) => Promise<TaskLifecycleReadiness>;
  readonly eventStore: StorageAdapter;
  readonly readExistingTask: (
    project: string | undefined,
    taskId: string,
  ) => Promise<TaskView>;
  readonly readExistingTaskHistory: (
    project: string | undefined,
    taskId: string,
  ) => Promise<readonly StoredEvent[]>;
  readonly task: TaskView;
  // Optional shared registry+presence read for this request. Threading one
  // snapshot through every worker lookup is what stops a single response
  // reporting the same worker heartbeat_live at the top level and not_live inside
  // a task's eligible_workers.
  readonly workerSnapshot?: WorkerSnapshot;
  readonly workersService: WorkersService;
}): Promise<TaskTeamState> {
  const history = await input.readExistingTaskHistory(input.task.project, input.task.taskId);
  const activeLease = await input.eventStore.getActiveTaskLease(
    input.task.project,
    input.task.taskId,
  );

  const blockedAgentId = await resolveBlockedReviewAgent({
    readExistingTask: input.readExistingTask,
    task: input.task,
  });

  const eligible = input.workersService.listEligibleWorkers({
    assignedTo: input.task.assignedTo,
    blockedAgentIds: blockedAgentId ? [blockedAgentId] : [],
    phase: input.task.phase,
  }, input.workerSnapshot);
  const eligibleWorkers = eligible.workers;
  const latestActionRequest = latestTaskActionRequest(history);
  const latestReviewVerdict = latestTaskReviewVerdict(history);

  const wakeReadiness = buildWakeReadiness({
    activeLease,
    blockedAgentId,
    eligibleWorkers,
    task: input.task,
    workerSnapshot: input.workerSnapshot,
    workersService: input.workersService,
  });

  return {
    currentAssignedTo: input.task.assignedTo,
    eligibleWorkers,
    lifecycleReadiness: await input.buildLifecycleReadiness(
      input.task,
      history,
      wakeReadiness,
    ),
    latestActionRequest,
    latestReviewVerdict,
    lease: activeLease ? mapTaskClaim(activeLease) : undefined,
    phase: input.task.phase,
    project: input.task.project,
    reviewFor: input.task.reviewFor,
    reworkOf: input.task.reworkOf,
    status: input.task.status,
    summary: input.task.summary,
    taskId: input.task.taskId,
    taskType: input.task.taskType,
    workspaceIntent: input.task.workspaceIntent,
    workerPresenceSource: eligible.presence,
    wakeReadiness,
  };
}
