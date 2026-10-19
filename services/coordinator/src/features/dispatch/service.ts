import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import type { TaskExecutionObserver } from "../../audit/observer.js";
import type { TaskClaimer } from "../../claimer/service.js";
import type { CliExecutor } from "../../executor/cli.js";
import { log } from "../../platform/logging/index.js";
import type { TaskRouter } from "../../router/service.js";
import type { RuntimeTask } from "../../runtime/client.js";
import type { WorkerSessionCloser } from "../worker-sessions/closer.js";
import type { WorkerSessionSelector } from "../worker-sessions/selector.js";
import { prepareDispatchContext } from "./context.js";
import { executeDispatchAttempt } from "./execution.js";
import { blockTaskForEscalatedFailure, handleNonSuccessOutcome } from "./outcome.js";
import { resolveDispatchTarget } from "./preflight.js";
import type { TaskRetryStateReader } from "./retry-state.js";
import type { CoordinatorServiceOptions, NonSuccessOutcomeInput } from "./types.js";
export type { CoordinatorServiceOptions } from "./types.js";
export { mapRuntimeTask } from "./routing.js";

export class CoordinatorService {
  constructor(
    private readonly claimer: TaskClaimer,
    private readonly router: TaskRouter,
    private readonly executors: ReadonlyMap<string, CliExecutor>,
    private readonly observer: TaskExecutionObserver,
    private readonly retryStateReader: TaskRetryStateReader,
    private readonly workerSessionSelector: WorkerSessionSelector,
    private readonly workerSessionCloser: WorkerSessionCloser,
    private readonly options: CoordinatorServiceOptions,
  ) {}

  async handleTasks(tasks: readonly RuntimeTask[]): Promise<void> {
    for (const task of tasks) {
      try {
        await this.handleTask(task);
      } catch (error) {
        log.warn("task_batch_item_failed", {
          error: errorMessageOrFallback(error, "unknown task failure"),
          project: task.project,
          task_id: task.task_id,
        });
      }
    }
  }

  async handleTask(task: RuntimeTask): Promise<void> {
    const prepared = await prepareDispatchContext({
      task,
      claimer: this.claimer,
      router: this.router,
      retryStateReader: this.retryStateReader,
      observer: this.observer,
      options: this.options,
    });
    if (!prepared) {
      return;
    }

    const { attempt, claimLease, coordinatorTask, lifecycleAction, retryState } = prepared;
    const blockTask = (input: Parameters<typeof blockTaskForEscalatedFailure>[1]) =>
      blockTaskForEscalatedFailure(this.claimer, input);
    const target = await resolveDispatchTarget({
      prepared,
      router: this.router,
      executors: this.executors,
      claimer: this.claimer,
      observer: this.observer,
      options: this.options,
      blockTaskForEscalatedFailure: blockTask,
    });
    if (!target) {
      return;
    }

    const { executor, profile } = target;
    const handleOutcome = (input: NonSuccessOutcomeInput) => handleNonSuccessOutcome({
      ...input,
      claimer: this.claimer,
      blockTask,
    });
    const dispatched = await executeDispatchAttempt({
      attempt,
      claimLease,
      coordinatorTask,
      executor,
      escalateOnFailure: attempt >= profile.retryBudget,
      profile,
      retryState,
      routedTask: lifecycleAction.routedTask,
      claimer: this.claimer,
      observer: this.observer,
      workerSessionSelector: this.workerSessionSelector,
      workerSessionCloser: this.workerSessionCloser,
      handleNonSuccessOutcome: handleOutcome,
    });
    if (!dispatched) {
      return;
    }

    const { outcome } = dispatched;
    if (outcome.outcome !== "succeeded") {
      await handleOutcome({
        claimLease,
        coordinatorTask,
        outcome,
        targetAgent: profile.targetAgent,
      });
    }

    log.info("task_processed", {
      executor_id: profile.executorId,
      failure_count: retryState.failureCount,
      outcome: outcome.outcome,
      project: coordinatorTask.project,
      retry_budget: profile.retryBudget,
      task_id: coordinatorTask.taskId,
    });
  }
}
