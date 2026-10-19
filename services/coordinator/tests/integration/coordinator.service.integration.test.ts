import { describe, expect, test } from "bun:test";

import type { TaskExecutionObserver } from "../../src/audit/observer.ts";
import type { TaskClaimer } from "../../src/claimer/service.ts";
import { CoordinatorService } from "../../src/features/dispatch/service.ts";
import type { TaskRetryStateReader } from "../../src/features/dispatch/retry-state.ts";
import type { WorkerSessionSelector } from "../../src/features/worker-sessions/selector.ts";
import type { WorkerSessionCloser } from "../../src/features/worker-sessions/closer.ts";
import type { CliExecutor } from "../../src/executor/cli.ts";
import type { CliExecutorProfile, ExecutorResult } from "../../src/executor/contract.ts";
import type { TaskRouter } from "../../src/router/service.ts";
import type { RuntimeTask, RuntimeTaskClaim, RuntimeTaskTeamState } from "../../src/runtime/client.ts";

// Mirrors services/runtime/contracts/event-schemas/_task-context.json properties
// (additionalProperties: false). Coordinator-emitted task event contexts must
// only use top-level keys from this set; richer diagnostic data goes under
// metadata (additionalProperties: true).
const ALLOWED_TASK_CONTEXT_KEYS = new Set<string>([
  "task_id",
  "assigned_to",
  "status",
  "summary",
  "task_type",
  "workspace_intent",
  "phase",
  "parent_task_id",
  "depends_on",
  "review_for",
  "review_verdict",
  "rework_of",
  "decision_ref",
  "executor_profile_id",
  "escalation_reason",
  "required_evidence",
  "evidence",
  "research_gate_v1",
  "language_runtime_gate_v1",
  "contract_gate_v1",
  "architecture_security_review_gate_v1",
  "memory_compression",
  "auth_mode",
  "authenticated_agent_id",
  "forwarded_agent_id",
  "legacy_type",
  "metadata",
  "import_meta",
  "launch_workspace",
  "host_bridge_log_path",
]);

function assertTaskContextKeysAllowed(context: Record<string, unknown> | undefined): void {
  if (!context) return;
  const offending = Object.keys(context).filter((key) => !ALLOWED_TASK_CONTEXT_KEYS.has(key));
  expect(offending).toEqual([]);
}

describe("CoordinatorService integration", () => {

  test("does not dispatch again after the profile attempt budget is exhausted", async () => {
    const now = "2026-10-06T01:27:00.000Z";
    const task: RuntimeTask = {
      assigned_to: "worker-1",
      created_at: now,
      event_count: 2,
      events: [],
      phase: "implementation",
      project: "project-1",
      status: "assigned",
      summary: "Do not repeat an exhausted attempt",
      task_id: "retry-budget-task",
      updated_at: now,
    };
    const profile: CliExecutorProfile = {
      command: ["echo", "worker"],
      envAllowlist: [],
      executorId: "exec-test",
      maxParallelism: 1,
      mcpToolBundles: ["implementation_worker"],
      mode: "cli",
      retryBudget: 1,
      sessionPolicy: "new_session",
      targetAgent: "worker-1",
      timeoutSeconds: 10,
    };
    const calls = {
      execute: 0,
      recordEscalated: 0,
      releaseClaim: 0,
      updateTask: [] as Array<Parameters<TaskClaimer["updateTask"]>[0]>,
    };
    const claimer = {
      claimTask: async () => ({
        lease: {
          claimedAt: now,
          claimantAgentId: "coordinator-1",
          expiresAt: "2026-10-06T01:28:00.000Z",
          leaseId: "lease-retry-budget",
          project: task.project,
          taskId: task.task_id,
          workKind: "task" as const,
        },
        outcome: "claimed" as const,
      }),
      getTaskTeamState: async () => ({
        eligibleWorkers: [],
        lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
        phase: "implementation" as const,
        project: task.project,
        status: "assigned",
        summary: task.summary,
        taskId: task.task_id,
        wakeReadiness: { reason: "ready", state: "ready" as const },
      }),
      releaseClaim: async () => { calls.releaseClaim += 1; },
      updateTask: async (input: Parameters<TaskClaimer["updateTask"]>[0]) => {
        calls.updateTask.push(input);
        return {} as Awaited<ReturnType<TaskClaimer["updateTask"]>>;
      },
    } as unknown as TaskClaimer;
    const service = new CoordinatorService(
      claimer,
      { routeTask: () => profile } as unknown as TaskRouter,
      new Map([[profile.executorId, {
        execute: async () => {
          calls.execute += 1;
          throw new Error("exhausted retry must not execute");
        },
      } as unknown as CliExecutor]]),
      { recordEscalated: async () => { calls.recordEscalated += 1; } } as unknown as TaskExecutionObserver,
      {
        readTaskRetryState: async () => ({ escalated: false, failureCount: 1 }),
      } as unknown as TaskRetryStateReader,
      {} as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      { claimLeaseSeconds: 30 },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    expect(calls.execute).toBe(0);
    expect(calls.recordEscalated).toBe(1);
    expect(calls.updateTask[0]?.context?.escalation_reason).toBe("retry_budget_exhausted");
    expect(calls.releaseClaim).toBe(1);
  });

  test("skips tasks that have already left the runnable lifecycle lane", async () => {
    const now = "2026-10-06T01:28:00.000Z";
    const task: RuntimeTask = {
      created_at: now,
      event_count: 2,
      events: [],
      phase: "implementation",
      project: "project-1",
      status: "failed",
      summary: "Already failed",
      task_id: "failed-task",
      updated_at: now,
    };
    let claims = 0;
    const service = new CoordinatorService(
      {
        claimTask: async () => { claims += 1; return { outcome: "busy" as const }; },
        getTaskTeamState: async () => ({
          eligibleWorkers: [],
          lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
          phase: "implementation" as const,
          project: task.project,
          status: "failed",
          summary: task.summary,
          taskId: task.task_id,
          wakeReadiness: { reason: "not runnable", state: "ready" as const },
        }),
      } as unknown as TaskClaimer,
      {} as TaskRouter,
      new Map(),
      {} as TaskExecutionObserver,
      {} as TaskRetryStateReader,
      {} as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      { claimLeaseSeconds: 30 },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();
    expect(claims).toBe(0);
  });

  test("continues processing later tasks when one task handler fails", async () => {
    const now = "2026-04-30T00:00:00.000Z";
    const tasks: RuntimeTask[] = [
      {
        created_at: now,
        event_count: 1,
        events: [],
        project: "project-1",
        status: "assigned",
        summary: "first",
        task_id: "task-1",
        updated_at: now,
      },
      {
        created_at: now,
        event_count: 1,
        events: [],
        project: "project-1",
        status: "assigned",
        summary: "second",
        task_id: "task-2",
        updated_at: now,
      },
    ];
    const service = new CoordinatorService(
      {} as TaskClaimer,
      {} as TaskRouter,
      new Map(),
      {} as TaskExecutionObserver,
      {} as TaskRetryStateReader,
      {} as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      {
        claimLeaseSeconds: 30,
      },
    );
    const seen: string[] = [];
    service.handleTask = async (task: RuntimeTask) => {
      seen.push(task.task_id);
      if (task.task_id === "task-1") {
        throw new Error("task-level failure");
      }
    };

    await expect(service.handleTasks(tasks)).resolves.toBeUndefined();

    expect(seen).toEqual(["task-1", "task-2"]);
  });
  test("does not reclassify release failures after a failed execution outcome as dispatch errors", async () => {
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      assigned_to: "worker-1",
      created_at: now,
      event_count: 1,
      events: [],
      project: "project-1",
      status: "assigned",
      summary: "Investigate release handling",
      task_id: "task-1",
      updated_at: now,
    };
    const lease: RuntimeTaskClaim = {
      claimedAt: now,
      claimantAgentId: "coordinator-1",
      expiresAt: "2026-04-30T00:00:30.000Z",
      leaseId: "lease-1",
      project: task.project,
      taskId: task.task_id,
      workKind: "task",
    };
    const teamState: RuntimeTaskTeamState = {
      eligibleWorkers: [],
      lifecycleReadiness: {
        blockers: [],
        ready: true,
        summary: "ready",
      },
      project: task.project,
      status: task.status,
      summary: task.summary,
      taskId: task.task_id,
      wakeReadiness: {
        reason: "ready",
        state: "ready",
      },
    };
    const profile: CliExecutorProfile = {
      command: ["echo", "noop"],
      envAllowlist: [],
      executorId: "exec-test",
      maxParallelism: 1,
      mcpToolBundles: ["implementation_worker"],
      mode: "cli",
      retryBudget: 3,
      sessionPolicy: "new_session",
      targetAgent: "worker-1",
      timeoutSeconds: 10,
    };
    const result: ExecutorResult = {
      completedAt: "2026-04-30T00:00:01.000Z",
      durationMs: 1000,
      exitCode: 23,
      executorId: profile.executorId,
      startedAt: now,
      stderr: "failure",
      stdout: "",
      targetAgent: profile.targetAgent,
      taskId: task.task_id,
      timedOut: false,
    };
    const releaseError = new Error("claim release failed");
    const calls = {
      claimTask: 0,
      observeDispatchError: 0,
      observeExecutionResult: 0,
      recordDispatched: 0,
      releaseClaim: 0,
      selectWorkerSession: 0,
      execute: 0,
    };

    const claimer = {
      claimTask: async () => {
        calls.claimTask += 1;
        return {
          lease,
          outcome: "claimed" as const,
        };
      },
      getTaskTeamState: async () => teamState,
      releaseClaim: async () => {
        calls.releaseClaim += 1;
        throw releaseError;
      },
    } as unknown as TaskClaimer;

    const router = {
      routeTask: () => profile,
    } as unknown as TaskRouter;

    const executor = {
      execute: async () => {
        calls.execute += 1;
        return result;
      },
    } as unknown as CliExecutor;

    const observer = {
      observeDispatchError: async () => {
        calls.observeDispatchError += 1;
        return {
          failureClass: "dispatch_error",
          outcome: "failed" as const,
        };
      },
      observeExecutionResult: async () => {
        calls.observeExecutionResult += 1;
        return {
          failureClass: "executor_exit_nonzero",
          outcome: "failed" as const,
        };
      },
      recordDispatched: async () => {
        calls.recordDispatched += 1;
      },
    } as unknown as TaskExecutionObserver;

    const retryStateReader = {
      readTaskRetryState: async () => ({
        escalated: false,
        failureCount: 0,
      }),
    } as unknown as TaskRetryStateReader;

    const workerSessionSelector = {
      select: async () => {
        calls.selectWorkerSession += 1;
        return { mode: "new_session" as const };
      },
    } as unknown as WorkerSessionSelector;

    const service = new CoordinatorService(
      claimer,
      router,
      new Map([[profile.executorId, executor]]),
      observer,
      retryStateReader,
      workerSessionSelector,
      {} as WorkerSessionCloser,
      {
        claimLeaseSeconds: 30,
      },
    );

    await expect(service.handleTask(task)).rejects.toThrow(releaseError.message);

    expect(calls.claimTask).toBe(1);
    expect(calls.selectWorkerSession).toBe(1);
    expect(calls.recordDispatched).toBe(1);
    expect(calls.execute).toBe(1);
    expect(calls.observeExecutionResult).toBe(1);
    expect(calls.releaseClaim).toBe(1);
    expect(calls.observeDispatchError).toBe(0);
  });

  test("adds write-permission remediation when worker Runtime writeback is escalated", async () => {
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      assigned_to: "worker-1",
      created_at: now,
      event_count: 1,
      events: [],
      phase: "implementation",
      project: "project-1",
      status: "assigned",
      summary: "Record writeback diagnostics",
      task_id: "task-1",
      updated_at: now,
    };
    const lease: RuntimeTaskClaim = {
      claimedAt: now,
      claimantAgentId: "coordinator-1",
      expiresAt: "2026-04-30T00:00:30.000Z",
      leaseId: "lease-1",
      project: task.project,
      taskId: task.task_id,
      workKind: "task",
    };
    const teamState: RuntimeTaskTeamState = {
      eligibleWorkers: [],
      lifecycleReadiness: {
        blockers: [],
        ready: true,
        summary: "ready",
      },
      phase: "implementation",
      project: task.project,
      status: task.status,
      summary: task.summary,
      taskId: task.task_id,
      wakeReadiness: {
        reason: "ready",
        state: "ready",
      },
    };
    const profile: CliExecutorProfile = {
      command: ["echo", "noop"],
      envAllowlist: [],
      executorId: "exec-test",
      maxParallelism: 1,
      mcpToolBundles: ["implementation_worker"],
      mode: "cli",
      retryBudget: 1,
      sessionPolicy: "new_session",
      targetAgent: "worker-1",
      timeoutSeconds: 10,
    };
    const calls = {
      releaseClaim: 0,
      updateTask: [] as Array<Parameters<TaskClaimer["updateTask"]>[0]>,
    };

    const claimer = {
      claimTask: async () => ({
        lease,
        outcome: "claimed" as const,
      }),
      getTaskTeamState: async () => teamState,
      releaseClaim: async () => {
        calls.releaseClaim += 1;
      },
      updateTask: async (input: Parameters<TaskClaimer["updateTask"]>[0]) => {
        calls.updateTask.push(input);
        return {} as Awaited<ReturnType<TaskClaimer["updateTask"]>>;
      },
    } as unknown as TaskClaimer;
    const router = {
      routeTask: () => profile,
    } as unknown as TaskRouter;
    const executor = {
      execute: async () => ({
        completedAt: "2026-04-30T00:00:01.000Z",
        durationMs: 1000,
        exitCode: 1,
        executorId: profile.executorId,
        failureClass: "runtime_writeback_failed",
        failureDetail:
          "Runtime returned 403 for update_task: Authenticated agent is not granted this MCP tool bundle action.",
        startedAt: now,
        stderr: "",
        stdout: "",
        targetAgent: profile.targetAgent,
        taskId: task.task_id,
        timedOut: false,
      }),
    } as unknown as CliExecutor;
    const observer = {
      observeExecutionResult: async () => ({
        failureClass: "runtime_writeback_failed",
        failureDetail:
          "Runtime returned 403 for update_task: Authenticated agent is not granted this MCP tool bundle action.",
        outcome: "escalated" as const,
      }),
      recordDispatched: async () => {},
    } as unknown as TaskExecutionObserver;
    const retryStateReader = {
      readTaskRetryState: async () => ({
        escalated: false,
        failureCount: 0,
      }),
    } as unknown as TaskRetryStateReader;
    const workerSessionSelector = {
      select: async () => ({ mode: "new_session" as const }),
    } as unknown as WorkerSessionSelector;

    const service = new CoordinatorService(
      claimer,
      router,
      new Map([[profile.executorId, executor]]),
      observer,
      retryStateReader,
      workerSessionSelector,
      {} as WorkerSessionCloser,
      {
        claimLeaseSeconds: 30,
      },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    expect(calls.updateTask).toHaveLength(1);
    expect(
      (calls.updateTask[0]?.context?.metadata as Record<string, unknown> | undefined)
        ?.coordinator_dispatch,
    ).toEqual(
      expect.objectContaining({
        remediation: expect.objectContaining({
          remediation_kind: "runtime_write_permission_required",
          target_agent: "worker-1",
        }),
      }),
    );
    expect(calls.updateTask[0]?.context?.remediation).toBeUndefined();
    assertTaskContextKeysAllowed(
      calls.updateTask[0]?.context as Record<string, unknown> | undefined,
    );
    expect(calls.releaseClaim).toBe(1);
  });

  test("leaves a front-door-owned phase alone instead of escalating route_not_found", async () => {
    // 3a. A task sitting in research/design/decision/close has no expected
    // executor profile. Coordinator used to route it anyway, hit
    // RouteNotFoundError and escalate, so a fresh project's very first task
    // appeared blocked before the operator had done anything wrong. The skip runs
    // BEFORE claimTask, so this asserts no claim, no escalation, no task write and
    // no release -- not merely a suppressed error.
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      created_at: now,
      event_count: 1,
      events: [],
      phase: "research",
      project: "project-fresh",
      status: "assigned",
      summary: "First research task in a brand-new project",
      task_id: "research-1",
      updated_at: now,
    };

    const calls = {
      claimTask: 0,
      coversPhase: [] as string[],
      execute: 0,
      getTaskTeamState: 0,
      recordEscalated: 0,
      releaseClaim: 0,
      routeTask: 0,
      updateTask: 0,
    };

    const claimer = {
      claimTask: async () => {
        calls.claimTask += 1;
        throw new Error("claimTask should not run for a front-door-owned phase");
      },
      getTaskTeamState: async () => {
        calls.getTaskTeamState += 1;
        throw new Error("getTaskTeamState should not run for a front-door-owned phase");
      },
      releaseClaim: async () => {
        calls.releaseClaim += 1;
      },
      updateTask: async () => {
        calls.updateTask += 1;
        return {} as Awaited<ReturnType<TaskClaimer["updateTask"]>>;
      },
    } as unknown as TaskClaimer;

    const router = {
      coversPhase: (phase: string) => {
        calls.coversPhase.push(phase);
        return false;
      },
      routeTask: () => {
        calls.routeTask += 1;
        throw new Error("routeTask should not run for a front-door-owned phase");
      },
    } as unknown as TaskRouter;

    const observer = {
      recordEscalated: async () => {
        calls.recordEscalated += 1;
      },
    } as unknown as TaskExecutionObserver;

    const service = new CoordinatorService(
      claimer,
      router,
      new Map(),
      observer,
      { readTaskRetryState: async () => ({ escalated: false, failureCount: 0 }) } as unknown as TaskRetryStateReader,
      { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      { claimLeaseSeconds: 30 },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    // The routing table was consulted, and only about this phase.
    expect(calls.coversPhase).toEqual(["research"]);

    // Nothing else happened at all.
    expect(calls.getTaskTeamState).toBe(0);
    expect(calls.claimTask).toBe(0);
    expect(calls.routeTask).toBe(0);
    expect(calls.recordEscalated).toBe(0);
    expect(calls.updateTask).toBe(0);
    expect(calls.releaseClaim).toBe(0);
    expect(calls.execute).toBe(0);
  });

  test("still dispatches a front-door-owned phase when a profile declares it", async () => {
    // The skip is conditional on the routing table. An operator who registers a
    // research-capable profile opts back into normal dispatch, so this must reach
    // the team-state read rather than being skipped.
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      created_at: now,
      event_count: 1,
      events: [],
      phase: "research",
      project: "project-with-research-profile",
      status: "assigned",
      summary: "Research task in a project that registered a research profile",
      task_id: "research-2",
      updated_at: now,
    };

    let teamStateReads = 0;
    const claimer = {
      claimTask: async () => ({ outcome: "busy" as const }),
      getTaskTeamState: async () => {
        teamStateReads += 1;
        // Returning a leased state stops the flow immediately after the skip
        // decision, which is all this test needs to observe.
        return {
          eligibleWorkers: [],
          lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
          phase: "research",
          project: task.project,
          status: task.status,
          summary: task.summary,
          taskId: task.task_id,
          wakeReadiness: { reason: "already leased", state: "leased" },
        } as unknown as RuntimeTaskTeamState;
      },
    } as unknown as TaskClaimer;

    const service = new CoordinatorService(
      claimer,
      { coversPhase: () => true, routeTask: () => undefined } as unknown as TaskRouter,
      new Map(),
      {} as TaskExecutionObserver,
      { readTaskRetryState: async () => ({ escalated: false, failureCount: 0 }) } as unknown as TaskRetryStateReader,
      { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      { claimLeaseSeconds: 30 },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    expect(teamStateReads).toBe(1);
  });

  test("does not dispatch implementation work the Runtime says cannot start", async () => {
    // azure-smoke-e2e-loop-1 (2026-09-23): an implementation task with no
    // decision link was claimed and dispatched although team state already
    // reported missing_decision_readiness. The skip runs before claimTask and
    // writes nothing, so the task stays runnable and dispatches on a later poll
    // once the operator links a decision.
    const now = "2026-09-23T00:00:00.000Z";
    const task: RuntimeTask = {
      created_at: now,
      event_count: 1,
      events: [],
      phase: "implementation",
      project: "azure-smoke",
      status: "created",
      summary: "Implementation task with no decision link",
      task_id: "impl-unlinked",
      updated_at: now,
    };

    const calls = { claimTask: 0, recordEscalated: 0, releaseClaim: 0, updateTask: 0 };
    const claimer = {
      claimTask: async () => {
        calls.claimTask += 1;
        throw new Error("claimTask must not run for work that cannot start");
      },
      getTaskTeamState: async () => ({
        eligibleWorkers: [],
        lifecycleReadiness: {
          blockers: [{
            category: "missing_decision_readiness",
            reason: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
          }],
          ready: false,
          summary: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
        },
        phase: "implementation",
        project: task.project,
        status: task.status,
        summary: task.summary,
        taskId: task.task_id,
        wakeReadiness: { reason: "ready", state: "ready" },
      }) as unknown as RuntimeTaskTeamState,
      releaseClaim: async () => {
        calls.releaseClaim += 1;
      },
      updateTask: async () => {
        calls.updateTask += 1;
        return {} as Awaited<ReturnType<TaskClaimer["updateTask"]>>;
      },
    } as unknown as TaskClaimer;

    const service = new CoordinatorService(
      claimer,
      { coversPhase: () => true, routeTask: () => undefined } as unknown as TaskRouter,
      new Map(),
      { recordEscalated: async () => { calls.recordEscalated += 1; } } as unknown as TaskExecutionObserver,
      { readTaskRetryState: async () => ({ escalated: false, failureCount: 0 }) } as unknown as TaskRetryStateReader,
      { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      { claimLeaseSeconds: 30 },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    expect(calls).toEqual({ claimTask: 0, recordEscalated: 0, releaseClaim: 0, updateTask: 0 });
  });

  test("still dispatches a review whose only blocker is the verdict it exists to produce", async () => {
    // lifecycleReadiness.ready is false for every review until the reviewer
    // records a verdict. Gating dispatch on `ready` would therefore stall every
    // review; only the precondition blockers may stop dispatch.
    const now = "2026-09-23T00:00:00.000Z";
    const task: RuntimeTask = {
      created_at: now,
      event_count: 1,
      events: [],
      phase: "review",
      project: "azure-smoke",
      review_for: "impl-done",
      status: "created",
      summary: "Review awaiting its verdict",
      task_id: "impl-done-review",
      updated_at: now,
    } as RuntimeTask;

    let claimAttempts = 0;
    const claimer = {
      claimTask: async () => {
        claimAttempts += 1;
        // A busy claim ends the flow right after the gate decision.
        return { outcome: "busy" as const };
      },
      getTaskTeamState: async () => ({
        eligibleWorkers: [],
        lifecycleReadiness: {
          blockers: [{
            category: "missing_review_verdict",
            reason: "Review cannot advance until an explicit Runtime review verdict is recorded.",
          }],
          ready: false,
          summary: "Review cannot advance until an explicit Runtime review verdict is recorded.",
        },
        phase: "review",
        project: task.project,
        reviewFor: "impl-done",
        status: task.status,
        summary: task.summary,
        taskId: task.task_id,
        wakeReadiness: { reason: "ready", state: "ready" },
      }) as unknown as RuntimeTaskTeamState,
    } as unknown as TaskClaimer;

    const service = new CoordinatorService(
      claimer,
      { coversPhase: () => true, routeTask: () => undefined } as unknown as TaskRouter,
      new Map(),
      {} as TaskExecutionObserver,
      { readTaskRetryState: async () => ({ escalated: false, failureCount: 0 }) } as unknown as TaskRetryStateReader,
      { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      { claimLeaseSeconds: 30 },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    expect(claimAttempts).toBe(1);
  });

  test("blocks host-bridge dispatch before execution when selected worker launcher is not live", async () => {
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      assigned_to: "worker-1",
      created_at: now,
      event_count: 1,
      events: [],
      phase: "implementation",
      project: "project-1",
      status: "assigned",
      summary: "Dispatch only when launcher is live",
      task_id: "task-1",
      updated_at: now,
    };
    const lease: RuntimeTaskClaim = {
      claimedAt: now,
      claimantAgentId: "coordinator-1",
      expiresAt: "2026-04-30T00:00:30.000Z",
      leaseId: "lease-1",
      project: task.project,
      taskId: task.task_id,
      workKind: "task",
    };
    const teamState: RuntimeTaskTeamState = {
      currentAssignedTo: "worker-1",
      eligibleWorkers: [
        {
          agentId: "worker-1",
          live: false,
          livenessReason: "No launcher presence is currently recorded for this worker.",
          livenessState: "not_live",
          registered: true,
        },
      ],
      lifecycleReadiness: {
        blockers: [],
        ready: true,
        summary: "ready",
      },
      phase: "implementation",
      project: task.project,
      status: task.status,
      summary: task.summary,
      taskId: task.task_id,
      wakeReadiness: {
        reason: "1 eligible worker matches the current lifecycle state.",
        state: "ready",
      },
    };
    const profile: CliExecutorProfile = {
      command: ["/bin/sh", "/opt/datacore-platform/deploy/workers/ai-team/dispatch-via-host-bridge.sh"],
      envAllowlist: ["DATACORE_WORKER_BRIDGE_URL", "DATACORE_WORKER_BRIDGE_TOKEN"],
      executorId: "exec-host-bridge",
      maxParallelism: 1,
      mcpToolBundles: ["implementation_worker"],
      mode: "cli",
      retryBudget: 1,
      sessionPolicy: "new_session",
      targetAgent: "worker-1",
      timeoutSeconds: 10,
    };
    const calls = {
      execute: 0,
      observeDispatchError: 0,
      recordDispatched: 0,
      recordEscalated: 0,
      releaseClaim: 0,
      updateTask: [] as Array<Parameters<TaskClaimer["updateTask"]>[0]>,
    };

    const claimer = {
      claimTask: async () => ({
        lease,
        outcome: "claimed" as const,
      }),
      getTaskTeamState: async () => teamState,
      releaseClaim: async () => {
        calls.releaseClaim += 1;
      },
      updateTask: async (input: Parameters<TaskClaimer["updateTask"]>[0]) => {
        calls.updateTask.push(input);
        return {} as Awaited<ReturnType<TaskClaimer["updateTask"]>>;
      },
    } as unknown as TaskClaimer;

    const router = {
      routeTask: () => profile,
    } as unknown as TaskRouter;

    const executor = {
      execute: async () => {
        calls.execute += 1;
        throw new Error("executor should not run without launcher presence");
      },
    } as unknown as CliExecutor;

    const observer = {
      observeDispatchError: async () => {
        calls.observeDispatchError += 1;
        return {
          failureClass: "dispatch_error",
          outcome: "failed" as const,
        };
      },
      recordDispatched: async () => {
        calls.recordDispatched += 1;
      },
      recordEscalated: async () => {
        calls.recordEscalated += 1;
      },
    } as unknown as TaskExecutionObserver;

    const retryStateReader = {
      readTaskRetryState: async () => ({
        escalated: false,
        failureCount: 0,
      }),
    } as unknown as TaskRetryStateReader;

    const workerSessionSelector = {
      select: async () => ({ mode: "new_session" as const }),
    } as unknown as WorkerSessionSelector;

    const service = new CoordinatorService(
      claimer,
      router,
      new Map([[profile.executorId, executor]]),
      observer,
      retryStateReader,
      workerSessionSelector,
      {} as WorkerSessionCloser,
      {
        claimLeaseSeconds: 30,
      },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    expect(calls.recordEscalated).toBe(1);
    expect(calls.updateTask).toHaveLength(1);
    expect(calls.updateTask[0]?.context?.escalation_reason).toBe("worker_launcher_not_live");
    expect(
      (calls.updateTask[0]?.context?.metadata as Record<string, unknown> | undefined)
        ?.coordinator_dispatch,
    ).toEqual(
      expect.objectContaining({
        remediation: expect.objectContaining({ remediation_kind: "worker_launcher_not_live" }),
      }),
    );
    expect(calls.updateTask[0]?.context?.remediation).toBeUndefined();
    assertTaskContextKeysAllowed(
      calls.updateTask[0]?.context as Record<string, unknown> | undefined,
    );
    expect(calls.releaseClaim).toBe(1);
    expect(calls.recordDispatched).toBe(0);
    expect(calls.observeDispatchError).toBe(0);
    expect(calls.execute).toBe(0);
  });

  test("delegates host-bridge dispatch to the bridge when the control-plane workspace mapping is missing", async () => {
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      assigned_to: "worker-1",
      created_at: now,
      event_count: 1,
      events: [],
      phase: "implementation",
      project: "syntion",
      status: "assigned",
      summary: "Dispatch only when workspace map includes project",
      task_id: "task-1",
      updated_at: now,
    };
    const lease: RuntimeTaskClaim = {
      claimedAt: now,
      claimantAgentId: "coordinator-1",
      expiresAt: "2026-04-30T00:00:30.000Z",
      leaseId: "lease-1",
      project: task.project,
      taskId: task.task_id,
      workKind: "task",
    };
    const teamState: RuntimeTaskTeamState = {
      currentAssignedTo: "worker-1",
      eligibleWorkers: [
        {
          agentId: "worker-1",
          live: true,
          livenessState: "heartbeat_live",
          registered: true,
        },
      ],
      lifecycleReadiness: {
        blockers: [],
        ready: true,
        summary: "ready",
      },
      phase: "implementation",
      project: task.project,
      status: task.status,
      summary: task.summary,
      taskId: task.task_id,
      wakeReadiness: {
        reason: "ready",
        state: "ready",
      },
    };
    const profile: CliExecutorProfile = {
      command: ["/bin/sh", "/opt/datacore-platform/deploy/workers/ai-team/dispatch-via-host-bridge.sh"],
      envAllowlist: ["DATACORE_WORKER_BRIDGE_URL", "DATACORE_WORKER_BRIDGE_TOKEN"],
      executorId: "exec-host-bridge",
      maxParallelism: 1,
      mcpToolBundles: ["implementation_worker"],
      mode: "cli",
      retryBudget: 1,
      sessionPolicy: "new_session",
      targetAgent: "worker-1",
      timeoutSeconds: 10,
    };
    const calls = {
      execute: 0,
      recordEscalated: 0,
      releaseClaim: 0,
      updateTask: [] as Array<Parameters<TaskClaimer["updateTask"]>[0]>,
    };

    const claimer = {
      claimTask: async () => ({
        lease,
        outcome: "claimed" as const,
      }),
      getTaskTeamState: async () => teamState,
      releaseClaim: async () => {
        calls.releaseClaim += 1;
      },
      updateTask: async (input: Parameters<TaskClaimer["updateTask"]>[0]) => {
        calls.updateTask.push(input);
        return {} as Awaited<ReturnType<TaskClaimer["updateTask"]>>;
      },
    } as unknown as TaskClaimer;

    const service = new CoordinatorService(
      claimer,
      { routeTask: () => profile } as unknown as TaskRouter,
      new Map([
        [
          profile.executorId,
          {
            execute: async () => {
              calls.execute += 1;
              return {
                completedAt: "2026-04-30T00:00:01.000Z",
                durationMs: 1000,
                exitCode: 0,
                executorId: profile.executorId,
                startedAt: now,
                stderr: "",
                stdout: "",
                targetAgent: profile.targetAgent,
                taskId: task.task_id,
                timedOut: false,
              };
            },
          } as unknown as CliExecutor,
        ],
      ]),
      {
        recordDispatched: async () => {},
        observeExecutionResult: async () => ({ outcome: "succeeded" as const }),
        recordEscalated: async () => {
          calls.recordEscalated += 1;
        },
      } as unknown as TaskExecutionObserver,
      {
        readTaskRetryState: async () => ({
          escalated: false,
          failureCount: 0,
        }),
      } as unknown as TaskRetryStateReader,
      { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      {
        claimLeaseSeconds: 30,
        projectWorkspaces: {
          "datacore-platform": "/Users/example/Developer/datacore-platform",
        },
      },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    // The host-worker bridge owns workspace resolution: it carries its own project workspace map
    // (absolute host paths the control plane cannot hold) and fails closed at dispatch when a
    // project is unmapped. A missing control-plane mapping is therefore no longer fatal here -- it
    // is delegated to the bridge, so dispatch reaches the executor instead of escalating.
    expect(calls.execute).toBe(1);
    expect(calls.recordEscalated).toBe(0);
    expect(
      calls.updateTask.some(
        (update) => update?.context?.escalation_reason === "project_workspace_mapping_missing",
      ),
    ).toBe(false);
  });

  test("blocks host-bridge dispatch when selected worker is missing from Runtime eligibility", async () => {
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      assigned_to: "worker-1",
      created_at: now,
      event_count: 1,
      events: [],
      phase: "implementation",
      project: "project-1",
      status: "assigned",
      summary: "Dispatch only with verifiable launcher presence",
      task_id: "task-1",
      updated_at: now,
    };
    const lease: RuntimeTaskClaim = {
      claimedAt: now,
      claimantAgentId: "coordinator-1",
      expiresAt: "2026-04-30T00:00:30.000Z",
      leaseId: "lease-1",
      project: task.project,
      taskId: task.task_id,
      workKind: "task",
    };
    const profile: CliExecutorProfile = {
      command: ["/bin/sh", "/opt/datacore-platform/deploy/workers/ai-team/dispatch-via-host-bridge.sh"],
      envAllowlist: ["DATACORE_WORKER_BRIDGE_URL", "DATACORE_WORKER_BRIDGE_TOKEN"],
      executorId: "exec-host-bridge",
      maxParallelism: 1,
      mcpToolBundles: ["implementation_worker"],
      mode: "cli",
      retryBudget: 1,
      sessionPolicy: "new_session",
      targetAgent: "worker-1",
      timeoutSeconds: 10,
    };
    const calls = {
      execute: 0,
      releaseClaim: 0,
      updateTask: [] as Array<Parameters<TaskClaimer["updateTask"]>[0]>,
    };

    const claimer = {
      claimTask: async () => ({
        lease,
        outcome: "claimed" as const,
      }),
      getTaskTeamState: async () => ({
        currentAssignedTo: "worker-1",
        eligibleWorkers: [],
        lifecycleReadiness: {
          blockers: [],
          ready: true,
          summary: "ready",
        },
        phase: "implementation",
        project: task.project,
        status: task.status,
        summary: task.summary,
        taskId: task.task_id,
        wakeReadiness: {
          reason: "ready",
          state: "ready",
        },
      }) satisfies RuntimeTaskTeamState,
      releaseClaim: async () => {
        calls.releaseClaim += 1;
      },
      updateTask: async (input: Parameters<TaskClaimer["updateTask"]>[0]) => {
        calls.updateTask.push(input);
        return {} as Awaited<ReturnType<TaskClaimer["updateTask"]>>;
      },
    } as unknown as TaskClaimer;

    const service = new CoordinatorService(
      claimer,
      { routeTask: () => profile } as unknown as TaskRouter,
      new Map([
        [
          profile.executorId,
          {
            execute: async () => {
              calls.execute += 1;
              throw new Error("executor should not run without launcher eligibility");
            },
          } as unknown as CliExecutor,
        ],
      ]),
      { recordEscalated: async () => undefined } as unknown as TaskExecutionObserver,
      {
        readTaskRetryState: async () => ({
          escalated: false,
          failureCount: 0,
        }),
      } as unknown as TaskRetryStateReader,
      { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
      {} as WorkerSessionCloser,
      {
        claimLeaseSeconds: 30,
      },
    );

    await expect(service.handleTask(task)).resolves.toBeUndefined();

    expect(calls.updateTask[0]?.context?.escalation_reason).toBe("worker_launcher_not_live");
    expect(calls.releaseClaim).toBe(1);
    expect(calls.execute).toBe(0);
  });

  describe("unassigned work whose default worker is not live", () => {
    // azure-smoke-e2e-loop-3-review (2026-09-23): the auto-created review was
    // unassigned, routed to the catalog default claude-review@opus -- not
    // deployed on dcp2 -- and escalated worker_launcher_not_live while a codex
    // reviewer was live and eligible.
    const now = "2026-09-23T00:00:00.000Z";
    const hostBridgeProfile = (executorId: string, targetAgent: string): CliExecutorProfile => ({
      command: ["/bin/sh", "/opt/datacore-platform/deploy/workers/ai-team/dispatch-via-host-bridge.sh"],
      envAllowlist: ["DATACORE_WORKER_BRIDGE_URL", "DATACORE_WORKER_BRIDGE_TOKEN"],
      executorId,
      maxParallelism: 1,
      mcpToolBundles: ["review_worker"],
      mode: "cli",
      retryBudget: 1,
      sessionPolicy: "new_session",
      targetAgent,
      timeoutSeconds: 10,
    });
    const defaultReviewer = hostBridgeProfile("claude-review-opus", "claude-review@opus");
    const liveReviewer = hostBridgeProfile("codex-review-gpt-6-sol", "codex-review@gpt-6-sol");
    // Route like TaskRouter: an assignee selects its own profile, otherwise the default.
    const router = {
      routeTask: (routed: { readonly assignedTo?: string }) => {
        if (routed.assignedTo === liveReviewer.targetAgent) return liveReviewer;
        if (routed.assignedTo === undefined || routed.assignedTo === defaultReviewer.targetAgent) return defaultReviewer;
        throw new Error(`no profile for ${routed.assignedTo}`);
      },
    } as unknown as TaskRouter;

    function reviewTask(assignedTo?: string): RuntimeTask {
      return {
        ...(assignedTo ? { assigned_to: assignedTo } : {}),
        created_at: now,
        event_count: 1,
        events: [],
        phase: "review",
        project: "azure-smoke",
        review_for: "impl-1",
        status: assignedTo ? "assigned" : "created",
        summary: "Review impl-1",
        task_id: "impl-1-review",
        updated_at: now,
      } as RuntimeTask;
    }

    function serviceFor(task: RuntimeTask) {
      const updates: Array<Parameters<TaskClaimer["updateTask"]>[0]> = [];
      const claimer = {
        claimTask: async () => ({
          lease: {
            claimedAt: now,
            claimantAgentId: "dcp2-coordinator",
            expiresAt: "2026-09-23T00:05:00.000Z",
            leaseId: "lease-1",
            project: task.project,
            taskId: task.task_id,
            workKind: "task",
          },
          outcome: "claimed" as const,
        }),
        getTaskTeamState: async () => ({
          eligibleWorkers: [
            { agentId: "claude-review@opus", live: false, livenessReason: "no presence" },
            { agentId: "codex-review@gpt-6-sol", live: true },
          ],
          lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
          phase: "review",
          project: task.project,
          status: task.status,
          summary: task.summary,
          taskId: task.task_id,
          wakeReadiness: { reason: "ready", state: "ready" },
        }) as unknown as RuntimeTaskTeamState,
        releaseClaim: async () => undefined,
        updateTask: async (input: Parameters<TaskClaimer["updateTask"]>[0]) => {
          updates.push(input);
          return {} as Awaited<ReturnType<TaskClaimer["updateTask"]>>;
        },
      } as unknown as TaskClaimer;
      // Both executors registered, each recording that dispatch reached it and
      // then stopping; the test reads which one routing actually selected.
      const executed: string[] = [];
      const stoppingExecutor = (id: string) => ({
        execute: async () => {
          executed.push(id);
          throw new Error("test stops at execute");
        },
      }) as unknown as CliExecutor;
      const service = new CoordinatorService(
        claimer,
        router,
        new Map([
          [defaultReviewer.executorId, stoppingExecutor(defaultReviewer.executorId)],
          [liveReviewer.executorId, stoppingExecutor(liveReviewer.executorId)],
        ]),
        {
          observeDispatchError: async () => ({ failureClass: "dispatch_error", outcome: "failed" as const }),
          recordDispatched: async () => undefined,
          recordEscalated: async () => undefined,
        } as unknown as TaskExecutionObserver,
        { readTaskRetryState: async () => ({ escalated: false, failureCount: 0 }) } as unknown as TaskRetryStateReader,
        { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
        {} as WorkerSessionCloser,
        { claimLeaseSeconds: 30 },
      );
      return { executed, service, updates };
    }

    test("routes to a live eligible worker instead of the dead default", async () => {
      const task = reviewTask();
      const { executed, service, updates } = serviceFor(task);

      await service.handleTask(task);

      expect(executed).toEqual([liveReviewer.executorId]);
      expect(updates.map((update) => update.context?.escalation_reason)).not.toContain("worker_launcher_not_live");
    });

    test("never overrides an explicit assignee", async () => {
      const task = reviewTask("claude-review@opus");
      const { executed, service, updates } = serviceFor(task);

      await service.handleTask(task);

      expect(executed).toEqual([]);
      expect(updates[0]?.context?.escalation_reason).toBe("worker_launcher_not_live");
    });
  });

  test("threads warm_start brief_event_id into observer and executor (ADR 0022 Phase B)", async () => {
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      assigned_to: "worker-1",
      created_at: now,
      event_count: 1,
      events: [],
      phase: "implementation",
      project: "project-1",
      status: "assigned",
      summary: "Phase B happy path",
      task_id: "task-brief-1",
      updated_at: now,
    };
    const lease: RuntimeTaskClaim = {
      claimedAt: now,
      claimantAgentId: "coordinator-1",
      expiresAt: "2026-04-30T00:00:30.000Z",
      leaseId: "lease-1",
      project: task.project,
      taskId: task.task_id,
      workKind: "task",
    };
    const teamState: RuntimeTaskTeamState = {
      eligibleWorkers: [],
      lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
      phase: "implementation",
      project: task.project,
      status: task.status,
      summary: task.summary,
      taskId: task.task_id,
      wakeReadiness: { reason: "ready", state: "ready" },
    };
    const profile: CliExecutorProfile = {
      command: ["echo", "noop"],
      envAllowlist: [],
      executorId: "exec-test",
      maxParallelism: 1,
      mcpToolBundles: ["implementation_worker"],
      mode: "cli",
      retryBudget: 1,
      sessionPolicy: "new_session",
      targetAgent: "worker-1",
      timeoutSeconds: 10,
    };
    const briefEventId = "019f1234-0000-7000-8000-000000000abc";
    const warmStartCalls: Array<Parameters<TaskClaimer["warmStart"]>[0]> = [];
    const executeCalls: Array<{
      readonly options: { readonly taskBriefEventId?: string } | undefined;
    }> = [];
    let recordedTaskBriefEventId: string | undefined;
    const releaseClaim = { count: 0 };

    const claimer = {
      claimTask: async () => ({ lease, outcome: "claimed" as const }),
      getTaskTeamState: async () => teamState,
      releaseClaim: async () => {
        releaseClaim.count += 1;
      },
      updateTask: async () => ({}) as Awaited<ReturnType<TaskClaimer["updateTask"]>>,
      warmStart: async (input: Parameters<TaskClaimer["warmStart"]>[0]) => {
        warmStartCalls.push(input);
        return {
          agent: input.agent,
          assembled_at: now,
          preamble: "preamble",
          project: task.project,
          task_brief: {
            assembled_at: now,
            brief_event_id: briefEventId,
            project: task.project,
            summary: task.summary,
            task_id: task.task_id,
          },
        };
      },
    } as unknown as TaskClaimer;
    const router = { routeTask: () => profile } as unknown as TaskRouter;
    const executor = {
      execute: async (
        _task: RuntimeTask,
        _session: unknown,
        options?: { readonly taskBriefEventId?: string },
      ) => {
        executeCalls.push({ options });
        return {
          completedAt: "2026-04-30T00:00:01.000Z",
          durationMs: 1000,
          exitCode: 0,
          executorId: profile.executorId,
          startedAt: now,
          stderr: "",
          stdout: "done",
          targetAgent: profile.targetAgent,
          taskId: task.task_id,
          timedOut: false,
        } satisfies ExecutorResult;
      },
    } as unknown as CliExecutor;
    const observer = {
      observeExecutionResult: async () => ({ outcome: "succeeded" as const }),
      recordDispatched: async (input: { readonly taskBriefEventId?: string }) => {
        recordedTaskBriefEventId = input.taskBriefEventId;
      },
    } as unknown as TaskExecutionObserver;

    const service = new CoordinatorService(
      claimer,
      router,
      new Map([[profile.executorId, executor]]),
      observer,
      {
        readTaskRetryState: async () => ({ escalated: false, failureCount: 0 }),
      } as unknown as TaskRetryStateReader,
      { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
      { closeAfterNewSessionDispatch: async () => {} } as unknown as WorkerSessionCloser,
      { claimLeaseSeconds: 30 },
    );

    await service.handleTask(task);

    // warm_start was called with the dispatch target identity, not the
    // coordinator's own identity — workers need a brief assembled for
    // the agent that will actually run the task.
    expect(warmStartCalls).toHaveLength(1);
    expect(warmStartCalls[0]).toEqual({
      agent: profile.targetAgent,
      project: task.project,
      taskId: task.task_id,
    });

    // brief_event_id flows into the audit event (via observer) ...
    expect(recordedTaskBriefEventId).toBe(briefEventId);
    // ... and into the worker process env (via executor.execute opts).
    expect(executeCalls).toHaveLength(1);
    expect(executeCalls[0]?.options?.taskBriefEventId).toBe(briefEventId);
    // Lease release is unrelated to Phase B's threading guarantee; the
    // dispatch path leaves successful claims to lease expiry rather
    // than eagerly releasing, so we only assert it stays consistent
    // with the existing dispatch contract (no double-release).
    expect(releaseClaim.count).toBeLessThanOrEqual(1);
  });

  test("dispatch proceeds without brief_event_id when warm_start fails (ADR 0022 Phase B safety)", async () => {
    const now = "2026-04-30T00:00:00.000Z";
    const task: RuntimeTask = {
      assigned_to: "worker-1",
      created_at: now,
      event_count: 1,
      events: [],
      phase: "implementation",
      project: "project-1",
      status: "assigned",
      summary: "Phase B failure safety",
      task_id: "task-brief-2",
      updated_at: now,
    };
    const lease: RuntimeTaskClaim = {
      claimedAt: now,
      claimantAgentId: "coordinator-1",
      expiresAt: "2026-04-30T00:00:30.000Z",
      leaseId: "lease-1",
      project: task.project,
      taskId: task.task_id,
      workKind: "task",
    };
    const teamState: RuntimeTaskTeamState = {
      eligibleWorkers: [],
      lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
      phase: "implementation",
      project: task.project,
      status: task.status,
      summary: task.summary,
      taskId: task.task_id,
      wakeReadiness: { reason: "ready", state: "ready" },
    };
    const profile: CliExecutorProfile = {
      command: ["echo", "noop"],
      envAllowlist: [],
      executorId: "exec-test",
      maxParallelism: 1,
      mcpToolBundles: ["implementation_worker"],
      mode: "cli",
      retryBudget: 1,
      sessionPolicy: "new_session",
      targetAgent: "worker-1",
      timeoutSeconds: 10,
    };
    let recordedTaskBriefEventId: string | undefined = "should be overwritten to undefined";
    const executeCalls: Array<{
      readonly options: { readonly taskBriefEventId?: string } | undefined;
    }> = [];

    const claimer = {
      claimTask: async () => ({ lease, outcome: "claimed" as const }),
      getTaskTeamState: async () => teamState,
      releaseClaim: async () => {},
      updateTask: async () => ({}) as Awaited<ReturnType<TaskClaimer["updateTask"]>>,
      warmStart: async () => {
        throw new Error("runtime warm_start unavailable");
      },
    } as unknown as TaskClaimer;
    const router = { routeTask: () => profile } as unknown as TaskRouter;
    const executor = {
      execute: async (
        _task: RuntimeTask,
        _session: unknown,
        options?: { readonly taskBriefEventId?: string },
      ) => {
        executeCalls.push({ options });
        return {
          completedAt: "2026-04-30T00:00:01.000Z",
          durationMs: 1000,
          exitCode: 0,
          executorId: profile.executorId,
          startedAt: now,
          stderr: "",
          stdout: "done",
          targetAgent: profile.targetAgent,
          taskId: task.task_id,
          timedOut: false,
        } satisfies ExecutorResult;
      },
    } as unknown as CliExecutor;
    const observer = {
      observeExecutionResult: async () => ({ outcome: "succeeded" as const }),
      recordDispatched: async (input: { readonly taskBriefEventId?: string }) => {
        recordedTaskBriefEventId = input.taskBriefEventId;
      },
    } as unknown as TaskExecutionObserver;

    const service = new CoordinatorService(
      claimer,
      router,
      new Map([[profile.executorId, executor]]),
      observer,
      {
        readTaskRetryState: async () => ({ escalated: false, failureCount: 0 }),
      } as unknown as TaskRetryStateReader,
      { select: async () => ({ mode: "new_session" as const }) } as unknown as WorkerSessionSelector,
      { closeAfterNewSessionDispatch: async () => {} } as unknown as WorkerSessionCloser,
      { claimLeaseSeconds: 30 },
    );

    await service.handleTask(task);

    expect(recordedTaskBriefEventId).toBeUndefined();
    expect(executeCalls).toHaveLength(1);
    expect(executeCalls[0]?.options?.taskBriefEventId).toBeUndefined();
  });
});
