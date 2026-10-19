import { resolve as resolvePath } from "node:path";

import { parseProjectWorkspaces } from "@datacore/workspace-tooling/project-workspaces";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import type { CoordinatorConfig } from "../config/index.js";
import { CoordinationAuditEmitter } from "../audit/emitter.js";
import { TaskExecutionObserver } from "../audit/observer.js";
import { TaskClaimer } from "../claimer/service.js";
import { CliExecutor } from "../executor/cli.js";
import { loadExecutorProfiles } from "../executor/config.js";
import {
  DEFAULT_PROJECTION_PATH,
  publishExecutorCapabilityProjection,
  publishExecutorCapabilityProjectionToRuntime,
} from "../executor/projection.js";
import { CoordinatorService } from "../features/dispatch/service.js";
import { TaskRetryStateReader } from "../features/dispatch/retry-state.js";
import { ReviewAutoDispatcher } from "../features/dispatch/review-auto-dispatcher.js";
import { CoordinationEscalationWatchdog } from "../features/escalation/watchdog.js";
import { CoordinationRecoveryWatchdog } from "../features/escalation/recovery-watchdog.js";
import { MemoryCompressionScheduler } from "../features/memory-compression/scheduler.js";
import { WorkerSessionSelector } from "../features/worker-sessions/selector.js";
import { WorkerSessionCloser } from "../features/worker-sessions/closer.js";
import { WorkerSessionStalenessDetector } from "../features/worker-sessions/staleness-detector.js";
import { WorkerSessionWatchdog } from "../features/worker-sessions/watchdog.js";
import { type ReadinessCheckResult } from "../health/service.js";
import { log } from "../platform/logging/index.js";
import { TaskPoller } from "../poller/service.js";
import { TaskRouter } from "../router/service.js";
import { RuntimeClient } from "../runtime/client.js";

export interface ExecutorRegistryBootstrapResult {
  readonly poller?: TaskPoller;
  readonly readiness: ReadinessCheckResult;
}

export function bootstrapExecutorRegistry(input: {
  readonly config: CoordinatorConfig;
  readonly coordinatorAgentId: string;
  readonly envSource: NodeJS.ProcessEnv;
  readonly executorConfigPath: string;
  readonly runtimeClient: RuntimeClient;
}): ExecutorRegistryBootstrapResult {
  try {
    const profiles = loadExecutorProfiles(input.executorConfigPath);
    const projectionPath = resolvePath(
      input.config.executorCapabilityProjectionPath ?? DEFAULT_PROJECTION_PATH,
    );
    const projection = publishExecutorCapabilityProjection(projectionPath, profiles, {
      coordinator_agent_id: input.coordinatorAgentId,
      executor_config_path: resolvePath(input.executorConfigPath),
    });
    if (projection) {
      // Fire and forget: bootstrap is synchronous and an unreachable Runtime must
      // not stop Coordinator starting. The helper swallows and logs its own
      // failures; the catch here only guards against an unhandled rejection.
      void publishExecutorCapabilityProjectionToRuntime(
        input.runtimeClient,
        projection,
      ).catch(() => undefined);
    }
    const router = new TaskRouter(profiles);
    const executors = new Map(
      profiles.map((profile) => [
        profile.executorId,
        new CliExecutor(profile, input.envSource, input.config.runtimeUrl),
      ]),
    );
    const memoryCompressionScheduler = new MemoryCompressionScheduler(input.runtimeClient, {
      assignedTo: input.config.memoryCompressionSchedulerAssignedTo,
      coordinatorAgentId: input.coordinatorAgentId,
      enabled: input.config.memoryCompressionSchedulerEnabled,
      intervalMs: input.config.memoryCompressionSchedulerIntervalMs,
      limit: input.config.memoryCompressionSchedulerLimit,
      memoryKind: input.config.memoryCompressionSchedulerMemoryKind,
      originSessionId: input.config.memoryCompressionSchedulerOriginSessionId,
      phase: input.config.memoryCompressionSchedulerPhase,
      project: input.config.runtimeProjectScope,
      redactionState: input.config.memoryCompressionSchedulerRedactionState,
      source: input.config.memoryCompressionSchedulerSource,
      taskId: input.config.memoryCompressionSchedulerTaskId,
      type: input.config.memoryCompressionSchedulerType,
    });
    const workerSessionStalenessDetector = new WorkerSessionStalenessDetector(input.runtimeClient, {
      enabled: input.config.workerSessionStalenessDetectorEnabled,
      project: input.config.runtimeProjectScope,
      scanLimit: input.config.workerSessionStalenessScanLimit,
      stalenessAfterSeconds: input.config.workerSessionStalenessAfterSeconds,
    });
    const workerSessionWatchdog = new WorkerSessionWatchdog(input.runtimeClient, router, {
      coordinatorAgentId: input.coordinatorAgentId,
      enabled: input.config.workerSessionWatchdogEnabled,
      maxAttempts: input.config.workerSessionWatchdogMaxAttempts,
      project: input.config.runtimeProjectScope,
      scanLimit: input.config.workerSessionWatchdogScanLimit,
    });
    // Coordinator escalation watchdog (Lever B sub-phase 3 from the
    // token-spend roadmap). Detects blocked tasks where the worker
    // requested escalation from the routine tier and requeues them
    // with task_complexity=complex so the next dispatch runs on the
    // original premium tier. Per-task escalation-attempt cap
    // (default 1) prevents thrash between tiers. Opt-in via
    // DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED to preserve
    // the existing behaviour of leaving escalation requests for
    // human triage until the operator turns automation on.
    const coordinationEscalationWatchdog = new CoordinationEscalationWatchdog(input.runtimeClient, {
      coordinatorAgentId: input.coordinatorAgentId,
      enabled: input.config.coordinationEscalationWatchdogEnabled,
      maxAttempts: input.config.coordinationEscalationWatchdogMaxAttempts,
      project: input.config.runtimeProjectScope,
      scanLimit: input.config.coordinationEscalationWatchdogScanLimit,
    });
    // The recovery watchdog is the sibling of the escalation watchdog
    // for blocked tasks. Where the escalation watchdog unblocks tasks
    // a worker marked blocked with the capability-ceiling signal, the
    // recovery watchdog unblocks tasks the Coordinator preflight
    // rejected (e.g. project_workspace_mapping_missing) once the
    // operator emits a task_update with
    // context.metadata.coordinator_recovery_request=true and an
    // expected_failure_class matching the original block reason.
    // Default disabled — same opt-in posture as the escalation
    // watchdog.
    const coordinationRecoveryWatchdog = new CoordinationRecoveryWatchdog(input.runtimeClient, {
      coordinatorAgentId: input.coordinatorAgentId,
      enabled: input.config.coordinationRecoveryWatchdogEnabled,
      maxAttempts: input.config.coordinationRecoveryWatchdogMaxAttempts,
      project: input.config.runtimeProjectScope,
      scanLimit: input.config.coordinationRecoveryWatchdogScanLimit,
    });
    // Review auto-dispatcher (Phase 2-B). On each tick, scans for
    // completed implementation tasks with no active review task and
    // evidence requirements satisfied, then creates a review task so
    // the reviewer is dispatched without front-door intervention.
    // Opt-in via DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED.
    const reviewAutoDispatcher = new ReviewAutoDispatcher(input.runtimeClient, {
      coordinatorAgentId: input.coordinatorAgentId,
      enabled: input.config.reviewAutoDispatcherEnabled,
      project: input.config.runtimeProjectScope,
      reworkIterationLimit: input.config.reworkIterationLimit,
      scanLimit: input.config.reviewAutoDispatcherScanLimit,
    });
    const coordinator = new CoordinatorService(
      new TaskClaimer(input.runtimeClient),
      router,
      executors,
      new TaskExecutionObserver(
        new CoordinationAuditEmitter(input.runtimeClient, {
          coordinatorAgentId: input.coordinatorAgentId,
        }),
      ),
      new TaskRetryStateReader(input.runtimeClient),
      new WorkerSessionSelector(input.runtimeClient),
      new WorkerSessionCloser(input.runtimeClient),
      {
        claimLeaseSeconds: input.config.taskLeaseSeconds,
        projectWorkspaces: parseProjectWorkspaces(
          input.envSource.DATACORE_WORKER_PROJECT_WORKSPACES,
        ),
        reworkIterationLimit: input.config.reworkIterationLimit,
      },
    );

    return {
      poller: new TaskPoller(input.runtimeClient, {
        intervalMs: input.config.pollIntervalMs,
        maxBackoffMs: input.config.taskBackoffMaxMs,
        onTick: async (tick) => {
          try {
            await memoryCompressionScheduler.scheduleOnce();
          } catch (error) {
            log.warn("memory_compression_scheduler_failed", {
              error: errorMessageOrFallback(error, "unknown scheduler failure"),
            });
          }
          // The staleness detector must run before the watchdog so any
          // worker_session events it emits this tick are visible to
          // the watchdog's read-side scan and translate into recovery
          // requeues in the same tick instead of waiting for the next
          // poll cycle.
          try {
            await workerSessionStalenessDetector.scheduleOnce();
          } catch (error) {
            log.warn("worker_session_staleness_detector_failed", {
              error: errorMessageOrFallback(error, "unknown staleness detector failure"),
            });
          }
          try {
            await workerSessionWatchdog.scheduleOnce();
          } catch (error) {
            log.warn("worker_session_watchdog_failed", {
              error: errorMessageOrFallback(error, "unknown watchdog failure"),
            });
          }
          // Escalation watchdog runs alongside the worker-session
          // watchdog so a single poll tick can both recover from
          // stale sessions AND re-dispatch capability-ceiling
          // escalations. Order doesn't matter: the two watchdogs
          // target disjoint task slices (active+stale-session vs
          // blocked+escalation-requested).
          try {
            await coordinationEscalationWatchdog.scheduleOnce();
          } catch (error) {
            log.warn("coordination_escalation_watchdog_failed", {
              error: errorMessageOrFallback(error, "unknown escalation watchdog failure"),
            });
          }
          // Recovery watchdog runs alongside the escalation watchdog
          // for symmetry: both inspect the blocked-tasks slice, but
          // target disjoint signals (escalation_requested=true from a
          // worker vs coordinator_recovery_request=true from an
          // operator). Order doesn't matter — the two filters never
          // overlap on the same task.
          try {
            await coordinationRecoveryWatchdog.scheduleOnce();
          } catch (error) {
            log.warn("coordination_recovery_watchdog_failed", {
              error: errorMessageOrFallback(error, "unknown recovery watchdog failure"),
            });
          }
          // Review auto-dispatcher: creates review tasks for completed
          // implementation tasks with satisfied evidence requirements.
          // Runs before handleTasks so any just-created review task
          // can be claimed and dispatched in the same tick if a
          // reviewer profile matches.
          try {
            await reviewAutoDispatcher.scheduleOnce();
          } catch (error) {
            log.warn("review_auto_dispatcher_failed", {
              error: errorMessageOrFallback(error, "unknown review auto-dispatcher failure"),
            });
          }
          await coordinator.handleTasks(tick.tasks);
        },
      }),
      readiness: {
        detail: `Loaded ${profiles.length} executor profile(s).`,
        ok: true,
      },
    };
  } catch (error) {
    const readiness = {
      detail: errorMessageOrFallback(error, "unknown executor registry failure"),
      ok: false,
    } as const;
    log.warn("executor_registry_unavailable", {
      detail: readiness.detail,
    });
    return { readiness };
  }
}
