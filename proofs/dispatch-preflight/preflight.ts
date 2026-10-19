import {
  PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_UNKNOWN,
} from "@datacore/runtime-contracts/executor-capability-projection";
import { asObject, asString, callTool } from "../shared/mcp.ts";
import type { ProofOptions, ToolContent, WakePreflightOutcome } from "./types";

export async function createTaskAssignedTo(
  options: ProofOptions,
  id: number,
  taskId: string,
  assignedTo: string,
): Promise<void> {
  await callTool(options, id, "start_task", {
    assigned_to: assignedTo,
    context: { metadata: { proof: "dispatch-preflight" } },
    project: options.project,
    source: options.source,
    summary: `dispatch_preflight proof task assigned to ${assignedTo}`,
    task_id: taskId,
    task_type: "dispatch-preflight.proof",
  });
}

function readDispatchPreflight(content: ToolContent): ToolContent | undefined {
  const value = content.dispatch_preflight;
  if (value === undefined || value === null) return undefined;
  return asObject(value, "wake_worker.dispatch_preflight");
}

export async function wakeAndCapturePreflight(
  options: ProofOptions,
  id: number,
  taskId: string,
  assignedTo: string,
): Promise<WakePreflightOutcome> {
  const content = await callTool(options, id, "wake_worker", {
    project: options.project,
    source: options.source,
    task_id: taskId,
  });
  const pf = readDispatchPreflight(content);
  if (!pf) {
    throw new Error(
      `wake_worker for ${taskId} returned no dispatch_preflight field; did Runtime not pick up the projection?`,
    );
  }
  const status = asString(pf.status, "dispatch_preflight.status");
  const reason = typeof pf.reason === "string" ? pf.reason : undefined;
  const remediation = typeof pf.remediation === "string" ? pf.remediation : undefined;
  const projection_version = typeof pf.projection_version === "string" ? pf.projection_version : undefined;
  return { assigned_to: assignedTo, projection_version, reason, remediation, status, task_id: taskId };
}

export function assertBlockedShape(o: WakePreflightOutcome): void {
  if (o.status !== PREFLIGHT_STATUS_BLOCKED) {
    throw new Error(
      `expected dispatch_preflight=blocked for ${o.assigned_to}, got ${o.status}; reason=${o.reason ?? "<none>"}`,
    );
  }
  if (o.reason !== PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY) {
    throw new Error(
      `dispatch_preflight.reason mismatch for blocked path; expected canonical string, got "${o.reason ?? ""}"`,
    );
  }
  if (o.remediation !== PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY) {
    throw new Error(
      `dispatch_preflight.remediation mismatch for blocked path; expected canonical string, got "${o.remediation ?? ""}"`,
    );
  }
}

export function assertOkShape(o: WakePreflightOutcome): void {
  if (o.status === PREFLIGHT_STATUS_UNKNOWN) {
    throw new Error(
      `dispatch_preflight=unknown for ${o.assigned_to}; reason=${o.reason ?? "<none>"} — Runtime cannot read the projection`,
    );
  }
  if (o.status !== PREFLIGHT_STATUS_OK) {
    throw new Error(
      `expected dispatch_preflight=ok for ${o.assigned_to}, got ${o.status}; reason=${o.reason ?? "<none>"}`,
    );
  }
  if (o.reason !== undefined) {
    throw new Error(`dispatch_preflight.reason should be absent on ok path, got "${o.reason}"`);
  }
}

export async function failTask(
  options: ProofOptions,
  id: number,
  taskId: string,
): Promise<void> {
  await callTool(options, id, "update_task", {
    content: "dispatch_preflight proof teardown",
    project: options.project,
    source: options.source,
    status: "failed",
    task_id: taskId,
  });
}
