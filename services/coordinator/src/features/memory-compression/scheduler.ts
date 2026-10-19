import { createHash } from "node:crypto";

import { log } from "../../platform/logging/index.js";
import type {
  RuntimeClient,
  RuntimeMemoryCompressionCandidate,
  StartTaskInput,
} from "../../runtime/client.js";

export const MEMORY_COMPRESSION_TASK_TYPE = "memory.compression";
const MEMORY_COMPRESSION_REQUIRED_EVIDENCE = "memory_compression_event";

export interface MemoryCompressionSchedulerOptions {
  readonly assignedTo?: string;
  readonly coordinatorAgentId: string;
  readonly enabled: boolean;
  readonly intervalMs?: number;
  readonly limit: number;
  readonly memoryKind?: string;
  readonly originSessionId?: string;
  readonly phase?: string;
  readonly project?: string;
  readonly redactionState?: string;
  readonly source?: string;
  readonly taskId?: string;
  readonly type?: string;
  readonly nowMs?: () => number;
}

export interface MemoryCompressionSchedulerResult {
  readonly candidateCount: number;
  readonly createdCount: number;
  readonly enabled: boolean;
  readonly skippedCount: number;
}

function stableCompressionTaskId(
  project: string,
  candidate: RuntimeMemoryCompressionCandidate,
): string {
  const digest = createHash("sha256")
    .update(project)
    .update("\0")
    .update(candidate.candidateId)
    .update("\0")
    .update(candidate.uncompressedEventIds.join(","))
    .digest("hex")
    .slice(0, 16);
  return `memory-compress-${digest}`;
}

function definedStringEntries(
  input: Record<string, string | undefined>,
): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value.trim()) {
      output[key] = value.trim();
    }
  }
  return output;
}

function taskInputForCandidate(input: {
  readonly assignedTo?: string;
  readonly candidate: RuntimeMemoryCompressionCandidate;
  readonly coordinatorAgentId: string;
  readonly project: string;
}): StartTaskInput {
  const memoryCompression = {
    retrieval: "memory",
    candidate_id: input.candidate.candidateId,
    event_ids: [...input.candidate.uncompressedEventIds],
    source_event_ids: [...input.candidate.eventIds],
    ...(input.candidate.latestBriefing
      ? { latest_briefing_event_id: input.candidate.latestBriefing.eventId }
      : {}),
    ...definedStringEntries({
      memory_kind: input.candidate.filters.memoryKind,
      origin_session_id: input.candidate.filters.originSessionId,
      phase: input.candidate.filters.phase,
      redaction_state: input.candidate.filters.redactionState,
      source: input.candidate.filters.source,
      task_id: input.candidate.filters.taskId,
      type: input.candidate.filters.type,
    }),
  };

  return {
    assignedTo: input.assignedTo,
    context: {
      memory_compression: memoryCompression,
      required_evidence: [MEMORY_COMPRESSION_REQUIRED_EVIDENCE],
    },
    project: input.project,
    source: input.coordinatorAgentId,
    summary: `Compress ${input.candidate.uncompressedEventCount} Runtime memory event(s).`,
    taskId: stableCompressionTaskId(input.project, input.candidate),
    taskType: MEMORY_COMPRESSION_TASK_TYPE,
  };
}

export class MemoryCompressionScheduler {
  private lastRunAtMs: number | undefined;

  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly options: MemoryCompressionSchedulerOptions,
  ) {}

  async scheduleOnce(): Promise<MemoryCompressionSchedulerResult> {
    if (!this.options.enabled) {
      return {
        candidateCount: 0,
        createdCount: 0,
        enabled: false,
        skippedCount: 0,
      };
    }

    const nowMs = this.options.nowMs?.() ?? Date.now();
    const intervalMs = this.options.intervalMs ?? 0;
    if (
      this.lastRunAtMs !== undefined
      && intervalMs > 0
      && nowMs - this.lastRunAtMs < intervalMs
    ) {
      return {
        candidateCount: 0,
        createdCount: 0,
        enabled: true,
        skippedCount: 0,
      };
    }
    this.lastRunAtMs = nowMs;

    const candidates = await this.runtimeClient.listMemoryCompressionCandidates({
      limit: this.options.limit,
      memoryKind: this.options.memoryKind,
      originSessionId: this.options.originSessionId,
      phase: this.options.phase,
      project: this.options.project,
      redactionState: this.options.redactionState,
      source: this.options.source,
      taskId: this.options.taskId,
      type: this.options.type,
    });
    const project = this.options.project ?? candidates.project;
    if (project === "*") {
      log.warn("memory_compression_scheduler_skipped", {
        reason: "cross_project_candidate_scan",
      });
      return {
        candidateCount: candidates.count,
        createdCount: 0,
        enabled: true,
        skippedCount: candidates.count,
      };
    }

    const existingCompressionTasks = await this.runtimeClient.listTasks({
      limit: Math.max(this.options.limit, 100),
      project,
      status: "all",
      taskType: MEMORY_COMPRESSION_TASK_TYPE,
    });
    const existingTaskIds = new Set(
      existingCompressionTasks.map((task) => task.task_id),
    );

    let createdCount = 0;
    let skippedCount = 0;
    for (const candidate of candidates.candidates) {
      if (!candidate.compressionRecommended || candidate.uncompressedEventIds.length === 0) {
        skippedCount += 1;
        continue;
      }

      const task = taskInputForCandidate({
        assignedTo: this.options.assignedTo,
        candidate,
        coordinatorAgentId: this.options.coordinatorAgentId,
        project,
      });
      if (existingTaskIds.has(task.taskId)) {
        skippedCount += 1;
        continue;
      }

      await this.runtimeClient.startTask(task);
      existingTaskIds.add(task.taskId);
      createdCount += 1;
      log.info("memory_compression_task_scheduled", {
        event_count: candidate.uncompressedEventCount,
        project,
        task_id: task.taskId,
      });
    }

    return {
      candidateCount: candidates.count,
      createdCount,
      enabled: true,
      skippedCount,
    };
  }
}
