import { readOptionalString, TASK_STATUS, type TaskStatus } from "@datacore/lifecycle-vocabulary";
import type { JsonObject } from "@datacore/runtime-contracts/json";
import { RUNTIME_TASKS_PREFIX } from "@datacore/runtime-contracts/runtime-http-paths";
import { requestJson } from "../shared/runtime-client.ts";
import { normalizeRuntimeUrl } from "../shared/runtime-url.ts";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { workerSource } from "./context.ts";

export async function updateTask(options: {
  content: string;
  context: JsonObject;
  env: Record<string, string>;
  runtimeBaseUrl: string;
  status: TaskStatus;
  token?: string;
  timeout: number;
}): Promise<JsonObject> {
  const taskId = readOptionalString(options.env.DATACORE_TASK_ID);
  if (!taskId) {
    throw new Error("DATACORE_TASK_ID is required to update memory compression task state.");
  }
  const body: JsonObject = {
    content: options.content,
    context: options.context,
    source: workerSource(options.env),
    status: options.status,
  };
  const project = readOptionalString(options.env.DATACORE_TASK_PROJECT);
  if (project) {
    body.project = project;
  }
  return requestJson("PATCH", `${normalizeRuntimeUrl(options.runtimeBaseUrl)}${RUNTIME_TASKS_PREFIX}${encodeURIComponent(taskId)}`, options.token, body, options.timeout);
}

export async function completeTask(response: JsonObject, options: {
  env: Record<string, string>;
  runtimeBaseUrl: string;
  token?: string;
  timeout: number;
}): Promise<JsonObject> {
  const briefingEventId = readOptionalString(response.event_id) || readOptionalString(response.eventId);
  if (!briefingEventId) {
    throw new Error("Runtime briefing response did not include event_id.");
  }
  return updateTask({
    content: `Memory compression completed with session_briefing ${briefingEventId}.`,
    context: { evidence: ["memory_compression_event", `memory_compression_event:${briefingEventId}`] },
    env: options.env,
    runtimeBaseUrl: options.runtimeBaseUrl,
    status: TASK_STATUS.completed,
    token: options.token,
    timeout: options.timeout,
  });
}

export async function blockTask(reason: string, options: {
  env: Record<string, string>;
  runtimeBaseUrl: string;
  token?: string;
  timeout: number;
}): Promise<void> {
  try {
    await updateTask({
      content: `Memory compression blocked: ${reason}`,
      context: { evidence: ["memory_compression_blocked"] },
      env: options.env,
      runtimeBaseUrl: options.runtimeBaseUrl,
      status: TASK_STATUS.blocked,
      token: options.token,
      timeout: options.timeout,
    });
  } catch (error) {
    console.error(`memory compression worker: failed to block Runtime task: ${errorMessage(error)}`);
  }
}
