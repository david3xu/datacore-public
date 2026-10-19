// Shared in-memory Runtime adapters for task lifecycle platform tests.
import { expect } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isActiveTaskStatus } from "@datacore/lifecycle-vocabulary";
import { isTaskScopedWorkflowEventType } from "@datacore/runtime-contracts/event-schemas";

import type {
  ClaimTaskLeaseInput,
  CreateAgentRecordInput,
  EventListFilters,
  FactListFilters,
  ProjectedFact,
  ReleaseTaskLeaseInput,
  StoredAgentCredential,
  StoredAgentRecord,
  StorageAdapter,
  TaskHistoryFilters,
  TaskHistoryScanResult,
  TaskLeaseRecord,
} from "../../src/adapters/storage/contract.ts";
import { MemoryService } from "../../src/features/memory/service.ts";
import { TasksService } from "../../src/features/tasks/service.ts";
import { WorkersService } from "../../src/features/workers/service.ts";
import { isDatacoreError } from "../../src/platform/errors/index.ts";
import { buildEnvelope, type EventContext, type StoredEvent } from "../../src/platform/events/envelope.ts";
import {
  latestNonEmptyTaskContextString,
  statusForEvent,
} from "./task-event-projections.ts";
import {
  RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT,
  TASK_EVIDENCE_GATE_CANARY_PROJECT,
  type RuntimeCurrentSourceConfig,
} from "../../src/platform/config/index.ts";

export const DEFAULT_PROJECT = "runtime-lifecycle-test";

function taskIdForEvent(event: StoredEvent): string | undefined {
  const explicitTaskId =
    typeof event.context?.task_id === "string" ? event.context.task_id.trim() : undefined;
  if (explicitTaskId) {
    return explicitTaskId;
  }

  const workKind =
    typeof event.context?.work_kind === "string" ? event.context.work_kind.trim() : undefined;
  const workId =
    typeof event.context?.work_id === "string" ? event.context.work_id.trim() : undefined;
  return workKind === "task" && workId ? workId : undefined;
}

class InMemoryTaskStorage implements StorageAdapter {
  readonly events: StoredEvent[] = [];
  activeLease: TaskLeaseRecord | null = null;

  async init(): Promise<void> {}

  async append(event: StoredEvent): Promise<StoredEvent> {
    this.events.push(event);
    return event;
  }

  async listRecent(filters: EventListFilters): Promise<StoredEvent[]> {
    return [...this.events]
      .filter((event) => {
        if (filters.projects && !filters.projects.includes(event.project)) {
          return false;
        }
        if (filters.source && event.source !== filters.source) {
          return false;
        }
        if (filters.type && event.type !== filters.type) {
          return false;
        }
        if (filters.since && event.timestamp < filters.since) {
          return false;
        }
        if (filters.until && event.timestamp > filters.until) {
          return false;
        }
        return true;
      })
      .sort((left, right) => {
        const byTimestamp = right.timestamp.localeCompare(left.timestamp);
        return byTimestamp !== 0 ? byTimestamp : right.eventId.localeCompare(left.eventId);
      })
      .slice(0, filters.limit);
  }

  async healthcheck(): Promise<{ healthy: boolean; detail?: string }> {
    return { healthy: true };
  }

  async eventCount(): Promise<number | null> {
    return this.events.length;
  }

  async projectedFactCount(): Promise<number | null> {
    return 0;
  }

  async listTaskHistory(filters: TaskHistoryFilters): Promise<TaskHistoryScanResult> {
    const taskHeadEvents = this.events.filter((event) => {
      if (!event.type.startsWith("task_")) {
        return false;
      }
      if (filters.projects && !filters.projects.includes(event.project)) {
        return false;
      }
      const taskId = taskIdForEvent(event);
      if (!taskId) {
        return false;
      }
      if (filters.taskId && taskId !== filters.taskId) {
        return false;
      }
      return true;
    });

    const grouped = new Map<string, StoredEvent[]>();
    for (const event of taskHeadEvents) {
      const taskId = taskIdForEvent(event) as string;
      const key = `${event.project}\u0000${taskId}`;
      const bucket = grouped.get(key) ?? [];
      bucket.push(event);
      grouped.set(key, bucket);
    }

    const selected = [...grouped.values()]
      .filter((events) => {
        const latest = events[events.length - 1];
        if (!latest) {
          return false;
        }
        const latestAssignedTo = latestNonEmptyTaskContextString(events, "assigned_to");
        const latestTaskType = latestNonEmptyTaskContextString(events, "task_type");
        const latestStatus = statusForEvent(latest);

        if (filters.assignedTo && latestAssignedTo !== filters.assignedTo) {
          return false;
        }
        if (filters.taskType && latestTaskType !== filters.taskType) {
          return false;
        }
        if (filters.statusFilter !== "all") {
          if (filters.statusFilter === "active") {
            if (!isActiveTaskStatus(latestStatus)) {
              return false;
            }
          } else if (latestStatus !== filters.statusFilter) {
            return false;
          }
        }
        return true;
      })
      .sort((left, right) => {
        const leftTs = left[left.length - 1]?.timestamp ?? "";
        const rightTs = right[right.length - 1]?.timestamp ?? "";
        return rightTs.localeCompare(leftTs);
      })
      .slice(0, filters.limit);

    return {
      events: this.events.filter((event) => {
        const isTaskShape =
          isTaskScopedWorkflowEventType(event.type);
        if (!isTaskShape) {
          return false;
        }
        if (filters.projects && !filters.projects.includes(event.project)) {
          return false;
        }
        const taskId = taskIdForEvent(event);
        return selected.some((events) => {
          const first = events[0];
          return !!first && first.project === event.project && taskIdForEvent(first) === taskId;
        });
      }),
      totalTasks: selected.length,
    };
  }

  async listFacts(_filters: FactListFilters): Promise<ProjectedFact[]> {
    throw new Error("listFacts is not used in task lifecycle tests");
  }

  async rebuildFactsProjection(): Promise<{ rebuilt: number }> {
    throw new Error("rebuildFactsProjection is not used in task lifecycle tests");
  }

  async findActiveAgentById(_agentId: string): Promise<StoredAgentRecord | null> {
    throw new Error("findActiveAgentById is not used in task lifecycle tests");
  }

  async findActiveAgentByTokenDigest(
    _tokenDigest: string,
  ): Promise<StoredAgentCredential | null> {
    throw new Error("findActiveAgentByTokenDigest is not used in task lifecycle tests");
  }

  async createAgent(_input: CreateAgentRecordInput): Promise<StoredAgentRecord> {
    throw new Error("createAgent is not used in task lifecycle tests");
  }

  async revokeAgent(_agentId: string): Promise<StoredAgentRecord | null> {
    throw new Error("revokeAgent is not used in task lifecycle tests");
  }

  async listAgents(_includeRevoked: boolean): Promise<readonly StoredAgentRecord[]> {
    throw new Error("listAgents is not used in task lifecycle tests");
  }

  async claimTaskLease(
    _input: ClaimTaskLeaseInput,
    _auditEvent: StoredEvent,
  ): Promise<TaskLeaseRecord> {
    throw new Error("claimTaskLease is not used in task lifecycle tests");
  }

  async getActiveTaskLease(_project: string, _taskId: string): Promise<TaskLeaseRecord | null> {
    return this.activeLease;
  }

  async releaseTaskLease(_input: ReleaseTaskLeaseInput): Promise<TaskLeaseRecord | null> {
    throw new Error("releaseTaskLease is not used in task lifecycle tests");
  }
}

export function createServices(options: {
  readonly defaultProject?: string;
  readonly taskEvidenceGateProjects?: readonly string[];
  readonly runtimeCurrentSource?: RuntimeCurrentSourceConfig;
  readonly runtimeCurrentSourceGateProjects?: readonly string[];
} = {}): {
  readonly rawTasks: TasksService;
  readonly storage: InMemoryTaskStorage;
  readonly tasks: TasksService;
} {
  const storage = new InMemoryTaskStorage();
  const defaultProject = options.defaultProject ?? DEFAULT_PROJECT;
  const runtimeCurrentSource = options.runtimeCurrentSource ?? {
    image: "datacore-local-runtime:0.0.0-test-current",
    status: "current-source",
    version: "0.0.0-test",
  } satisfies RuntimeCurrentSourceConfig;
  const taskEvidenceGateProjects = options.taskEvidenceGateProjects ?? [
    TASK_EVIDENCE_GATE_CANARY_PROJECT,
  ];
  const runtimeCurrentSourceGateProjects = options.runtimeCurrentSourceGateProjects ?? [
    RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT,
  ];
  const memory = {
    appendEvent: async (payload: Record<string, unknown>): Promise<StoredEvent> => {
      const event = buildEnvelope(payload);
      storage.events.push(event);
      return event;
    },
  } as unknown as MemoryService;

  const rawTasks = new TasksService(
    storage,
    memory,
    taskEvidenceGateProjects,
    runtimeCurrentSourceGateProjects,
    runtimeCurrentSource,
  );

  return {
    rawTasks,
    storage,
    tasks: withOperatorSelectedProject(rawTasks, defaultProject),
  };
}

function withOperatorSelectedProject(tasks: TasksService, project: string): TasksService {
  return new Proxy(tasks, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") {
        return value;
      }
      return (input: unknown, ...rest: unknown[]) => {
        if (input && typeof input === "object" && !Array.isArray(input)) {
          return value.call(target, { project, ...input }, ...rest);
        }
        return value.call(target, input, ...rest);
      };
    },
  }) as TasksService;
}

export function createWorkersService(
  registryPayload: Record<string, unknown>,
  presencePayload: Record<string, unknown>,
): { cleanup(): void; readonly workers: WorkersService } {
  return createWorkersServiceFromFiles(
    registryPayload,
    `${JSON.stringify(presencePayload, null, 2)}\n`,
  );
}

export function createWorkersServiceWithRawPresence(
  registryPayload: Record<string, unknown>,
  rawPresence: string,
): { cleanup(): void; readonly workers: WorkersService } {
  return createWorkersServiceFromFiles(registryPayload, rawPresence);
}

function createWorkersServiceFromFiles(
  registryPayload: Record<string, unknown>,
  presenceFileContent: string,
): { cleanup(): void; readonly workers: WorkersService } {
  const root = mkdtempSync(join(tmpdir(), "datacore-workers-"));
  const registryPath = join(root, "worker-registry.json");
  const presencePath = join(root, "worker-presence.json");
  writeFileSync(registryPath, JSON.stringify(registryPayload, null, 2) + "\n");
  writeFileSync(presencePath, presenceFileContent);

  return {
    cleanup: (): void => {
      rmSync(root, { force: true, recursive: true });
    },
    workers: new WorkersService(registryPath, presencePath),
  };
}

export function appendLegacyReviewVerdict(
  storage: InMemoryTaskStorage,
  input: {
    readonly content: string;
    readonly evidence?: readonly string[];
    readonly project?: string;
    readonly reviewFor: string;
    readonly source: string;
    readonly taskId: string;
    readonly verdict: "approved" | "escalated" | "rework_requested";
  },
): StoredEvent {
  const event = buildEnvelope({
    content: input.content,
    context: {
      evidence: input.evidence ?? [],
      phase: "review",
      review_for: input.reviewFor,
      review_verdict: input.verdict,
      status: "in_progress",
      summary: input.content,
      task_id: input.taskId,
    } satisfies EventContext,
    project: input.project ?? DEFAULT_PROJECT,
    source: input.source,
    type: "task_review_verdict",
  });
  storage.events.push(event);
  return event;
}

export async function expectDatacoreError(
  action: Promise<unknown>,
  expected: { readonly status: number; readonly message: string },
): Promise<void> {
  try {
    await action;
    throw new Error("Expected Datacore error.");
  } catch (error) {
    expect(isDatacoreError(error)).toBe(true);
    if (!isDatacoreError(error)) {
      throw error;
    }

    expect(error.status).toBe(expected.status);
    expect(error.message).toBe(expected.message);
  }
}
