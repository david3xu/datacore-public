import { describe, expect, test } from "bun:test";

import { TASK_PHASE, TASK_STATUS } from "@datacore/lifecycle-vocabulary";

import { applyReviewVerdictFollowThrough } from "../../src/features/dispatch/review-followthrough.ts";
import type { RuntimeEventEnvelope } from "../../src/runtime/client.js";

function verdictEvent(input: {
  readonly eventId: string;
  readonly reviewFor: string;
}): RuntimeEventEnvelope {
  return {
    content: "needs more work",
    context: {
      review_for: input.reviewFor,
      review_verdict: "rework_requested",
      status: "completed",
      summary: "Review task",
      task_id: "review-1",
    },
    eventId: input.eventId,
    project: "project-a",
    source: "codex-review@gpt-6.1-sol",
    timestamp: "2026-06-13T00:00:00.000Z",
    type: "task_review_verdict",
  };
}

describe("applyReviewVerdictFollowThrough rework escalation (Gap 5)", () => {
  test("escalates to design when rework iteration limit is exceeded", async () => {
    const startTaskCalls: unknown[] = [];
    const updateTaskCalls: unknown[] = [];

    await applyReviewVerdictFollowThrough({
      claimer: {
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex-worker@gpt-6-luna",
            eligibleWorkers: [],
            lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
            phase: TASK_PHASE.implementation,
            project: "project-a",
            status: TASK_STATUS.completed,
            summary: "Implement feature",
            taskId: "impl-1",
            wakeReadiness: { reason: "ready", state: "ready" },
          };
        },
        async listEvents() {
          return [
            verdictEvent({ eventId: "v1", reviewFor: "impl-1" }),
            verdictEvent({ eventId: "v2", reviewFor: "impl-1" }),
            verdictEvent({ eventId: "v3", reviewFor: "impl-1" }),
            verdictEvent({ eventId: "v4", reviewFor: "impl-1" }),
          ];
        },
        async listTasks() {
          return [];
        },
        async startTask(input) {
          startTaskCalls.push(input);
          return {} as RuntimeEventEnvelope;
        },
        async updateTask(input) {
          updateTaskCalls.push(input);
          return {} as RuntimeEventEnvelope;
        },
      },
      observer: {
        async recordEscalated() {},
      },
      params: {
        attempt: 1,
        leaseId: "lease-1",
        project: "project-a",
        reviewFor: "impl-1",
        reviewTaskId: "review-4",
        reviewerSource: "coordinator",
        verdict: {
          content: "Still not acceptable",
          evidence: ["test_output:artifact-1"],
          eventId: "v4",
          source: "codex-review@gpt-6.1-sol",
          timestamp: "2026-06-13T00:00:00.000Z",
          verdict: "rework_requested",
        },
      },
      reworkIterationLimit: 3,
    });

    expect(startTaskCalls).toHaveLength(1);
    expect(startTaskCalls[0]).toMatchObject({
      taskId: "impl-1-design-4",
      context: {
        phase: TASK_PHASE.design,
        depends_on: ["impl-1"],
        parent_task_id: "impl-1",
        metadata: {
          coordinator_rework: {
            escalation: "design_after_limit",
            iteration: 4,
            limit: 3,
          },
        },
      },
    });
    expect(updateTaskCalls).toHaveLength(2);
    expect(updateTaskCalls[0]).toMatchObject({
      taskId: "impl-1",
      status: TASK_STATUS.blocked,
      context: {
        metadata: {
          coordinator_rework: {
            escalation: "design_after_limit",
            iteration: 4,
            limit: 3,
          },
        },
      },
    });
    expect(updateTaskCalls[1]).toMatchObject({
      taskId: "review-4",
      status: TASK_STATUS.completed,
    });
  });

  test("returns implementation task to rework when under the limit", async () => {
    const startTaskCalls: unknown[] = [];
    const updateTaskCalls: unknown[] = [];

    await applyReviewVerdictFollowThrough({
      claimer: {
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex-worker@gpt-6-luna",
            eligibleWorkers: [],
            lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
            phase: TASK_PHASE.implementation,
            project: "project-a",
            status: TASK_STATUS.completed,
            summary: "Implement feature",
            taskId: "impl-1",
            wakeReadiness: { reason: "ready", state: "ready" },
          };
        },
        async listEvents() {
          return [verdictEvent({ eventId: "v1", reviewFor: "impl-1" })];
        },
        async listTasks() {
          return [];
        },
        async startTask(input) {
          startTaskCalls.push(input);
          return {} as RuntimeEventEnvelope;
        },
        async updateTask(input) {
          updateTaskCalls.push(input);
          return {} as RuntimeEventEnvelope;
        },
      },
      observer: {
        async recordEscalated() {},
      },
      params: {
        attempt: 1,
        leaseId: "lease-1",
        project: "project-a",
        reviewFor: "impl-1",
        reviewTaskId: "review-2",
        reviewerSource: "coordinator",
        verdict: {
          content: "Fix the tests",
          evidence: [],
          eventId: "v2",
          source: "codex-review@gpt-6.1-sol",
          timestamp: "2026-06-13T00:00:00.000Z",
          verdict: "rework_requested",
        },
      },
      reworkIterationLimit: 3,
    });

    // Under the limit, rework is a fresh task forked from the review, not the
    // implementation moved back to rework: the Runtime refuses completed ->
    // rework on update_task (status-regression guard).
    expect(startTaskCalls).toHaveLength(1);
    expect(startTaskCalls[0]).toMatchObject({
      taskId: "review-2-rework",
      status: TASK_STATUS.created,
      context: {
        parent_task_id: "impl-1",
        phase: TASK_PHASE.rework,
        rework_of: "review-2",
        metadata: {
          coordinator_rework: {
            iteration: 1,
          },
        },
      },
    });
    // The completed implementation is never regressed.
    expect(updateTaskCalls.some((call) => (call as { readonly taskId?: string }).taskId === "impl-1")).toBe(false);
  });
});

// Regression (2026-09-25): each rework task is reviewed on its own, so a count
// keyed on review_for restarted at every hop and a reviewer that kept asking
// for rework produced tasks forever. The chain is carried on the rework's
// task_start (metadata.coordinator_rework.chain_root / chain_depth).
describe("applyReviewVerdictFollowThrough rework chain limit", () => {
  function reworkTaskView(input: { readonly taskId: string; readonly root: string; readonly depth: number }) {
    return {
      created_at: "2026-09-25T00:00:00.000Z",
      event_count: 1,
      events: [{
        context: {
          metadata: { coordinator_rework: { chain_depth: input.depth, chain_root: input.root, iteration: 1 } },
          phase: TASK_PHASE.rework,
        },
        type: "task_start",
      }],
      phase: TASK_PHASE.rework,
      project: "project-a",
      status: TASK_STATUS.completed,
      summary: "Rework",
      task_id: input.taskId,
      updated_at: "2026-09-25T00:00:00.000Z",
    };
  }

  async function followThrough(input: {
    readonly reviewed: ReturnType<typeof reworkTaskView>;
    readonly limit: number;
  }) {
    const startTaskCalls: unknown[] = [];
    const updateTaskCalls: unknown[] = [];
    await applyReviewVerdictFollowThrough({
      claimer: {
        async getTaskTeamState() {
          return {
            currentAssignedTo: "codex",
            eligibleWorkers: [],
            lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
            phase: TASK_PHASE.rework,
            project: "project-a",
            status: TASK_STATUS.completed,
            summary: "Rework",
            taskId: input.reviewed.task_id,
            wakeReadiness: { reason: "ready", state: "ready" },
          };
        },
        async listEvents() {
          // Only this rework's own review has asked for rework: one verdict.
          return [verdictEvent({ eventId: "v1", reviewFor: input.reviewed.task_id })];
        },
        async listTasks() {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return [input.reviewed] as any;
        },
        async startTask(call) {
          startTaskCalls.push(call);
          return {} as RuntimeEventEnvelope;
        },
        async updateTask(call) {
          updateTaskCalls.push(call);
          return {} as RuntimeEventEnvelope;
        },
      },
      observer: { async recordEscalated() {} },
      params: {
        attempt: 1,
        leaseId: "lease-1",
        project: "project-a",
        reviewFor: input.reviewed.task_id,
        reviewTaskId: `${input.reviewed.task_id}-review`,
        reviewerSource: "coordinator",
        verdict: {
          content: "Still wrong",
          evidence: [],
          eventId: "v1",
          source: "reviewer",
          timestamp: "2026-09-25T00:00:00.000Z",
          verdict: "rework_requested",
        },
      },
      reworkIterationLimit: input.limit,
    });
    return { startTaskCalls, updateTaskCalls };
  }

  test("a rework of a rework continues the chain from the root", async () => {
    const { startTaskCalls } = await followThrough({
      limit: 3,
      reviewed: reworkTaskView({ depth: 1, root: "impl-1", taskId: "impl-1-review-rework" }),
    });
    expect(startTaskCalls).toHaveLength(1);
    expect(startTaskCalls[0]).toMatchObject({
      context: {
        metadata: { coordinator_rework: { chain_depth: 2, chain_root: "impl-1" } },
        phase: TASK_PHASE.rework,
      },
      taskId: "impl-1-review-rework-review-rework",
    });
  });

  test("the chain stops at a design task for the root once its depth exceeds the limit", async () => {
    // Third rework already exists; its review asks for a fourth.
    const reviewedId = "impl-1-review-rework-review-rework-review-rework";
    const { startTaskCalls, updateTaskCalls } = await followThrough({
      limit: 3,
      reviewed: reworkTaskView({ depth: 3, root: "impl-1", taskId: reviewedId }),
    });
    expect(startTaskCalls).toHaveLength(1);
    expect(startTaskCalls[0]).toMatchObject({
      context: {
        metadata: { coordinator_rework: { chain_depth: 4, chain_root: "impl-1", escalation: "design_after_limit", limit: 3 } },
        parent_task_id: reviewedId,
        phase: TASK_PHASE.design,
      },
      taskId: "impl-1-design-4",
    });
    expect(updateTaskCalls[0]).toMatchObject({ status: TASK_STATUS.blocked, taskId: reviewedId });
    expect(updateTaskCalls[1]).toMatchObject({ status: TASK_STATUS.completed, taskId: `${reviewedId}-review` });
  });
});
