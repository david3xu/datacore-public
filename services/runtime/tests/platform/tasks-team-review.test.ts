// Tests task team-state projections and review lifecycle transitions.
import { describe, expect, test } from "bun:test";
import type { EventContext } from "../../src/platform/events/envelope.ts";
import {
  DEFAULT_PROJECT,
  appendLegacyReviewVerdict,
  createServices,
  createWorkersService,
  createWorkersServiceWithRawPresence,
  expectDatacoreError,
} from "./tasks-lifecycle-fixtures.ts";

describe("task team state and review lifecycle", () => {
test("team state surfaces eligible review workers, latest action, and current lease", async () => {
    const { storage, tasks } = createServices();
    const implementationTaskId = "impl-task";
    const reviewTaskId = "review-task";
    const workerBundle = createWorkersService(
      {
        workers: [
          {
            agent_id: "codex-worker@gpt-6-luna",
            cli: "codex",
            model_alias: "gpt-6-luna",
            phases: ["implementation", "rework"],
          },
          {
            agent_id: "codex-review@gpt-6.1-sol",
            cli: "codex",
            model_alias: "gpt-6.1-sol",
            phases: ["review"],
          },
        ],
      },
      {
        contract: "launcher_session_best_effort_v1",
        workers: [
          {
            agent_id: "codex-review@gpt-6.1-sol",
            cli: "codex",
            launcher: "codex",
            live_session_started_at: "2026-04-30T10:00:00Z",
            model_alias: "gpt-6.1-sol",
          },
        ],
      },
    );

    try {
      await tasks.startTask({
        assignedTo: "codex-worker@gpt-6-luna",
        context: {
          decision_ref: "ADR-impl-task",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Implement the slice",
        taskId: implementationTaskId,
      });

      await tasks.startTask({
        assignedTo: "codex-review@gpt-6.1-sol",
        context: {
          phase: "review",
          review_for: implementationTaskId,
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Review the slice",
        taskId: reviewTaskId,
      });

      await tasks.requestTaskAction({
        action: "continue",
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        taskId: reviewTaskId,
      });

      storage.activeLease = {
        claimedAt: "2026-04-30T10:05:00Z",
        claimantAgentId: "coordinator-main",
        expiresAt: "2026-04-30T10:10:00Z",
        leaseId: "123e4567-e89b-12d3-a456-426614174000",
        project: DEFAULT_PROJECT,
        taskId: reviewTaskId,
        taskType: "review",
      };

      const state = await tasks.getTaskTeamState(
        {
          project: DEFAULT_PROJECT,
          taskId: reviewTaskId,
        },
        workerBundle.workers,
      );

      expect(state.currentAssignedTo).toBe("codex-review@gpt-6.1-sol");
      expect(state.eligibleWorkers.map((worker) => worker.agentId)).toEqual([
        "codex-review@gpt-6.1-sol",
      ]);
      expect(state.eligibleWorkers[0]).toEqual(
        expect.objectContaining({
          live: true,
          livenessState: "launcher_hint",
          livenessReason:
            "Launcher presence is active, but no heartbeat has been reported by this presence contract.",
        }),
      );
      expect(state.latestActionRequest).toEqual(
        expect.objectContaining({
          action: "continue",
          source: "claude-desktop",
        }),
      );
      expect(state.lease).toEqual(
        expect.objectContaining({
          claimantAgentId: "coordinator-main",
          leaseId: "123e4567-e89b-12d3-a456-426614174000",
        }),
      );
      expect(state.lifecycleReadiness).toEqual({
        blockers: [
          {
            category: "missing_review_verdict",
            reason:
              "Review cannot advance until an explicit Runtime review verdict is recorded.",
            relatedTaskId: implementationTaskId,
          },
        ],
        ready: false,
        summary: "Review cannot advance until an explicit Runtime review verdict is recorded.",
      });
      expect(state.wakeReadiness).toEqual({
        reason: "Task is currently leased by coordinator-main until 2026-04-30T10:10:00Z.",
        state: "leased",
      });
    } finally {
      workerBundle.cleanup();
    }
  });

  test("review actions cannot be requested after an implementation task enters close", async () => {
    const { tasks } = createServices();
    const taskId = "task-review-request-after-close";

    await tasks.startTask({
      context: { phase: "close" } satisfies EventContext,
      source: "claude-desktop",
      summary: "Close task after approved review",
      taskId,
    });

    await expectDatacoreError(
      tasks.requestTaskAction({
        action: "review",
        project: DEFAULT_PROJECT,
        source: "agy@gemini-3.8-flash-high",
        taskId,
      }),
      {
        status: 422,
        message: "Review can only be requested for completed implementation or rework tasks.",
      },
    );
  });

  test("team state distinguishes an unreadable presence file from an idle fleet", async () => {
    // The Round 5 symptom was a briefing reporting every eligible worker as
    // not_live. buildWorkersMap seeds each registry worker live:false/not_live and
    // only then overlays presence, so ANY presence load failure produces exactly
    // that shape -- indistinguishable from a genuinely idle fleet, because
    // listEligibleWorkers used to discard loadPresence's status and error.
    //
    // Unparseable presence, i.e. status "invalid".
    const { tasks } = createServices();
    const invalidBundle = createWorkersServiceWithRawPresence(
      {
        workers: [
          {
            agent_id: "codex-worker@gpt-6-luna",
            cli: "codex",
            model_alias: "gpt-6-luna",
            phases: ["implementation"],
          },
        ],
      },
      "{ this is not valid json",
    );

    try {
      const taskId = "impl-unreadable-presence";
      await tasks.startTask({
        assignedTo: "codex-worker@gpt-6-luna",
        context: {
          decision_ref: "ADR-impl-unreadable-presence",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Implement while presence is unreadable",
        taskId,
      });

      const state = await tasks.getTaskTeamState(
        { project: DEFAULT_PROJECT, taskId },
        invalidBundle.workers,
      );

      // The worker still looks not_live -- that part is unavoidable, because the
      // overlay never ran.
      expect(state.eligibleWorkers).toHaveLength(1);
      expect(state.eligibleWorkers[0]?.live).toBe(false);
      expect(state.eligibleWorkers[0]?.livenessState).toBe("not_live");

      // But the caller can now tell WHY, instead of reading it as authoritative.
      expect(state.workerPresenceSource.status).toBe("invalid");
      expect(state.workerPresenceSource.error).toBeDefined();
    } finally {
      invalidBundle.cleanup();
    }
  });

  test("team state reports loaded presence provenance when the fleet is genuinely idle", async () => {
    // The contrast case that makes the field meaningful: presence loaded fine and
    // simply records no live workers. Same not_live workers, different provenance,
    // so "nothing is live" and "liveness is unknown" are no longer the same
    // response.
    const { tasks } = createServices();
    const idleBundle = createWorkersService(
      {
        workers: [
          {
            agent_id: "codex-worker@gpt-6-luna",
            cli: "codex",
            model_alias: "gpt-6-luna",
            phases: ["implementation"],
          },
        ],
      },
      { contract: "launcher_session_heartbeat_v1", workers: [] },
    );

    try {
      const taskId = "impl-idle-fleet";
      await tasks.startTask({
        assignedTo: "codex-worker@gpt-6-luna",
        context: {
          decision_ref: "ADR-impl-idle-fleet",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Implement with an idle fleet",
        taskId,
      });

      const state = await tasks.getTaskTeamState(
        { project: DEFAULT_PROJECT, taskId },
        idleBundle.workers,
      );

      expect(state.eligibleWorkers[0]?.livenessState).toBe("not_live");
      expect(state.workerPresenceSource.status).toBe("loaded");
      expect(state.workerPresenceSource.error).toBeUndefined();
    } finally {
      idleBundle.cleanup();
    }
  });

  test("team state surfaces stale heartbeat liveness without hiding registered eligibility", async () => {
    const { tasks } = createServices();
    const taskId = "impl-stale-worker-heartbeat";
    const workerBundle = createWorkersService(
      {
        workers: [
          {
            agent_id: "codex-worker@gpt-6-luna",
            cli: "codex",
            model_alias: "gpt-6-luna",
            phases: ["implementation"],
          },
        ],
      },
      {
        contract: "launcher_session_heartbeat_v1",
        workers: [
          {
            agent_id: "codex-worker@gpt-6-luna",
            cli: "codex",
            last_heartbeat_at: "2000-01-01T00:00:00Z",
            launcher: "codex",
            live_session_started_at: "2000-01-01T00:00:00Z",
            model_alias: "gpt-6-luna",
            stale_after_seconds: 1,
          },
        ],
      },
    );

    try {
      await tasks.startTask({
        assignedTo: "codex-worker@gpt-6-luna",
        context: {
          decision_ref: "ADR-impl-stale-worker-heartbeat",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Implement with stale worker heartbeat",
        taskId,
      });

      const state = await tasks.getTaskTeamState(
        {
          project: DEFAULT_PROJECT,
          taskId,
        },
        workerBundle.workers,
      );

      expect(state.eligibleWorkers).toEqual([
        expect.objectContaining({
          agentId: "codex-worker@gpt-6-luna",
          lastHeartbeatAt: "2000-01-01T00:00:00.000Z",
          live: false,
          livenessState: "heartbeat_stale",
          staleAfterSeconds: 1,
        }),
      ]);
      expect(state.wakeReadiness).toEqual({
        reason: "1 eligible worker matches the current lifecycle state.",
        state: "ready",
      });
    } finally {
      workerBundle.cleanup();
    }
  });

  test("team state surfaces invalid heartbeat liveness as not live", async () => {
    const { tasks } = createServices();
    const taskId = "impl-invalid-worker-heartbeat";
    const workerBundle = createWorkersService(
      {
        workers: [
          {
            agent_id: "codex-worker@gpt-6-luna",
            cli: "codex",
            model_alias: "gpt-6-luna",
            phases: ["implementation"],
          },
        ],
      },
      {
        contract: "launcher_session_heartbeat_v1",
        workers: [
          {
            agent_id: "codex-worker@gpt-6-luna",
            cli: "codex",
            last_heartbeat_at: "not-a-date",
            launcher: "codex",
            live_session_started_at: "2000-01-01T00:00:00Z",
            model_alias: "gpt-6-luna",
            stale_after_seconds: 120,
          },
        ],
      },
    );

    try {
      await tasks.startTask({
        assignedTo: "codex-worker@gpt-6-luna",
        context: {
          decision_ref: "ADR-impl-invalid-worker-heartbeat",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Implement with invalid worker heartbeat",
        taskId,
      });

      const state = await tasks.getTaskTeamState(
        {
          project: DEFAULT_PROJECT,
          taskId,
        },
        workerBundle.workers,
      );

      expect(state.eligibleWorkers).toEqual([
        expect.objectContaining({
          agentId: "codex-worker@gpt-6-luna",
          live: false,
          livenessState: "heartbeat_invalid",
          livenessReason: "Launcher presence reported an invalid heartbeat timestamp.",
          staleAfterSeconds: 120,
        }),
      ]);
    } finally {
      workerBundle.cleanup();
    }
  });

  test("team state explains when review would self-target the reviewed assignee", async () => {
    const { tasks } = createServices();
    const implementationTaskId = "impl-self-review";
    const reviewTaskId = "review-self-review";
    const workerBundle = createWorkersService(
      {
        workers: [
          {
            agent_id: "codex-worker@gpt-6-luna",
            cli: "codex",
            model_alias: "gpt-6-luna",
            phases: ["implementation", "review"],
          },
        ],
      },
      {
        contract: "launcher_session_best_effort_v1",
        workers: [],
      },
    );

    try {
      await tasks.startTask({
        assignedTo: "codex-worker@gpt-6-luna",
        context: {
          decision_ref: "ADR-impl-self-review",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Implement the change",
        taskId: implementationTaskId,
      });

      await tasks.startTask({
        assignedTo: "codex-worker@gpt-6-luna",
        context: {
          phase: "review",
          review_for: implementationTaskId,
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Review the same change",
        taskId: reviewTaskId,
      });

      const state = await tasks.getTaskTeamState(
        {
          project: DEFAULT_PROJECT,
          taskId: reviewTaskId,
        },
        workerBundle.workers,
      );

      expect(state.eligibleWorkers).toHaveLength(0);
      expect(state.lifecycleReadiness).toEqual({
        blockers: [
          {
            category: "missing_review_verdict",
            reason:
              "Review cannot advance until an explicit Runtime review verdict is recorded.",
            relatedTaskId: implementationTaskId,
          },
          {
            category: "no_eligible_worker",
            reason:
              'Review phase cannot target the same assignee as the reviewed task (codex-worker@gpt-6-luna).',
          },
        ],
        ready: false,
        summary: "Review cannot advance until an explicit Runtime review verdict is recorded.",
      });
      expect(state.wakeReadiness).toEqual({
        blockedAgentId: "codex-worker@gpt-6-luna",
        reason:
          "Review phase cannot target the same assignee as the reviewed task (codex-worker@gpt-6-luna).",
        state: "no_eligible_worker",
      });
    } finally {
      workerBundle.cleanup();
    }
  });

  test("team state explains when the assigned worker does not support the task phase", async () => {
    const { tasks } = createServices();
    const taskId = "impl-phase-mismatch";
    const workerBundle = createWorkersService(
      {
        workers: [
          {
            agent_id: "reviewer-only",
            cli: "copilot-review",
            phases: ["review"],
          },
        ],
      },
      {
        contract: "launcher_session_best_effort_v1",
        workers: [],
      },
    );

    try {
      await tasks.startTask({
        assignedTo: "reviewer-only",
        context: {
          decision_ref: "ADR-phase-mismatch",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Assigned worker cannot implement",
        taskId,
      });

      const state = await tasks.getTaskTeamState(
        {
          project: DEFAULT_PROJECT,
          taskId,
        },
        workerBundle.workers,
      );

      expect(state.eligibleWorkers).toHaveLength(0);
      expect(state.lifecycleReadiness).toEqual({
        blockers: [
          {
            category: "no_eligible_worker",
            reason: 'Assigned worker "reviewer-only" does not advertise support for phase "implementation".',
          },
        ],
        ready: false,
        summary: 'Assigned worker "reviewer-only" does not advertise support for phase "implementation".',
      });
      expect(state.wakeReadiness).toEqual({
        reason: 'Assigned worker "reviewer-only" does not advertise support for phase "implementation".',
        state: "no_eligible_worker",
      });
    } finally {
      workerBundle.cleanup();
    }
  });

  test("review verdicts are replayed on task views and team state", async () => {
    const { tasks } = createServices();
    const implementationTaskId = "impl-reviewed";
    const reviewTaskId = "review-reviewed";
    const workerBundle = createWorkersService(
      {
        workers: [
          {
            agent_id: "codex-review@gpt-6.1-sol",
            cli: "codex",
            model_alias: "gpt-6.1-sol",
            phases: ["review"],
          },
        ],
      },
      {
        contract: "launcher_session_best_effort_v1",
        workers: [],
      },
    );

    try {
      await tasks.startTask({
        context: {
          decision_ref: "ADR-reviewed",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Implement with review follow-up",
        taskId: implementationTaskId,
      });

      await tasks.startTask({
        assignedTo: "codex-review@gpt-6.1-sol",
        context: {
          phase: "review",
          review_for: implementationTaskId,
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Review the implementation",
        taskId: reviewTaskId,
      });

      const verdict = await tasks.recordTaskReviewVerdict({
        content: "Retry logic is still missing coverage.",
        evidence: ["review_note", "diff_link"],
        source: "codex-review@gpt-6.1-sol",
        taskId: reviewTaskId,
        verdict: "rework_requested",
      });

      expect(verdict.acceptedVerdict).toBe("rework_requested");
      expect(verdict.reviewFor).toBe(implementationTaskId);
      expect(verdict.event.type).toBe("task_review_verdict");
      expect(verdict.terminalStatus).toBe("completed");
      expect(verdict.terminalEvent?.type).toBe("task_complete");
      expect(verdict.terminalEvent?.context?.metadata).toEqual({
        reconciliation_kind: "review_verdict_atomic_terminal_state",
        review_verdict: "rework_requested",
        review_verdict_event_id: verdict.event.eventId,
      });

      const listed = await tasks.listTasks({
        status: "all",
        taskId: reviewTaskId,
      });
      expect(listed.tasks).toHaveLength(1);
      expect(listed.tasks[0]?.status).toBe("completed");
      expect(listed.tasks[0]?.latestReviewVerdict).toEqual({
        content: "Retry logic is still missing coverage.",
        evidence: ["review_note", "diff_link"],
        eventId: verdict.event.eventId,
        source: "codex-review@gpt-6.1-sol",
        timestamp: verdict.event.timestamp,
        verdict: "rework_requested",
      });

      const state = await tasks.getTaskTeamState(
        {
          project: DEFAULT_PROJECT,
          taskId: reviewTaskId,
        },
        workerBundle.workers,
      );
      expect(state.latestReviewVerdict).toEqual({
        content: "Retry logic is still missing coverage.",
        evidence: ["review_note", "diff_link"],
        eventId: verdict.event.eventId,
        source: "codex-review@gpt-6.1-sol",
        timestamp: verdict.event.timestamp,
        verdict: "rework_requested",
      });
      expect(state.status).toBe("completed");
      expect(state.lifecycleReadiness).toEqual({
        blockers: [],
        ready: true,
        summary: "Review can proceed from the current Runtime state.",
      });
    } finally {
      workerBundle.cleanup();
    }
  });

  test("reconcileReviewTask completes an active review task with an approved verdict", async () => {
    const { storage, tasks } = createServices();
    const implementationTaskId = "impl-reconcile-approved";
    const reviewTaskId = "review-reconcile-approved";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-reconcile-approved",
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-desktop",
      summary: "Implementation under review",
      taskId: implementationTaskId,
    });
    await tasks.startTask({
      context: {
        phase: "review",
        review_for: implementationTaskId,
      } satisfies EventContext,
      source: "claude-desktop",
      status: "in_progress",
      summary: "Review implementation",
      taskId: reviewTaskId,
    });
    const verdict = appendLegacyReviewVerdict(storage, {
      content: "Approved after evidence review.",
      evidence: ["review_report_path", "math_audit_passed"],
      reviewFor: implementationTaskId,
      source: "reviewer",
      taskId: reviewTaskId,
      verdict: "approved",
    });

    const reconciled = await tasks.reconcileReviewTask({
      source: "lifecycle-operator",
      taskId: reviewTaskId,
    });

    expect(reconciled.action).toBe("completed");
    expect(reconciled.reason).toBe("review_verdict_reconciled_to_completion");
    expect(reconciled.statusBefore).toBe("in_progress");
    expect(reconciled.statusAfter).toBe("completed");
    expect(reconciled.latestReviewVerdict?.eventId).toBe(verdict.eventId);
    expect(reconciled.event?.type).toBe("task_complete");
    expect(reconciled.event?.context?.metadata).toEqual({
      reconciliation_kind: "review_verdict_terminal_state",
      review_verdict: "approved",
      review_verdict_event_id: verdict.eventId,
    });

    const listed = await tasks.listTasks({ status: "all", taskId: reviewTaskId });
    expect(listed.tasks[0]?.status).toBe("completed");

    const repeated = await tasks.reconcileReviewTask({
      source: "lifecycle-operator",
      taskId: reviewTaskId,
    });
    expect(repeated).toMatchObject({
      action: "skipped",
      reason: "task_already_terminal",
      statusAfter: "completed",
      statusBefore: "completed",
    });
    expect(repeated.event).toBeUndefined();
  });

  test("reconcileReviewTask completes an active review task with a rework verdict", async () => {
    const { storage, tasks } = createServices();
    const implementationTaskId = "impl-reconcile-rework";
    const reviewTaskId = "review-reconcile-rework";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-reconcile-rework",
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-desktop",
      summary: "Implementation requiring review",
      taskId: implementationTaskId,
    });
    await tasks.startTask({
      context: {
        phase: "review",
        review_for: implementationTaskId,
      } satisfies EventContext,
      source: "claude-desktop",
      status: "in_progress",
      summary: "Review implementation for rework",
      taskId: reviewTaskId,
    });
    appendLegacyReviewVerdict(storage, {
      content: "Rework requested with line-specific findings.",
      evidence: ["review_findings"],
      reviewFor: implementationTaskId,
      source: "reviewer",
      taskId: reviewTaskId,
      verdict: "rework_requested",
    });

    const reconciled = await tasks.reconcileReviewTask({
      source: "lifecycle-operator",
      taskId: reviewTaskId,
    });

    expect(reconciled.action).toBe("completed");
    expect(reconciled.statusAfter).toBe("completed");
    expect(reconciled.event?.type).toBe("task_complete");
    expect(reconciled.latestReviewVerdict?.verdict).toBe("rework_requested");
  });

  test("reconcileReviewTask blocks an active review task with an escalated verdict", async () => {
    const { storage, tasks } = createServices();
    const implementationTaskId = "impl-reconcile-escalated";
    const reviewTaskId = "review-reconcile-escalated";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-reconcile-escalated",
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-desktop",
      summary: "Implementation requiring escalation review",
      taskId: implementationTaskId,
    });
    await tasks.startTask({
      context: {
        phase: "review",
        review_for: implementationTaskId,
      } satisfies EventContext,
      source: "claude-desktop",
      status: "in_progress",
      summary: "Review implementation for escalation",
      taskId: reviewTaskId,
    });
    appendLegacyReviewVerdict(storage, {
      content: "Escalated because human calibration is required.",
      evidence: ["review_escalation"],
      reviewFor: implementationTaskId,
      source: "reviewer",
      taskId: reviewTaskId,
      verdict: "escalated",
    });

    const reconciled = await tasks.reconcileReviewTask({
      source: "lifecycle-operator",
      taskId: reviewTaskId,
    });

    expect(reconciled.action).toBe("blocked");
    expect(reconciled.reason).toBe("review_verdict_reconciled_to_blocker");
    expect(reconciled.statusAfter).toBe("blocked");
    expect(reconciled.event?.type).toBe("task_block");
    expect(reconciled.latestReviewVerdict?.verdict).toBe("escalated");
  });

  test("reconcileReviewTask skips review tasks without a canonical verdict", async () => {
    const { tasks } = createServices();
    const implementationTaskId = "impl-reconcile-missing-verdict";
    const reviewTaskId = "review-reconcile-missing-verdict";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-reconcile-missing-verdict",
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-desktop",
      summary: "Implementation with unreviewed task",
      taskId: implementationTaskId,
    });
    await tasks.startTask({
      context: {
        phase: "review",
        review_for: implementationTaskId,
      } satisfies EventContext,
      source: "claude-desktop",
      status: "in_progress",
      summary: "Review has no verdict",
      taskId: reviewTaskId,
    });

    const reconciled = await tasks.reconcileReviewTask({
      source: "lifecycle-operator",
      taskId: reviewTaskId,
    });

    expect(reconciled).toEqual({
      action: "skipped",
      reason: "missing_review_verdict",
      reviewFor: implementationTaskId,
      statusAfter: "in_progress",
      statusBefore: "in_progress",
      taskId: reviewTaskId,
    });
  });

  test("updateTask rejects review verdicts written through generic review-phase updates", async () => {
    const { tasks } = createServices();
    const implementationTaskId = "impl-review-update-verdict-rejected";
    const reviewTaskId = "review-update-verdict-rejected";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-review-update-verdict-rejected",
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-desktop",
      summary: "Implementation under review",
      taskId: implementationTaskId,
    });
    await tasks.startTask({
      context: {
        phase: "review",
        review_for: implementationTaskId,
      } satisfies EventContext,
      source: "claude-desktop",
      status: "in_progress",
      summary: "Review implementation",
      taskId: reviewTaskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Approved, but through the wrong tool.",
        context: {
          phase: "review",
          review_for: implementationTaskId,
          review_verdict: "approved",
        } satisfies EventContext,
        source: "reviewer",
        status: "in_progress",
        taskId: reviewTaskId,
      }),
      {
        status: 422,
        message: "Review verdicts must be recorded with record_review_verdict, not update_task.",
      },
    );
  });

  test("review verdicts reject non-review tasks", async () => {
    const { tasks } = createServices();
    const taskId = "impl-not-review";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-not-review",
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implementation task",
      taskId,
    });

    await expectDatacoreError(
      tasks.recordTaskReviewVerdict({
        content: "Tried to record a review verdict on an implementation task.",
        source: "claude-code",
        taskId,
        verdict: "approved",
      }),
      {
        status: 422,
        message: "Review verdicts can only be recorded against review-phase tasks.",
      },
    );
  });


});
