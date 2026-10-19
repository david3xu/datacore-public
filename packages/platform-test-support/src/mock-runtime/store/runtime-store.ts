import { randomUUID } from "node:crypto";
import { readOptionalString, type TaskStatus } from "@datacore/lifecycle-vocabulary";

import type {
  AuthIdentity,
  LeaseRecord,
  MockRuntimeCurrentSource,
  StoredEventRecord,
  TaskHistoryEvent,
  TaskRecord,
} from "../types.ts";

export class MockRuntimeStore {
  readonly events: StoredEventRecord[] = [];
  readonly leases = new Map<string, LeaseRecord>();
  readonly tasks = new Map<string, TaskRecord>();
  readonly defaultProject: string;

  private clockMs = Date.now();

  readonly taskEvidenceGateProjects: ReadonlySet<string>;
  readonly runtimeCurrentSourceGateProjects: ReadonlySet<string>;
  readonly runtimeCurrentSource: MockRuntimeCurrentSource;

  constructor(input: {
    readonly defaultProject: string;
    readonly runtimeCurrentSource?: MockRuntimeCurrentSource;
    readonly runtimeCurrentSourceGateProjects?: readonly string[];
    readonly taskEvidenceGateProjects: readonly string[];
  }) {
    this.defaultProject = input.defaultProject;
    this.taskEvidenceGateProjects = new Set(input.taskEvidenceGateProjects);
    this.runtimeCurrentSourceGateProjects = new Set(input.runtimeCurrentSourceGateProjects ?? []);
    this.runtimeCurrentSource = input.runtimeCurrentSource ?? {
      diagnostic: "Runtime current-source status was not configured.",
      status: "unknown",
      version: "0.0.0-unknown",
    };
  }

  nextTimestamp(): string {
    this.clockMs += 1;
    return new Date(this.clockMs).toISOString();
  }

  taskKey(project: string, taskId: string): string {
    return `${project}\u0000${taskId}`;
  }

  workerSessionKey(project: string, ownerAgent: string, tool: string): string {
    return `${project}\u0000${ownerAgent}\u0000${tool}`;
  }

  getProject(payload: Record<string, unknown>, query: URLSearchParams): string {
    return (
      readOptionalString(payload.project) ??
      readOptionalString(query.get("project")) ??
      this.defaultProject
    );
  }

  appendEventRecord(
    event: {
      readonly content: string;
      readonly context?: Record<string, unknown>;
      readonly project: string;
      readonly source: string;
      readonly type: string;
    },
    identity?: AuthIdentity,
  ): StoredEventRecord {
    const timestamp = this.nextTimestamp();
    const record: StoredEventRecord = {
      content: event.content,
      ...(identity
        ? {
            context: {
              ...(event.context ?? {}),
              authenticated_agent_id: identity.authenticatedAgentId,
              ...(identity.forwardedAgentId
                ? { forwarded_agent_id: identity.forwardedAgentId }
                : {}),
            },
          }
        : event.context
          ? { context: event.context }
          : {}),
      event_id: randomUUID(),
      project: event.project,
      source: event.source,
      timestamp,
      type: event.type,
    };
    this.events.push(record);
    return record;
  }

  appendTaskEvent(
    task: TaskRecord,
    event: {
      readonly content: string;
      readonly context?: Record<string, unknown>;
      readonly source: string;
      readonly status: TaskStatus;
      readonly type: string;
    },
  ): StoredEventRecord {
    const timestamp = this.nextTimestamp();
    const context: Record<string, unknown> = {
      ...(event.context ?? {}),
      status: event.status,
      summary: event.content,
      task_id: task.task_id,
    };
    if (task.assigned_to) {
      context.assigned_to = task.assigned_to;
    }
    if (task.phase) {
      context.phase = task.phase;
    }
    if (task.review_for) {
      context.review_for = task.review_for;
    }
    if (task.rework_of) {
      context.rework_of = task.rework_of;
    }
    if (task.task_type) {
      context.task_type = task.task_type;
    }

    const taskEvent: TaskHistoryEvent = {
      content: event.content,
      context,
      event_id: randomUUID(),
      source: event.source,
      status: event.status,
      timestamp,
      type: event.type,
    };
    task.events.push(taskEvent);
    task.status = event.status;
    task.updated_at = timestamp;

    const storedEvent: StoredEventRecord = {
      content: event.content,
      context,
      event_id: taskEvent.event_id,
      project: task.project,
      source: event.source,
      timestamp,
      type: event.type,
    };
    this.events.push(storedEvent);
    return storedEvent;
  }
}
