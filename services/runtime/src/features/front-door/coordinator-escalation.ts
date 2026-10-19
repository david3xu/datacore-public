import { isJsonObject } from "@datacore/runtime-contracts/json";

import type { MemoryService } from "../memory/service.js";

export interface CoordinatorEscalationRationale {
  readonly code: string;
  readonly detail: string;
  readonly remediation?: object;
  readonly sourceEventType: string;
  readonly targetAgent?: string;
  readonly taskPhase?: string;
  readonly taskType?: string;
  readonly timestamp: string;
}

export async function findCoordinatorEscalationRationale(
  memoryService: MemoryService,
  input: { readonly project?: string; readonly taskId: string },
): Promise<CoordinatorEscalationRationale | undefined> {
  const events = await memoryService.listEvents({
    limit: 20,
    project: input.project,
    type: "coordination_escalated",
  });
  const event = events.results.find((candidate) => candidate.context?.work_id === input.taskId);
  if (!event) return undefined;

  const context = event.context;
  const code = context?.dispatch_rationale_code;
  const detail = context?.dispatch_rationale_detail;
  if (typeof code !== "string" || !code || typeof detail !== "string" || !detail) {
    return undefined;
  }

  const remediation = context?.dispatch_rationale_remediation;
  return {
    code,
    detail,
    ...(isJsonObject(remediation) ? { remediation } : {}),
    sourceEventType: event.type,
    ...(typeof context?.dispatch_rationale_target_agent === "string"
      ? { targetAgent: context.dispatch_rationale_target_agent }
      : {}),
    ...(typeof context?.dispatch_rationale_task_phase === "string"
      ? { taskPhase: context.dispatch_rationale_task_phase }
      : {}),
    ...(typeof context?.dispatch_rationale_task_type === "string"
      ? { taskType: context.dispatch_rationale_task_type }
      : {}),
    timestamp: event.timestamp,
  };
}
