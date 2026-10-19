import type { CliExecutorProfile, CoordinatorTask, WorkerSessionDispatch } from "../../executor/contract.js";
import type { RuntimeClient, RuntimeWorkerSession } from "../../runtime/client.js";

function newSession(
  input: Pick<WorkerSessionDispatch, "fallbackReason" | "tool"> = {},
): WorkerSessionDispatch {
  return {
    ...(input.fallbackReason ? { fallbackReason: input.fallbackReason } : {}),
    mode: "new_session",
    ...(input.tool ? { tool: input.tool } : {}),
  };
}

function dispatchForSession(session: RuntimeWorkerSession): WorkerSessionDispatch {
  if (session.state === "stale") {
    return newSession({
      fallbackReason: "stale_session",
      tool: session.tool,
    });
  }

  if (session.state === "closed") {
    return newSession({
      fallbackReason: "closed_session",
      tool: session.tool,
    });
  }

  if (!session.resumeSupported) {
    return newSession({
      fallbackReason: "resume_unsupported",
      tool: session.tool,
    });
  }

  return {
    externalSessionId: session.externalSessionId,
    mode: "resumed",
    openedAt: session.openedAt,
    sessionEventId: session.eventId,
    tool: session.tool,
  };
}

function recoveryDispatchForSession(session: RuntimeWorkerSession): WorkerSessionDispatch {
  if (session.state === "closed") {
    return newSession({
      fallbackReason: "closed_session",
      tool: session.tool,
    });
  }

  if (!session.resumeSupported) {
    return newSession({
      fallbackReason: "resume_unsupported",
      tool: session.tool,
    });
  }

  return {
    externalSessionId: session.externalSessionId,
    mode: "resumed",
    openedAt: session.openedAt,
    recoveryReason: session.state === "stale" ? "stale_worker_session" : "worker_session_recovery",
    sessionEventId: session.eventId,
    tool: session.tool,
  };
}

function isRecoveryRequested(task: CoordinatorTask): boolean {
  return task.context?.datacore_recovery_requested === true;
}

export class WorkerSessionSelector {
  constructor(private readonly runtimeClient: RuntimeClient) {}

  async select(
    task: CoordinatorTask,
    profile: CliExecutorProfile,
  ): Promise<WorkerSessionDispatch> {
    if (profile.sessionPolicy !== "resume_if_possible") {
      return newSession();
    }

    if (isRecoveryRequested(task)) {
      return await this.selectTaskScopedRecoverySession(task, profile);
    }

    const taskSessions = await this.runtimeClient.listWorkerSessions({
      limit: 1,
      ownerAgent: profile.targetAgent,
      project: task.project,
      taskId: task.taskId,
      tool: profile.workerTool,
    });
    const taskSession = taskSessions[0];
    if (taskSession) {
      return dispatchForSession(taskSession);
    }

    const sessions = await this.runtimeClient.listWorkerSessions({
      limit: 1,
      ownerAgent: profile.targetAgent,
      project: task.project,
      tool: profile.workerTool,
    });
    const session = sessions[0];
    if (!session) {
      return newSession({
        fallbackReason: "missing_session",
        tool: profile.workerTool,
      });
    }

    return dispatchForSession(session);
  }

  private async selectTaskScopedRecoverySession(
    task: CoordinatorTask,
    profile: CliExecutorProfile,
  ): Promise<WorkerSessionDispatch> {
    // The watchdog forks a new task and retires the task whose worker session
    // went stale. Runtime indexes that session under the replaced task, so a
    // recovery retry must look it up through its retry lineage rather than its
    // own new task ID.
    const replacedTaskId = task.context?.retry_of;
    const taskSessions = await this.runtimeClient.listWorkerSessions({
      limit: 1,
      ownerAgent: profile.targetAgent,
      project: task.project,
      taskId: typeof replacedTaskId === "string" && replacedTaskId.trim()
        ? replacedTaskId
        : task.taskId,
      tool: profile.workerTool,
    });
    const taskSession = taskSessions[0];
    if (!taskSession) {
      return newSession({
        fallbackReason: "missing_session",
        tool: profile.workerTool,
      });
    }
    return recoveryDispatchForSession(taskSession);
  }
}
