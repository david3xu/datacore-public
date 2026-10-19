import { TASK_PHASE, TASK_STATUS } from "@datacore/lifecycle-vocabulary";

import type { TasksService } from "../tasks/service.js";
import type { TaskReviewVerdictView, TaskView } from "../tasks/types.js";

const TERMINAL_REVIEW_TASK_STATUSES = new Set<string>([
  TASK_STATUS.completed,
  TASK_STATUS.failed,
]);

export interface LinkedReviewState {
  readonly latestReviewVerdict?: TaskReviewVerdictView;
  readonly reviewTask?: TaskView;
}

async function latestLinkedReviewTask(input: {
  readonly task: TaskView;
  readonly tasksService: TasksService;
}): Promise<TaskView | undefined> {
  const reviewOriginPhase =
    input.task.phase === TASK_PHASE.implementation || input.task.phase === TASK_PHASE.rework;
  const closePhase = input.task.phase === TASK_PHASE.close;
  if (!reviewOriginPhase && !closePhase) {
    return undefined;
  }
  if (reviewOriginPhase && input.task.status !== TASK_STATUS.completed) {
    return undefined;
  }

  const tasks = await input.tasksService.listTasks({
    limit: 100,
    project: input.task.project,
    status: "all",
  });

  return tasks.tasks
    .filter((task) => task.phase === TASK_PHASE.review && task.reviewFor === input.task.taskId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
}

export async function linkedReviewStateForTask(input: {
  readonly task: TaskView;
  readonly tasksService: TasksService;
}): Promise<LinkedReviewState> {
  const ownVerdict = input.task.latestReviewVerdict ?? undefined;
  if (ownVerdict) {
    return { latestReviewVerdict: ownVerdict };
  }
  const reviewTask = await latestLinkedReviewTask(input);
  return {
    latestReviewVerdict: reviewTask?.latestReviewVerdict,
    reviewTask,
  };
}

export async function latestReviewVerdictForTask(input: {
  readonly task: TaskView;
  readonly tasksService: TasksService;
}): Promise<TaskReviewVerdictView | undefined> {
  return (await linkedReviewStateForTask(input)).latestReviewVerdict;
}

export function hasActiveLinkedReviewTask(state: LinkedReviewState): boolean {
  return state.reviewTask !== undefined && !TERMINAL_REVIEW_TASK_STATUSES.has(state.reviewTask.status);
}
