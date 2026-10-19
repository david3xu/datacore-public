import { readContextString } from "@datacore/lifecycle-vocabulary";
import type { CoordinatorTask } from "../../executor/contract.js";

export interface EscalatedBlockingInput {
  readonly failureClass: string;
  readonly failureDetail?: string;
  readonly forwardedAgentId?: string;
  readonly phase?: string;
  readonly project: string;
  readonly remediation?: Record<string, unknown>;
  readonly reviewFor?: string;
  readonly reworkOf?: string;
  readonly source: string;
  readonly taskId: string;
}

function readTaskLifecycleLinks(task: CoordinatorTask): {
  readonly reviewFor?: string;
  readonly reworkOf?: string;
} {
  return {
    reviewFor: readContextString(task.context, "review_for"),
    reworkOf: readContextString(task.context, "rework_of"),
  };
}

export function buildEscalatedBlockingInput(input: {
  readonly failureClass: string;
  readonly failureDetail?: string;
  readonly forwardedAgentId?: string;
  readonly project: string;
  readonly remediation?: Record<string, unknown>;
  readonly source: string;
  readonly task: CoordinatorTask;
}): EscalatedBlockingInput {
  const links = readTaskLifecycleLinks(input.task);
  return {
    failureClass: input.failureClass,
    ...(input.failureDetail ? { failureDetail: input.failureDetail } : {}),
    ...(input.forwardedAgentId ? { forwardedAgentId: input.forwardedAgentId } : {}),
    phase: input.task.phase,
    project: input.project,
    ...(input.remediation ? { remediation: input.remediation } : {}),
    ...links,
    source: input.source,
    taskId: input.task.taskId,
  };
}
