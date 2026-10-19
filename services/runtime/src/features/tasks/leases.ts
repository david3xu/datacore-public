import { v7 as uuidv7 } from "uuid";
import { RUNNABLE_TASK_STATUSES } from "@datacore/lifecycle-vocabulary";

import type { StorageAdapter } from "../../adapters/storage/contract.js";
import {
  TASK_LEASE_SECONDS_DEFAULT,
  TASK_LEASE_SECONDS_MAX,
} from "../../platform/contracts/bounds.js";
import { ConfigurationError, PermanentError } from "../../platform/errors/index.js";
import { buildEnvelope } from "../../platform/events/envelope.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import { normalizeBoundedInteger, resolveProjectScope } from "../shared/query.js";
import { mapTaskClaim } from "./replay.js";
import type { TaskClaim } from "./types.js";

function assertDirectIdentity(identity: AuthenticatedRequestIdentity): void {
  if (identity.forwardedAgentId) {
    throw new PermanentError(
      "Forwarded identity is not supported for task claim operations.",
      403,
      {
        authenticated_agent_id: identity.authenticatedAgentId,
        forwarded_agent_id: identity.forwardedAgentId,
      },
    );
  }
}

function resolveConcreteProject(
  project: string | undefined,
  errorPrefix: string,
): string {
  const projectScope = resolveProjectScope(project);
  if (projectScope.projects === null || projectScope.projects.length !== 1) {
    throw new ConfigurationError(
      `${errorPrefix} requires one concrete project. "*" and multi-project scopes are not allowed.`,
      422,
      {
        parameter: "project",
        value: project,
      },
    );
  }
  return projectScope.projects[0]!;
}

export async function claimTaskLease(input: {
  readonly eventStore: StorageAdapter;
  readonly identity: AuthenticatedRequestIdentity;
  readonly leaseSeconds?: number;
  readonly normalizeTaskId: (taskId: string) => string;
  readonly project?: string;
  readonly taskId: string;
}): Promise<TaskClaim> {
  assertDirectIdentity(input.identity);

  const taskId = input.normalizeTaskId(input.taskId);
  const leaseId = uuidv7();
  const leaseSeconds = normalizeBoundedInteger(input.leaseSeconds, {
    defaultValue: TASK_LEASE_SECONDS_DEFAULT,
    maxValue: TASK_LEASE_SECONDS_MAX,
    parameter: "lease_seconds",
  });
  const project = resolveConcreteProject(input.project, "Task claim");
  const auditEvent = buildEnvelope(
    {
      content: `Claimed task ${taskId} for ${leaseSeconds}s lease.`,
      context: {
        attempt: 1,
        lease_id: leaseId,
        work_id: taskId,
        work_kind: "task",
      },
      project,
      source: input.identity.authenticatedAgentId,
      type: "coordination_claimed",
    },
  );

  const lease = await input.eventStore.claimTaskLease(
    {
      claimantAgentId: input.identity.authenticatedAgentId,
      leaseId,
      leaseSeconds,
      project,
      runnableStatuses: [...RUNNABLE_TASK_STATUSES],
      taskId,
    },
    auditEvent,
  );

  return mapTaskClaim(lease);
}

export async function releaseTaskLease(input: {
  readonly eventStore: StorageAdapter;
  readonly identity: AuthenticatedRequestIdentity;
  readonly leaseId: string;
  readonly normalizeLeaseId: (leaseId: string) => string;
  readonly normalizeTaskId: (taskId: string) => string;
  readonly project?: string;
  readonly taskId: string;
}): Promise<TaskClaim> {
  assertDirectIdentity(input.identity);

  const project = resolveConcreteProject(input.project, "Task-claim release");
  const lease = await input.eventStore.releaseTaskLease({
    claimantAgentId: input.identity.authenticatedAgentId,
    leaseId: input.normalizeLeaseId(input.leaseId),
    project,
    taskId: input.normalizeTaskId(input.taskId),
  });
  if (!lease) {
    throw new PermanentError("Task lease was not found or is no longer active.", 404, {
      lease_id: input.leaseId,
      project,
      task_id: input.taskId,
    });
  }

  return mapTaskClaim(lease);
}
