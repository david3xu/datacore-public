import { TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import { isEscalatedObservationOutcome } from "../../audit/observer.js";
import { runtimeWritebackRemediationForFailure } from "../../audit/rationale.js";
import type { TaskClaimer } from "../../claimer/service.js";
import type { EscalatedBlockingInput } from "./blocking.js";
import { buildEscalatedBlockingInput } from "./blocking.js";
import type { NonSuccessOutcomeInput } from "./types.js";

export async function handleNonSuccessOutcome(
  input: NonSuccessOutcomeInput & {
    readonly claimer: TaskClaimer;
    readonly blockTask: (input: EscalatedBlockingInput) => Promise<void>;
  },
): Promise<void> {
  if (isEscalatedObservationOutcome(input.outcome)) {
    await input.blockTask(
      buildEscalatedBlockingInput({
        failureClass: input.outcome.failureClass,
        failureDetail: input.outcome.failureDetail,
        forwardedAgentId: input.targetAgent,
        project: input.claimLease.project,
        remediation: runtimeWritebackRemediationForFailure({
          failureClass: input.outcome.failureClass,
          failureDetail: input.outcome.failureDetail,
          targetAgent: input.targetAgent,
        }),
        source: input.targetAgent,
        task: input.coordinatorTask,
      }),
    );
  }
  await input.claimer.releaseClaim(input.claimLease);
}

export async function blockTaskForEscalatedFailure(
  claimer: TaskClaimer,
  input: EscalatedBlockingInput,
): Promise<void> {
  // The task-context schema is sealed. Dispatch diagnostics belong under its
  // metadata escape hatch so the task event remains valid and readable.
  const dispatchDiagnostics: Record<string, unknown> = {};
  if (input.failureDetail) {
    dispatchDiagnostics.failure_detail = input.failureDetail;
  }
  if (input.remediation) {
    dispatchDiagnostics.remediation = input.remediation;
  }

  await claimer.updateTask({
    content: `Coordinator blocked task: ${input.failureClass}.`,
    context: {
      ...(input.phase ? { phase: input.phase } : {}),
      ...(input.reviewFor ? { review_for: input.reviewFor } : {}),
      ...(input.reworkOf ? { rework_of: input.reworkOf } : {}),
      escalation_reason: input.failureClass,
      ...(Object.keys(dispatchDiagnostics).length > 0
        ? { metadata: { coordinator_dispatch: dispatchDiagnostics } }
        : {}),
    },
    forwardedAgentId: input.forwardedAgentId,
    project: input.project,
    source: input.source,
    status: TASK_STATUS.blocked,
    taskId: input.taskId,
  });
}
