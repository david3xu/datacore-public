import { randomUUID } from "node:crypto";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";

import {
  errorResponse,
  jsonResponse,
  readOptionalInteger,
  readJsonObjectBody,
  readRequiredString,
} from "../helpers.ts";
import { MockRuntimeStore } from "../store/runtime-store.ts";
import type { AuthIdentity, LeaseRecord } from "../types.ts";

function resolveConcreteProject(value: unknown, operation: string): string | Response {
  const project = readOptionalString(value);
  if (!project) return errorResponse(422, '"project" is required.');
  if (project === "*") {
    return errorResponse(
      422,
      `${operation} requires one concrete project. "*" and multi-project scopes are not allowed.`,
    );
  }
  const projects = project.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (projects.length === 0) return errorResponse(422, '"project" must be a non-empty string.');
  if (projects.length !== 1) {
    return errorResponse(
      422,
      `${operation} requires one concrete project. "*" and multi-project scopes are not allowed.`,
    );
  }
  return projects[0]!;
}

export async function claimTask(
  store: MockRuntimeStore,
  request: Request,
  identity: AuthIdentity,
): Promise<Response> {
  if (identity.forwardedAgentId) {
    return errorResponse(403, "Forwarded identity is not supported for task claim operations.");
  }

  const payload = await readJsonObjectBody(request);
  if (payload instanceof Response) return payload;
  const projectResult = resolveConcreteProject(payload.project, "Task claim");
  if (projectResult instanceof Response) return projectResult;
  const project = projectResult;
  const taskId = readRequiredString(payload.task_id, "task_id");
  const leaseSeconds = readOptionalInteger(payload.lease_seconds) ?? 300;
  const task = store.tasks.get(store.taskKey(project, taskId));
  if (!task) {
    return errorResponse(404, "Task not found.");
  }

  const existingLease = store.leases.get(store.taskKey(project, taskId));
  const now = Date.now();
  if (
    existingLease &&
    !existingLease.released_at &&
    new Date(existingLease.expires_at).getTime() > now
  ) {
    return errorResponse(409, "Task already has an active lease.");
  }

  const claimedAt = store.nextTimestamp();
  const lease: LeaseRecord = {
    claimed_at: claimedAt,
    claimant_agent_id: identity.authenticatedAgentId,
    expires_at: new Date(Date.parse(claimedAt) + leaseSeconds * 1000).toISOString(),
    lease_id: randomUUID(),
    project,
    task_id: taskId,
    task_type: task.task_type,
  };
  store.leases.set(store.taskKey(project, taskId), lease);

  store.appendEventRecord(
    {
      content: `Claimed task ${taskId} for ${leaseSeconds}s lease.`,
      context: {
        attempt: 1,
        lease_id: lease.lease_id,
        work_id: taskId,
        work_kind: "task",
      },
      project,
      source: identity.authenticatedAgentId,
      type: "coordination_claimed",
    },
    identity,
  );

  return jsonResponse(
    {
      claimed_at: lease.claimed_at,
      claimant_agent_id: lease.claimant_agent_id,
      expires_at: lease.expires_at,
      lease_id: lease.lease_id,
      project: lease.project,
      released_at: lease.released_at,
      task_id: lease.task_id,
      task_type: lease.task_type,
      work_kind: "task",
    },
    201,
  );
}

export async function releaseClaim(
  store: MockRuntimeStore,
  request: Request,
): Promise<Response> {
  const payload = await readJsonObjectBody(request);
  if (payload instanceof Response) return payload;
  const projectResult = resolveConcreteProject(payload.project, "Task-claim release");
  if (projectResult instanceof Response) return projectResult;
  const project = projectResult;
  const taskId = readRequiredString(payload.task_id, "task_id");
  const leaseId = readRequiredString(payload.lease_id, "lease_id");
  const lease = store.leases.get(store.taskKey(project, taskId));
  const now = Date.now();

  if (
    !lease ||
    lease.lease_id !== leaseId ||
    lease.released_at ||
    new Date(lease.expires_at).getTime() <= now
  ) {
    return errorResponse(404, "Task lease was not found or is no longer active.");
  }

  lease.released_at = store.nextTimestamp();
  return jsonResponse({
    claimed_at: lease.claimed_at,
    claimant_agent_id: lease.claimant_agent_id,
    expires_at: lease.expires_at,
    lease_id: lease.lease_id,
    project: lease.project,
    released_at: lease.released_at,
    task_id: lease.task_id,
    task_type: lease.task_type,
    work_kind: "task",
  });
}
