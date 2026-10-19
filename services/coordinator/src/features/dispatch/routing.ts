import {
  TASK_ACTION,
  TASK_PHASE,
} from "@datacore/lifecycle-vocabulary";
import { isTaskScopedWorkflowEventType } from "@datacore/runtime-client/coordinator-contracts";
import { hasProjectWorkspaceMapping } from "@datacore/workspace-tooling/project-workspaces";
import type { CliExecutorProfile, CoordinatorTask } from "../../executor/contract.js";
import { log } from "../../platform/logging/index.js";
import type { TaskRouter } from "../../router/service.js";
import type { RuntimeTask, RuntimeTaskTeamState } from "../../runtime/client.js";
import { taskWorkspaceFromContext } from "../../platform/task-workspace.js";

const TRANSIENT_TASK_CONTEXT_KEYS = new Set([
  "action",
  "attempt",
  "auth_mode",
  "authenticated_agent_id",
  "effective_agent",
  "escalation_reason",
  "executor_id",
  "failure_class",
  "forwarded_agent_id",
  "lease_id",
  "proxy_agent",
  "requested_assigned_to",
  "target_agent",
  "work_id",
  "work_kind",
]);

export function mapRuntimeTask(task: RuntimeTask): CoordinatorTask {
  const context: Record<string, unknown> = {
    ...(task.review_for ? { review_for: task.review_for } : {}),
    ...(task.rework_of ? { rework_of: task.rework_of } : {}),
  };
  for (const event of task.events) {
    if (!event.context || !isTaskScopedWorkflowEventType(event.type)) {
      continue;
    }
    for (const [key, value] of Object.entries(event.context)) {
      if (!TRANSIENT_TASK_CONTEXT_KEYS.has(key)) {
        context[key] = value;
      }
    }
  }

  return {
    assignedTo: task.assigned_to,
    context: Object.keys(context).length > 0 ? context : undefined,
    phase: task.phase,
    project: task.project,
    summary: task.summary,
    taskId: task.task_id,
    taskType: task.task_type,
  };
}

export function applyLifecycleAction(
  task: CoordinatorTask,
  teamState: RuntimeTaskTeamState,
): { readonly escalationReason?: string; readonly routedTask: CoordinatorTask } {
  const action = teamState.latestActionRequest?.action;
  if (!action) {
    return { routedTask: task };
  }

  if (action === TASK_ACTION.delegate && teamState.latestActionRequest?.requestedAssignedTo) {
    return {
      routedTask: {
        ...task,
        assignedTo: teamState.latestActionRequest.requestedAssignedTo,
      },
    };
  }

  if (action === TASK_ACTION.review && task.phase !== TASK_PHASE.review) {
    return {
      escalationReason:
        `Lifecycle action ${TASK_ACTION.review} requires the task phase to already be ${TASK_PHASE.review}.`,
      routedTask: task,
    };
  }

  if (action === TASK_ACTION.rework && task.phase !== TASK_PHASE.rework) {
    return {
      escalationReason:
        `Lifecycle action ${TASK_ACTION.rework} requires the task phase to already be ${TASK_PHASE.rework}.`,
      routedTask: task,
    };
  }

  return { routedTask: task };
}

export function hasRuntimeReviewVerdict(
  task: CoordinatorTask,
  teamState: RuntimeTaskTeamState,
): boolean {
  return task.phase === TASK_PHASE.review && teamState.latestReviewVerdict !== undefined;
}

const HOST_WORKER_BRIDGE_REQUIRED_ENV = new Set([
  "DATACORE_WORKER_BRIDGE_TOKEN",
  "DATACORE_WORKER_BRIDGE_URL",
]);

function usesHostWorkerBridge(profile: CliExecutorProfile): boolean {
  return profile.command.some((part) => part.endsWith("dispatch-via-host-bridge.sh"))
    || profile.envAllowlist.some((key) => HOST_WORKER_BRIDGE_REQUIRED_ENV.has(key));
}

export function launcherPresenceFailure(
  profile: CliExecutorProfile,
  teamState: RuntimeTaskTeamState,
): { readonly reason: string } | undefined {
  if (!usesHostWorkerBridge(profile)) {
    return undefined;
  }

  const selectedWorker = teamState.eligibleWorkers.find(
    (worker) => worker.agentId === profile.targetAgent,
  );
  if (!selectedWorker) {
    return {
      reason:
        `Selected worker "${profile.targetAgent}" is not present in Runtime eligible_workers; Coordinator cannot verify live launcher presence.`,
    };
  }
  if (selectedWorker.live) {
    return undefined;
  }

  const livenessReason = selectedWorker.livenessReason
    ? ` Runtime reports: ${selectedWorker.livenessReason}`
    : "";
  return {
    reason:
      `Selected worker "${profile.targetAgent}" is registered but no live launcher presence is currently recorded.${livenessReason}`,
  };
}

export function warnIfWorkspaceMappingDelegatedToBridge(
  profile: CliExecutorProfile,
  task: CoordinatorTask,
  projectWorkspaces: Readonly<Record<string, string>> | undefined,
): void {
  if (!usesHostWorkerBridge(profile)) {
    return;
  }
  if (taskWorkspaceFromContext(task)) {
    return;
  }
  const project = task.project.trim();
  if (!project || hasProjectWorkspaceMapping(project, projectWorkspaces ?? {})) {
    return;
  }
  // The bridge owns host-path resolution and remains the enforcing gate. A
  // control-plane mapping is only a hint in split hosted/local deployments.
  log.warn("project_workspace_mapping_absent_delegated_to_bridge", {
    project,
    target_agent: profile.targetAgent,
  });
}

/** Prefer a live eligible worker for unassigned tasks when the default is offline. */
export function routeToLiveWorker(
  router: TaskRouter,
  task: CoordinatorTask,
  teamState: RuntimeTaskTeamState,
): CliExecutorProfile {
  let routed: CliExecutorProfile | undefined;
  let routeError: unknown;
  try {
    routed = router.routeTask(task);
  } catch (error) {
    routeError = error;
  }

  if (task.assignedTo || (routed && !launcherPresenceFailure(routed, teamState))) {
    if (routed) return routed;
    throw routeError;
  }

  for (const worker of teamState.eligibleWorkers) {
    if (!worker.live || worker.agentId === routed?.targetAgent) continue;
    let candidate: CliExecutorProfile;
    try {
      candidate = router.routeTask({ ...task, assignedTo: worker.agentId });
    } catch {
      continue; // the catalog has no profile for this worker in this phase
    }
    if (launcherPresenceFailure(candidate, teamState)) continue;
    log.info("task_routed_to_live_worker", {
      executor_id: candidate.executorId,
      project: task.project,
      skipped_default_agent: routed?.targetAgent,
      target_agent: candidate.targetAgent,
      task_id: task.taskId,
    });
    return candidate;
  }

  if (routed) return routed;
  throw routeError;
}
