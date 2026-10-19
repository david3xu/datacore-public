import type {
  FrontDoorProjectQueueService,
  ProjectQueueInput,
  ProjectQueueTask,
} from "./project-queue.js";

interface RankedTask extends ProjectQueueTask {
  readonly priority_reason: string;
}

function asTask(record: ProjectQueueTask, priorityReason: string): RankedTask {
  return {
    assigned_to: record.assigned_to,
    phase: record.phase,
    priority_reason: priorityReason,
    status: record.status,
    summary: record.summary,
    task_id: record.task_id,
    task_type: record.task_type,
    updated_at: record.updated_at,
  };
}

export class FrontDoorProjectNextWorkService {
  constructor(
    private readonly projectQueueService: FrontDoorProjectQueueService,
  ) {}

  async summarizeNextWork(
    input: ProjectQueueInput,
  ): Promise<Record<string, unknown>> {
    const queue = await this.projectQueueService.summarizeQueue({
      project: input.project,
      taskLimit: input.taskLimit,
    });

    const runnable = queue.runnable_tasks;
    const reviewReady = queue.review_ready_tasks;
    const closeReady = queue.close_ready_tasks;
    const lifecycleBlocked = queue.lifecycle_blocked_tasks;
    const routingBlocked = queue.routing_blocked_tasks;

    const recommended: RankedTask[] = [];

    for (const task of reviewReady) {
      recommended.push(asTask(task, "review-ready"));
    }
    for (const task of runnable) {
      recommended.push(asTask(task, "runnable"));
    }
    for (const task of closeReady) {
      recommended.push(asTask(task, "close-ready"));
    }

    return {
      blocked_summary: {
        lifecycle_blocked_count: lifecycleBlocked.length,
        routing_blocked_count: routingBlocked.length,
        total_blocked_count: lifecycleBlocked.length + routingBlocked.length,
      },
      front_door_action: "project_next_work_set",
      project: queue.project,
      recommended_tasks: recommended,
      total_active_tasks: queue.total_active_tasks,
      visible_queue: queue,
    };
  }
}
