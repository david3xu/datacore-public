import type { RuntimeClient, RuntimeEventEnvelope, RuntimeTask } from "../../runtime/client.js";

const COORDINATION_EVENT_SCAN_LIMIT = 100;

type TaskEvent = RuntimeTask["events"][number];
type RetryEvent = RuntimeEventEnvelope | TaskEvent;

export interface TaskRetryState {
  readonly escalated: boolean;
  readonly failureCount: number;
  readonly latestEscalation?: RetryEvent;
}

function matchesTask(event: RetryEvent, taskId: string): boolean {
  return event.context?.work_id === taskId || event.context?.task_id === taskId;
}

function isSinceTaskUpdate(event: RetryEvent, task: RuntimeTask): boolean {
  return event.timestamp >= task.updated_at;
}

function fromEvents(task: RuntimeTask, events: readonly RetryEvent[]): TaskRetryState {
  const failedEvents = events
    .filter((event) => event.type === "coordination_failed")
    .filter((event) => isSinceTaskUpdate(event, task))
    .filter((event) => matchesTask(event, task.task_id));
  const escalatedEvents = events
    .filter((event) => event.type === "coordination_escalated")
    .filter((event) => isSinceTaskUpdate(event, task))
    .filter((event) => matchesTask(event, task.task_id))
    .sort((left, right) => right.timestamp.localeCompare(left.timestamp));

  return {
    escalated: escalatedEvents.length > 0,
    failureCount: failedEvents.length,
    latestEscalation: escalatedEvents[0],
  };
}

export class TaskRetryStateReader {
  constructor(private readonly runtimeClient?: RuntimeClient) {}

  async readTaskRetryState(task: RuntimeTask): Promise<TaskRetryState> {
    const taskHistoryCoordinationEvents = task.events.filter((event) =>
      event.type === "coordination_failed" || event.type === "coordination_escalated"
    );
    if (taskHistoryCoordinationEvents.length > 0 || !this.runtimeClient) {
      return fromEvents(task, task.events);
    }

    const [failedEvents, escalatedEvents] = await Promise.all([
      this.runtimeClient.listEvents({
        limit: COORDINATION_EVENT_SCAN_LIMIT,
        project: task.project,
        since: task.updated_at,
        type: "coordination_failed",
      }),
      this.runtimeClient.listEvents({
        limit: COORDINATION_EVENT_SCAN_LIMIT,
        project: task.project,
        since: task.updated_at,
        type: "coordination_escalated",
      }),
    ]);

    return fromEvents(task, [...failedEvents, ...escalatedEvents]);
  }
}
