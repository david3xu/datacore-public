import { readFileSync } from "node:fs";

import {
  RUNTIME_EVENTS_PATH,
  RUNTIME_TASK_REVIEW_VERDICTS_PATH,
  RUNTIME_TASKS_PREFIX,
} from "@datacore/runtime-contracts";
import { asJsonObject } from "@datacore/runtime-contracts/json";

import type {
  AppendWorkerSessionEventInput,
  RecordReviewVerdictInput,
  UpdateTaskFromPayloadFileInput,
} from "./types.ts";
import { writeRuntimeJson } from "./write.ts";

export async function updateTaskFromPayloadFile(
  input: UpdateTaskFromPayloadFileInput,
): Promise<void> {
  const payload = asJsonObject(
    JSON.parse(readFileSync(input.payloadFile, "utf8")),
    "task update payload must be a JSON object",
  );
  await writeRuntimeJson({
    expectedStatuses: [200],
    forwardedAgentId: input.forwardedAgentId,
    method: "PATCH",
    path: `${RUNTIME_TASKS_PREFIX}${encodeURIComponent(input.taskId)}`,
    payload,
    runtimeToken: input.runtimeToken,
    runtimeUrl: input.runtimeUrl,
  });
}

export async function recordReviewVerdict(
  input: RecordReviewVerdictInput,
): Promise<void> {
  await writeRuntimeJson({
    expectedStatuses: [201],
    forwardedAgentId: input.forwardedAgentId,
    method: "POST",
    path: RUNTIME_TASK_REVIEW_VERDICTS_PATH,
    payload: {
      content: input.content,
      ...(input.evidence && input.evidence.length > 0
        ? { evidence: [...input.evidence] }
        : {}),
      project: input.project,
      source: input.source,
      task_id: input.taskId,
      verdict: input.verdict,
    },
    runtimeToken: input.runtimeToken,
    runtimeUrl: input.runtimeUrl,
  });
}

export async function appendWorkerSessionEvent(
  input: AppendWorkerSessionEventInput,
): Promise<void> {
  const state = input.state ?? "active";
  const context: Record<string, unknown> = {
    external_session_id: input.externalSessionId,
    last_used_at: input.lastUsedAt,
    opened_at: input.openedAt,
    resume_supported: input.resumeSupported ?? true,
    state,
    task_id: input.taskId,
    tool: input.tool,
  };
  if (state === "closed") {
    context.closed_at = input.closedAt ?? new Date().toISOString();
  }
  if (state === "stale" && input.staleReason) {
    context.stale_reason = input.staleReason;
  }
  if (input.resumed) context.last_resumed_at = input.lastUsedAt;

  await writeRuntimeJson({
    expectedStatuses: [201],
    forwardedAgentId: input.forwardedAgentId,
    method: "POST",
    path: RUNTIME_EVENTS_PATH,
    payload: {
      content: input.content,
      context,
      project: input.project,
      source: input.source,
      type: "worker_session",
    },
    runtimeToken: input.runtimeToken,
    runtimeUrl: input.runtimeUrl,
  });
}
