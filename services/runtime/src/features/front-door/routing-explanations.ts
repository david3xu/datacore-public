import type { MemoryService } from "../memory/service.js";
import { findCoordinatorEscalationRationale } from "./coordinator-escalation.js";

interface RoutingExplanationInput {
  readonly project?: string;
  readonly taskId: string;
}

export class FrontDoorRoutingExplanationService {
  constructor(private readonly memoryService: MemoryService) {}

  async explain(input: RoutingExplanationInput): Promise<Record<string, unknown> | null> {
    const rationale = await findCoordinatorEscalationRationale(this.memoryService, {
      project: input.project,
      taskId: input.taskId,
    });
    if (!rationale) return null;

    return {
      dispatch_rationale_code: rationale.code,
      dispatch_rationale_detail: rationale.detail,
      ...(rationale.remediation
        ? { dispatch_rationale_remediation: rationale.remediation }
        : {}),
      ...(rationale.targetAgent !== undefined
        ? { dispatch_rationale_target_agent: rationale.targetAgent }
        : {}),
      ...(rationale.taskPhase !== undefined
        ? { dispatch_rationale_task_phase: rationale.taskPhase }
        : {}),
      ...(rationale.taskType !== undefined
        ? { dispatch_rationale_task_type: rationale.taskType }
        : {}),
      source_event_type: rationale.sourceEventType,
      timestamp: rationale.timestamp,
    };
  }
}
