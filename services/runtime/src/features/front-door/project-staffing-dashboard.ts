import type {
  FrontDoorProjectQueueService,
  ProjectQueueInput,
  ProjectQueueTask,
} from "./project-queue.js";

const STAFFING_HOTSPOT_BY_FAILURE_CODE = new Map<string, string>([
  ["assigned_worker_phase_mismatch", "phase_support_mismatch"],
  ["assigned_worker_unregistered", "unregistered_assignee"],
  ["review_assignee_conflict", "review_assignment_conflict"],
  ["no_eligible_worker", "no_matching_worker_or_route"],
  ["route_not_found", "no_matching_worker_or_route"],
  ["wake_readiness_blocked", "no_matching_worker_or_route"],
]);

function staffingHotspotForTask(task: ProjectQueueTask): string | undefined {
  const failure = task.workflow_failure_summary;
  return failure && typeof failure.code === "string"
    ? STAFFING_HOTSPOT_BY_FAILURE_CODE.get(failure.code)
    : undefined;
}

function asBlockedTask(record: ProjectQueueTask): ProjectQueueTask {
  return {
    assigned_to: record.assigned_to,
    phase: record.phase,
    ...(record.route_explanation
      ? { route_explanation: record.route_explanation }
      : {}),
    status: record.status,
    summary: record.summary,
    task_id: record.task_id,
    task_type: record.task_type,
    updated_at: record.updated_at,
    ...(record.workflow_failure_summary
      ? { workflow_failure_summary: record.workflow_failure_summary }
      : {}),
  };
}

export class FrontDoorProjectStaffingDashboardService {
  constructor(
    private readonly projectQueueService: FrontDoorProjectQueueService,
  ) {}

  async summarizeStaffing(
    input: ProjectQueueInput,
  ): Promise<Record<string, unknown>> {
    const queue = await this.projectQueueService.summarizeQueue({
      project: input.project,
      taskLimit: input.taskLimit,
    });

    const lifecycleBlocked = queue.lifecycle_blocked_tasks;
    const routingBlocked = queue.routing_blocked_tasks;

    const staffingBlocked: ProjectQueueTask[] = [];
    const staffingHotspots = new Set<string>();
    for (const tasks of [routingBlocked, lifecycleBlocked]) {
      for (const task of tasks) {
        const hotspot = staffingHotspotForTask(task);
        if (hotspot === undefined) continue;
        staffingHotspots.add(hotspot);
        staffingBlocked.push(asBlockedTask(task));
      }
    }

    return {
      front_door_action: "project_staffing_dashboard",
      project: queue.project,
      staffing_hotspots: [...staffingHotspots],
      staffing_mismatch_tasks: staffingBlocked,
      total_active_tasks: queue.total_active_tasks,
      visible_queue: queue,
    };
  }
}
