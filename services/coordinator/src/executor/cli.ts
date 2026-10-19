import { DISPATCH_FAILURE_CLASS, readOptionalString } from "@datacore/lifecycle-vocabulary";
import { ConfigurationError } from "@datacore/runtime-client";
import { RUNTIME_MCP_PATH } from "@datacore/runtime-client/coordinator-contracts";
import { sanitizeExecutionFailureDetail } from "../platform/logging/failure-detail.js";
import { log } from "../platform/logging/index.js";
import { taskWorkspaceFromContext } from "../platform/task-workspace.js";
import type {
  CliExecutorProfile,
  CoordinatorTask,
  ExecutorResult,
  WorkerSessionDispatch,
} from "./contract.js";

function normalizeRuntimeUrl(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const url = new URL(value);
    if (url.pathname.endsWith(RUNTIME_MCP_PATH)) {
      url.pathname = url.pathname.slice(0, -RUNTIME_MCP_PATH.length) || "/";
    }
    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return value.trim().replace(/\/$/, "");
  }
}

function recoveryContinuePrompt(task: CoordinatorTask): string | undefined {
  const context = task.context ?? {};
  if (context.datacore_recovery_requested !== true) {
    return undefined;
  }
  return readOptionalString(context.datacore_recovery_continue_prompt);
}

function streamToText(stream: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!stream) {
    return Promise.resolve("");
  }

  return new Response(stream).text();
}

function hostBridgeFailureClass(stderr: string): string | undefined {
  return stderr.includes("Host worker bridge dispatch failed with HTTP")
    ? DISPATCH_FAILURE_CLASS.hostWorkerBridgeDispatchFailed
    : undefined;
}

export class CliExecutor {
  private activeRuns = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(
    private readonly profile: CliExecutorProfile,
    private readonly envSource: NodeJS.ProcessEnv = process.env,
    private readonly expectedWorkerRuntimeUrl?: string,
  ) {
    if (profile.command.length === 0) {
      throw new ConfigurationError("CLI executor profile command must not be empty.");
    }
    if (!Number.isInteger(profile.maxParallelism) || profile.maxParallelism < 1) {
      throw new ConfigurationError("CLI executor profile maxParallelism must be >= 1.");
    }
    if (!Number.isInteger(profile.timeoutSeconds) || profile.timeoutSeconds < 1) {
      throw new ConfigurationError("CLI executor profile timeoutSeconds must be >= 1.");
    }
  }

  snapshot(): { readonly activeRuns: number; readonly queuedRuns: number } {
    return {
      activeRuns: this.activeRuns,
      queuedRuns: this.waiters.length,
    };
  }

  private buildChildEnv(
    task: CoordinatorTask,
    workerSession?: WorkerSessionDispatch,
    options: { readonly taskBriefEventId?: string } = {},
  ): Record<string, string> {
    const env: Record<string, string> = {
      DATACORE_EXECUTOR_ID: this.profile.executorId,
      DATACORE_TARGET_AGENT: this.profile.targetAgent,
      DATACORE_TASK_ID: task.taskId,
      DATACORE_TASK_CONTEXT_JSON: JSON.stringify(task.context ?? {}),
      DATACORE_TASK_PROJECT: task.project,
      DATACORE_TASK_SUMMARY: task.summary,
    };

    // Runtime task-brief event id (ADR 0022 Phase B). When set, the
    // worker process can re-fetch the brief that was active at dispatch
    // time without re-deriving task context from event-log scans. Stays
    // optional so dispatch is not blocked by warm_start failures.
    if (options.taskBriefEventId) {
      env.DATACORE_TASK_BRIEF_EVENT_ID = options.taskBriefEventId;
    }

    if (task.assignedTo) {
      env.DATACORE_TASK_ASSIGNED_TO = task.assignedTo;
    }
    if (task.taskType) {
      env.DATACORE_TASK_TYPE = task.taskType;
    }
    if (task.phase) {
      env.DATACORE_TASK_PHASE = task.phase;
    }
    const workspace = taskWorkspaceFromContext(task);
    if (workspace) {
      env.DATACORE_TASK_WORKSPACE = workspace;
    }
    const continuePrompt = recoveryContinuePrompt(task);
    if (continuePrompt) {
      env.DATACORE_RECOVERY_CONTINUE_PROMPT = continuePrompt;
    }
    const reviewFor = readOptionalString(task.context?.review_for);
    if (reviewFor) {
      env.DATACORE_TASK_REVIEW_FOR = reviewFor;
    }
    const reworkOf = readOptionalString(task.context?.rework_of);
    if (reworkOf) {
      env.DATACORE_TASK_REWORK_OF = reworkOf;
    }
    if (workerSession) {
      env.DATACORE_SESSION_DISPATCH_MODE = workerSession.mode;
      if (workerSession.externalSessionId) {
        env.DATACORE_EXTERNAL_SESSION_ID = workerSession.externalSessionId;
      }
      if (workerSession.fallbackReason) {
        env.DATACORE_SESSION_FALLBACK_REASON = workerSession.fallbackReason;
      }
      if (workerSession.openedAt) {
        env.DATACORE_SESSION_OPENED_AT = workerSession.openedAt;
      }
      if (workerSession.sessionEventId) {
        env.DATACORE_WORKER_SESSION_EVENT_ID = workerSession.sessionEventId;
      }
      if (workerSession.tool) {
        env.DATACORE_WORKER_TOOL = workerSession.tool;
      }
    }

    for (const key of this.profile.envAllowlist) {
      const value = this.envSource[key];
      if (typeof value === "string") {
        env[key] = value;
      }
    }

    return env;
  }

  private mcpTargetPreflightFailure(): string | undefined {
    const expected = normalizeRuntimeUrl(this.expectedWorkerRuntimeUrl);
    if (!expected || !this.profile.envAllowlist.includes("WORKER_RUNTIME_URL")) {
      return undefined;
    }

    const workerRuntimeUrl = normalizeRuntimeUrl(this.envSource.WORKER_RUNTIME_URL);
    if (!workerRuntimeUrl) {
      return undefined;
    }

    if (workerRuntimeUrl !== expected) {
      return `Worker Runtime target mismatch: WORKER_RUNTIME_URL=${workerRuntimeUrl} but Coordinator Runtime is ${expected}.`;
    }

    return undefined;
  }

  private async acquireSlot(): Promise<void> {
    if (this.activeRuns < this.profile.maxParallelism) {
      this.activeRuns += 1;
      return;
    }

    await new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.activeRuns += 1;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.activeRuns = Math.max(0, this.activeRuns - 1);
    const next = this.waiters.shift();
    if (next) {
      next();
    }
  }

  async execute(
    task: CoordinatorTask,
    workerSession?: WorkerSessionDispatch,
    options: { readonly taskBriefEventId?: string } = {},
  ): Promise<ExecutorResult> {
    await this.acquireSlot();

    const startedAt = new Date();
    const startedAtIso = startedAt.toISOString();
    const timeoutMs = this.profile.timeoutSeconds * 1000;
    let timedOut = false;

    try {
      const preflightFailure = this.mcpTargetPreflightFailure();
      if (preflightFailure) {
        const completedAt = new Date();
        const result = {
          completedAt: completedAt.toISOString(),
          durationMs: completedAt.getTime() - startedAt.getTime(),
          exitCode: 1,
          executorId: this.profile.executorId,
          failureClass: "worker_mcp_target_mismatch",
          startedAt: startedAtIso,
          stderr: preflightFailure,
          stdout: "",
          targetAgent: this.profile.targetAgent,
          taskId: task.taskId,
          timedOut,
        } satisfies ExecutorResult;

        log.warn("cli_executor_preflight_failed", {
          executor_id: result.executorId,
          failure_class: result.failureClass,
          target_agent: result.targetAgent,
          task_id: result.taskId,
        });

        return result;
      }

      const child = Bun.spawn({
        cmd: [...this.profile.command],
        cwd: this.profile.workingDirectory,
        env: this.buildChildEnv(task, workerSession, options),
        stderr: "pipe",
        stdout: "pipe",
      });

      const timeout = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);

      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        streamToText(child.stdout),
        streamToText(child.stderr),
      ]);

      clearTimeout(timeout);

      const completedAt = new Date();
      const classifiedFailure = exitCode === 0 ? undefined : hostBridgeFailureClass(stderr);
      const detail = exitCode === 0
        ? undefined
        : sanitizeExecutionFailureDetail({ env: this.envSource, stderr, stdout });
      const result = {
        completedAt: completedAt.toISOString(),
        durationMs: completedAt.getTime() - startedAt.getTime(),
        exitCode,
        executorId: this.profile.executorId,
        ...(classifiedFailure ? { failureClass: classifiedFailure } : {}),
        ...(detail ? { failureDetail: detail } : {}),
        startedAt: startedAtIso,
        stderr,
        stdout,
        targetAgent: this.profile.targetAgent,
        taskId: task.taskId,
        timedOut,
      } satisfies ExecutorResult;

      log.info("cli_executor_finished", {
        duration_ms: result.durationMs,
        executor_id: result.executorId,
        exit_code: result.exitCode,
        // failureDetail (already clipped) is the worker's own reason; without
        // it a failed dispatch logs only an exit code.
        ...(detail ? { failure_detail: detail } : {}),
        target_agent: result.targetAgent,
        task_id: result.taskId,
        timed_out: result.timedOut,
      });

      return result;
    } finally {
      this.releaseSlot();
    }
  }
}
