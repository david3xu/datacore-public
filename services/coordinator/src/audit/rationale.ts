import { isJsonObject } from "@datacore/runtime-client/coordinator-contracts";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import type { CliExecutorProfile, CoordinatorTask } from "../executor/contract.js";

type DispatchRationaleCode =
  | "dispatch_preflight_failed"
  | "executor_missing"
  | "lifecycle_action_unroutable"
  | "retry_escalated"
  | "route_ambiguous"
  | "route_not_found"
  | "worker_launcher_not_live"
  | "wake_readiness_blocked";

export interface DispatchRationale {
  readonly code: DispatchRationaleCode;
  readonly detail: string;
  readonly remediation?: Record<string, unknown>;
  readonly targetAgent?: string;
  readonly taskPhase?: string;
  readonly taskType?: string;
}

const RUNTIME_WRITE_AUTH_REMEDIATION = {
  action_required:
    "Refresh or replace the Runtime token used by the worker/coordinator with a write-capable identity, then retry wake_worker or lifecycle recovery.",
  allowed_shape: {
    identity: {
      required_scopes: ["events:write", "tasks:write"],
      source_must_match_effective_agent: true,
    },
    recovery: {
      fallback_tool: "reconcile_review_task",
      operator_bundle: "lifecycle_operator",
    },
  },
  remediation_kind: "runtime_write_permission_required",
} as const;

export function dispatchRationaleContext(
  rationale: DispatchRationale,
): Record<string, unknown> {
  return {
    dispatch_rationale_code: rationale.code,
    dispatch_rationale_detail: rationale.detail,
    ...(rationale.remediation ? { dispatch_rationale_remediation: rationale.remediation } : {}),
    ...(rationale.targetAgent ? { dispatch_rationale_target_agent: rationale.targetAgent } : {}),
    ...(rationale.taskPhase ? { dispatch_rationale_task_phase: rationale.taskPhase } : {}),
    ...(rationale.taskType ? { dispatch_rationale_task_type: rationale.taskType } : {}),
  };
}

function buildTaskRationale(
  code: DispatchRationaleCode,
  task: CoordinatorTask,
  detail: string,
  targetAgent = task.assignedTo,
): DispatchRationale {
  return {
    code,
    detail,
    targetAgent,
    taskPhase: task.phase,
    taskType: task.taskType,
  };
}

export function buildWakeReadinessBlockedRationale(task: CoordinatorTask, reason: string): DispatchRationale {
  return buildTaskRationale("wake_readiness_blocked", task, reason);
}

export function buildLifecycleActionUnroutableRationale(
  task: CoordinatorTask,
  reason: string,
): DispatchRationale {
  return buildTaskRationale("lifecycle_action_unroutable", task, reason);
}

export function buildRetryEscalatedRationale(task: CoordinatorTask, reason: string): DispatchRationale {
  return buildTaskRationale("retry_escalated", task, reason);
}

export function buildRouteFailureRationale(task: CoordinatorTask, error: unknown): DispatchRationale {
  const detail = errorMessageOrFallback(error, "route lookup failed");
  const name = error instanceof Error ? error.name : "Error";
  const candidate = error instanceof Error && "remediation" in error
    ? error.remediation
    : undefined;
  const remediation = isJsonObject(candidate) ? candidate : undefined;
  return {
    code: name === "AmbiguousRouteError" ? "route_ambiguous" : "route_not_found",
    detail,
    ...(remediation ? { remediation } : {}),
    targetAgent: task.assignedTo,
    taskPhase: task.phase,
    taskType: task.taskType,
  };
}

export function buildExecutorMissingRationale(
  task: CoordinatorTask,
  profile: Pick<CliExecutorProfile, "executorId" | "targetAgent">,
): DispatchRationale {
  return buildTaskRationale(
    "executor_missing",
    task,
    `Executor "${profile.executorId}" is not registered.`,
    profile.targetAgent ?? task.assignedTo,
  );
}

export function buildDispatchPreflightFailedRationale(
  task: CoordinatorTask,
  profile: Pick<CliExecutorProfile, "targetAgent">,
  failureClass: string,
): DispatchRationale {
  return buildTaskRationale(
    "dispatch_preflight_failed",
    task,
    failureClass,
    profile.targetAgent ?? task.assignedTo,
  );
}

export function runtimeWritebackRemediationForFailure(input: {
  readonly failureClass?: string;
  readonly failureDetail?: string;
  readonly targetAgent?: string;
}): Record<string, unknown> | undefined {
  const failureText = `${input.failureClass ?? ""}\n${input.failureDetail ?? ""}`.toLowerCase();
  const looksLikeRuntimeWrite =
    failureText.includes("runtime") ||
    failureText.includes("mcp") ||
    failureText.includes("update_task") ||
    failureText.includes("record_review_verdict") ||
    failureText.includes("task update");
  const looksLikeAuth =
    failureText.includes("403") ||
    failureText.includes("forbidden") ||
    failureText.includes("not granted") ||
    failureText.includes("lacks the required scope") ||
    failureText.includes("different source") ||
    failureText.includes("write permission");

  if (!looksLikeRuntimeWrite || !looksLikeAuth) {
    return undefined;
  }

  return {
    ...RUNTIME_WRITE_AUTH_REMEDIATION,
    ...(input.failureClass ? { failure_class: input.failureClass } : {}),
    ...(input.targetAgent ? { target_agent: input.targetAgent } : {}),
  };
}

const WORKER_LAUNCHER_NOT_LIVE_REMEDIATION = {
  action_required:
    "Start a host worker bridge or launcher session for the selected worker, wait until Runtime worker presence reports live, then retry wake_worker.",
  allowed_shape: {
    host_worker_bridge: {
      command: "bash scripts/start-host-worker-bridge.sh",
      env: {
        DATACORE_RUNTIME_BEARER_TOKEN: "Runtime bearer token for task updates",
        DATACORE_RUNTIME_URL: "Runtime HTTP base URL",
        DATACORE_WORKER_BRIDGE_TOKEN: "host bridge bearer token",
      },
    },
    retry: {
      condition: "selected worker reports live launcher presence",
      tool: "wake_worker",
    },
  },
  example: {
    command: "bash scripts/start-host-worker-bridge.sh",
    verify_with: "get_workers.presence_source.live_count",
  },
  remediation_kind: "worker_launcher_not_live",
} as const;

export function buildWorkerLauncherNotLiveRationale(
  task: CoordinatorTask,
  profile: Pick<CliExecutorProfile, "executorId" | "targetAgent">,
  reason: string,
): DispatchRationale {
  return {
    code: "worker_launcher_not_live",
    detail: reason,
    remediation: {
      ...WORKER_LAUNCHER_NOT_LIVE_REMEDIATION,
      executor_id: profile.executorId,
      target_agent: profile.targetAgent,
    },
    targetAgent: profile.targetAgent ?? task.assignedTo,
    taskPhase: task.phase,
    taskType: task.taskType,
  };
}
