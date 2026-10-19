import {
  RUNTIME_TASK_TEAM_STATE_PATH,
  RUNTIME_TASKS_PATH,
} from "@datacore/runtime-contracts";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import {
  parseRuntimeHttpJsonBody,
  readWorkerRuntimeHttpJson,
  runtimeBearerHeaders,
  runtimeTarget,
} from "./runtime-http.ts";

interface WorkerTaskStatusConnection {
  readonly runtimeToken?: string;
  readonly runtimeUrl?: string;
}

export interface WorkerTaskDispatchState {
  readonly leaseId?: string;
  readonly project: string;
  readonly status: string;
  readonly taskId: string;
}

/** Read the task status and active lease immediately before a bridge spawn. */
export async function readWorkerTaskDispatchState(
  project: string,
  taskId: string,
  connection: WorkerTaskStatusConnection,
): Promise<WorkerTaskDispatchState | undefined> {
  if (!connection.runtimeUrl || !connection.runtimeToken) return undefined;

  try {
    const target = runtimeTarget(connection.runtimeUrl, RUNTIME_TASK_TEAM_STATE_PATH);
    target.searchParams.set("project", project);
    target.searchParams.set("task_id", taskId);

    const response = await readWorkerRuntimeHttpJson(target.href, {
      headers: runtimeBearerHeaders(connection.runtimeToken),
    });
    if (response.status < 200 || response.status >= 300) return undefined;
    const body = parseRuntimeHttpJsonBody(response.bodyText);
    if (
      !isJsonObject(body)
      || body.project !== project
      || body.task_id !== taskId
      || typeof body.status !== "string"
      || !(body.lease === null || isJsonObject(body.lease))
    ) {
      return undefined;
    }

    let leaseId: string | undefined;
    if (isJsonObject(body.lease)) {
      if (
        body.lease.project !== project
        || body.lease.task_id !== taskId
        || typeof body.lease.lease_id !== "string"
        || body.lease.lease_id.trim().length === 0
        || (body.lease.released_at !== undefined && body.lease.released_at !== null)
      ) {
        return undefined;
      }
      leaseId = body.lease.lease_id;
    }

    return { leaseId, project, status: body.status, taskId };
  } catch {
    return undefined;
  }
}

/** Best-effort task status lookup; uncertainty must not trigger a failure event. */
export async function readWorkerTaskStatus(
  project: string,
  taskId: string,
  connection: WorkerTaskStatusConnection,
): Promise<string | undefined> {
  if (!connection.runtimeUrl || !connection.runtimeToken) return undefined;

  try {
    const target = runtimeTarget(connection.runtimeUrl, RUNTIME_TASKS_PATH);
    target.searchParams.set("project", project);
    target.searchParams.set("task_id", taskId);

    const response = await readWorkerRuntimeHttpJson(target.href, {
      headers: runtimeBearerHeaders(connection.runtimeToken),
    });
    if (response.status < 200 || response.status >= 300) return undefined;
    const body = parseRuntimeHttpJsonBody(response.bodyText);
    if (!isJsonObject(body) || !Array.isArray(body.tasks)) return undefined;
    const firstTask = body.tasks[0];
    const status = isJsonObject(firstTask) ? firstTask.status : undefined;
    return typeof status === "string" ? status : undefined;
  } catch {
    return undefined;
  }
}
