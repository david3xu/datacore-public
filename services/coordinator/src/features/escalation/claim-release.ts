import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import { log } from "../../platform/logging/index.js";
import type { RuntimeClient, RuntimeTask } from "../../runtime/client.js";

type WatchdogName = "coordination_escalation_watchdog" | "coordination_recovery_watchdog";

export async function releaseStaleTaskClaim(
  runtimeClient: Pick<RuntimeClient, "getTaskTeamState" | "releaseTaskClaim">,
  task: RuntimeTask,
  watchdogName: WatchdogName,
): Promise<void> {
  let leaseId: string | undefined;
  try {
    const teamState = await runtimeClient.getTaskTeamState({
      project: task.project,
      taskId: task.task_id,
    });
    leaseId = teamState.lease?.leaseId;
    if (typeof leaseId !== "string") return;

    await runtimeClient.releaseTaskClaim({
      leaseId,
      project: task.project,
      taskId: task.task_id,
    });
    log.info(`${watchdogName}_released_claim`, {
      lease_id: leaseId,
      project: task.project,
      task_id: task.task_id,
    });
  } catch (error) {
    log.debug(`${watchdogName}_release_skipped`, {
      error: errorMessageOrFallback(error, "unknown release error"),
      ...(leaseId ? { lease_id: leaseId } : {}),
      project: task.project,
      task_id: task.task_id,
    });
  }
}
