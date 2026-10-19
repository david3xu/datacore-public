import { describe, expect, test } from "bun:test";
import { TASK_PHASE, TASK_STATUS } from "@datacore/lifecycle-vocabulary";

import {
  findExistingReviews,
  MAX_AUTO_REVIEWS_PER_IMPLEMENTATION,
  ReviewAutoDispatcher,
  reviewSummaryFor,
} from "../../src/features/dispatch/review-auto-dispatcher.ts";
import type {
  AppendEventInput,
  GetTaskTeamStateInput,
  ListEventsInput,
  ListTasksInput,
  ListWorkerSessionsInput,
  ReleaseTaskClaimInput,
  RuntimeClient,
  RuntimeEventEnvelope,
  RuntimeTask,
  RuntimeTaskClaim,
  RuntimeTaskEvent,
  RuntimeTaskTeamState,
  RuntimeWorkerSession,
  StartTaskInput,
  UpdateTaskInput,
} from "../../src/runtime/client.ts";

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function implTask(input: Partial<RuntimeTask> = {}): RuntimeTask {
  return {
    assigned_to: input.assigned_to ?? "codex",
    created_at: input.created_at ?? "2026-06-01T00:00:00.000Z",
    event_count: input.event_count ?? 3,
    events: input.events ?? [],
    phase: input.phase ?? TASK_PHASE.implementation,
    project: input.project ?? "auto-workflow",
    status: input.status ?? TASK_STATUS.completed,
    summary: input.summary ?? "Implement feature X",
    task_id: input.task_id ?? "dcp-impl-1",
    updated_at: input.updated_at ?? "2026-06-01T00:01:00.000Z",
    ...(input.review_for !== undefined ? { review_for: input.review_for } : {}),
    ...(input.rework_of !== undefined ? { rework_of: input.rework_of } : {}),
    ...(input.task_type !== undefined ? { task_type: input.task_type } : {}),
  };
}

function reviewTask(input: Partial<RuntimeTask> = {}): RuntimeTask {
  return implTask({
    phase: TASK_PHASE.review,
    status: TASK_STATUS.created,
    summary: "Review dcp-impl-1: Implement feature X",
    task_id: "dcp-impl-1-review",
    review_for: "dcp-impl-1",
    ...input,
  });
}

function teamState(
  input: { ready?: boolean } = {},
): RuntimeTaskTeamState {
  return {
    currentAssignedTo: undefined,
    eligibleWorkers: [],
    latestActionRequest: undefined,
    latestReviewVerdict: undefined,
    lease: undefined,
    lifecycleReadiness: {
      blockers: [],
      ready: input.ready ?? true,
      summary: input.ready === false ? "Evidence missing" : "All requirements satisfied",
    },
    phase: TASK_PHASE.implementation,
    project: "auto-workflow",
    reviewFor: undefined,
    reworkOf: undefined,
    status: TASK_STATUS.completed,
    summary: "Implement feature X",
    taskId: "dcp-impl-1",
    wakeReadiness: {
      reason: "Task is completed",
      state: "ready",
    },
  };
}

function startEvent(taskId: string): RuntimeEventEnvelope {
  return {
    content: `Review task ${taskId} created.`,
    context: { phase: TASK_PHASE.review },
    eventId: `evt-${taskId}`,
    project: "auto-workflow",
    source: "coordinator",
    timestamp: "2026-06-01T00:02:00.000Z",
    type: "task_start",
  };
}

// ---------------------------------------------------------------------------
// Recording client
// ---------------------------------------------------------------------------

class RecordingRuntimeClient {
  readonly getTaskTeamStateCalls: GetTaskTeamStateInput[] = [];
  readonly listTasksCalls: ListTasksInput[] = [];
  readonly startTaskCalls: StartTaskInput[] = [];
  readonly updateTaskCalls: UpdateTaskInput[] = [];

  private readonly completedTasks: readonly RuntimeTask[];
  private readonly allTasks: readonly RuntimeTask[];
  private readonly teamStateMap: Map<string, RuntimeTaskTeamState>;
  startTaskError?: Error;

  constructor(options: {
    readonly completedTasks?: readonly RuntimeTask[];
    readonly allTasks?: readonly RuntimeTask[];
    readonly teamStates?: readonly RuntimeTaskTeamState[];
  } = {}) {
    this.completedTasks = options.completedTasks ?? [];
    this.allTasks = options.allTasks ?? [...(options.completedTasks ?? [])];
    this.teamStateMap = new Map(
      (options.teamStates ?? []).map((s) => [s.taskId, s]),
    );
  }

  async appendEvent(_input: AppendEventInput): Promise<RuntimeEventEnvelope> {
    throw new Error("appendEvent: not used in ReviewAutoDispatcher tests");
  }

  async listEvents(_input: ListEventsInput): Promise<readonly RuntimeEventEnvelope[]> {
    return [];
  }

  async listTasks(input: ListTasksInput): Promise<readonly RuntimeTask[]> {
    this.listTasksCalls.push(input);
    if (input.status === TASK_STATUS.completed) {
      return this.completedTasks;
    }
    // "all" or any other value returns the full task set.
    return this.allTasks;
  }

  async listWorkerSessions(
    _input: ListWorkerSessionsInput,
  ): Promise<readonly RuntimeWorkerSession[]> {
    return [];
  }

  async releaseTaskClaim(input: ReleaseTaskClaimInput): Promise<RuntimeTaskClaim> {
    return {
      claimantAgentId: "coordinator",
      claimedAt: new Date().toISOString(),
      expiresAt: new Date().toISOString(),
      leaseId: input.leaseId,
      project: input.project,
      releasedAt: new Date().toISOString(),
      taskId: input.taskId,
      taskType: "slice",
      workKind: "task",
    };
  }

  async updateTask(input: UpdateTaskInput): Promise<RuntimeEventEnvelope> {
    // Used only by the rework-chain design escalation, which blocks the task.
    this.updateTaskCalls.push(input);
    return {} as RuntimeEventEnvelope;
  }

  async getTaskTeamState(input: GetTaskTeamStateInput): Promise<RuntimeTaskTeamState> {
    this.getTaskTeamStateCalls.push(input);
    const state = this.teamStateMap.get(input.taskId);
    if (!state) {
      throw new Error(`getTaskTeamState: no state for task "${input.taskId}"`);
    }
    return state;
  }

  async startTask(input: StartTaskInput): Promise<RuntimeEventEnvelope> {
    this.startTaskCalls.push(input);
    if (this.startTaskError) {
      throw this.startTaskError;
    }
    return startEvent(input.taskId);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function dispatcher(
  client: RecordingRuntimeClient,
  overrides: { readonly enabled?: boolean; readonly reworkIterationLimit?: number; readonly scanLimit?: number } = {},
): ReviewAutoDispatcher {
  return new ReviewAutoDispatcher(client as unknown as RuntimeClient, {
    coordinatorAgentId: "coordinator",
    enabled: overrides.enabled ?? true,
    project: "auto-workflow",
    reworkIterationLimit: overrides.reworkIterationLimit,
    scanLimit: overrides.scanLimit ?? 25,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ReviewAutoDispatcher", () => {
  test("does nothing when disabled", async () => {
    const client = new RecordingRuntimeClient({
      completedTasks: [implTask()],
      teamStates: [teamState()],
    });
    await dispatcher(client, { enabled: false }).scheduleOnce();
    expect(client.listTasksCalls).toHaveLength(0);
    expect(client.startTaskCalls).toHaveLength(0);
  });

  test("does nothing when no completed tasks exist", async () => {
    const client = new RecordingRuntimeClient({ completedTasks: [] });
    await dispatcher(client).scheduleOnce();
    expect(client.startTaskCalls).toHaveLength(0);
  });

  test("creates a review task for a completed implementation task", async () => {
    const impl = implTask({ task_id: "dcp-impl-1" });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl],
      allTasks: [impl],
      teamStates: [teamState({ ready: true })],
    });

    await dispatcher(client).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(1);
    const created = client.startTaskCalls[0];
    expect(created.taskId).toBe("dcp-impl-1-review");
    expect(created.project).toBe("auto-workflow");
    expect(created.status).toBe(TASK_STATUS.created);
    expect(created.context).toMatchObject({
      phase: TASK_PHASE.review,
      review_for: "dcp-impl-1",
      depends_on: ["dcp-impl-1"],
    });
    expect(created.summary).toContain("dcp-impl-1");
  });

  test("the review summary instructs a reviewer and quotes the implementation's orders", () => {
    // azure-smoke-e2e-loop-4-review: a briefless reviewer read
    // "Review X: Create e2e-loop-4.txt ..." as orders and edited the file.
    const summary = reviewSummaryFor({
      summary: "Create e2e-loop-4.txt containing one line.",
      task_id: "azure-smoke-e2e-loop-4",
    });

    expect(summary.startsWith("Review implementation task azure-smoke-e2e-loop-4.")).toBe(true);
    expect(summary).toContain("do not modify any files");
    expect(summary).toContain("record a review verdict");
    // The implementation's words appear only as a quotation, after the
    // reviewer's own instructions -- never as the leading imperative.
    expect(summary).toContain('The implementation was asked to: "Create e2e-loop-4.txt containing one line."');
    expect(summary.indexOf("Create e2e-loop-4.txt")).toBeGreaterThan(summary.indexOf("do not modify any files"));
  });

  test("uses lifecycle-review- prefix for lifecycle-impl- task IDs", async () => {
    const impl = implTask({ task_id: "lifecycle-impl-phase4" });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl],
      allTasks: [impl],
      teamStates: [{ ...teamState({ ready: true }), taskId: "lifecycle-impl-phase4" }],
    });

    await dispatcher(client).scheduleOnce();

    expect(client.startTaskCalls[0].taskId).toBe("lifecycle-review-phase4");
  });

  test("skips task when lifecycleReadiness is not ready", async () => {
    const impl = implTask({ task_id: "dcp-impl-no-evidence" });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl],
      allTasks: [impl],
      teamStates: [teamState({ ready: false })],
    });

    await dispatcher(client).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(0);
  });

  test("skips task when an active review task already exists", async () => {
    const impl = implTask({ task_id: "dcp-impl-1" });
    const existing = reviewTask({
      task_id: "dcp-impl-1-review",
      review_for: "dcp-impl-1",
      status: TASK_STATUS.created,
    });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl],
      allTasks: [impl, existing],
      teamStates: [teamState({ ready: true })],
    });

    await dispatcher(client).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(0);
  });

  test("creates second review task when first is terminal (completed)", async () => {
    const impl = implTask({ task_id: "dcp-impl-1" });
    const terminalReview = reviewTask({
      task_id: "dcp-impl-1-review",
      review_for: "dcp-impl-1",
      status: TASK_STATUS.completed,
    });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl],
      allTasks: [impl, terminalReview],
      teamStates: [teamState({ ready: true })],
    });

    await dispatcher(client).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(1);
    // sequence=2 because 1 prior review task exists
    expect(client.startTaskCalls[0].taskId).toBe("dcp-impl-1-review-2");
  });

  test("handles rework-phase completed tasks", async () => {
    const impl = implTask({
      task_id: "dcp-impl-1",
      phase: TASK_PHASE.rework,
    });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl],
      allTasks: [impl],
      teamStates: [
        { ...teamState(), taskId: "dcp-impl-1", phase: TASK_PHASE.rework },
      ],
    });

    await dispatcher(client).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(1);
  });

  test("skips review-phase completed tasks (review tasks themselves)", async () => {
    // A completed review task should not get its own review.
    const rev = reviewTask({
      task_id: "dcp-impl-1-review",
      review_for: "dcp-impl-1",
      status: TASK_STATUS.completed,
    });
    const client = new RecordingRuntimeClient({
      completedTasks: [rev],
      allTasks: [rev],
      teamStates: [],
    });

    await dispatcher(client).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(0);
  });

  test("tolerates startTask conflict (review task created concurrently)", async () => {
    const impl = implTask({ task_id: "dcp-impl-1" });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl],
      allTasks: [impl],
      teamStates: [teamState({ ready: true })],
    });
    client.startTaskError = new Error("409 Conflict: task already exists");

    // Should not throw; conflict is swallowed.
    await expect(dispatcher(client).scheduleOnce()).resolves.toBeUndefined();
    expect(client.startTaskCalls).toHaveLength(1);
  });

  test("tolerates getTaskTeamState failure and continues other candidates", async () => {
    const impl1 = implTask({ task_id: "dcp-impl-1", summary: "First task" });
    const impl2 = implTask({ task_id: "dcp-impl-2", summary: "Second task" });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl1, impl2],
      allTasks: [impl1, impl2],
      teamStates: [
        // Only impl2 has a team state — impl1 will throw.
        { ...teamState(), taskId: "dcp-impl-2", summary: "Second task" },
      ],
    });

    // Should not throw; impl2 should still get its review task.
    await expect(dispatcher(client).scheduleOnce()).resolves.toBeUndefined();
    expect(client.startTaskCalls).toHaveLength(1);
    expect(client.startTaskCalls[0].context?.review_for).toBe("dcp-impl-2");
  });

  test("passes taskType to the created review task", async () => {
    const impl = implTask({ task_id: "dcp-impl-1", task_type: "slice" });
    const client = new RecordingRuntimeClient({
      completedTasks: [impl],
      allTasks: [impl],
      teamStates: [teamState({ ready: true })],
    });

    await dispatcher(client).scheduleOnce();

    expect(client.startTaskCalls[0].taskType).toBe("slice");
  });

  describe("reviewer_hint", () => {
    // The front door's send_to_review honours an implementation task's
    // reviewer_hint; the auto-dispatcher used to ignore it, so an auto-created
    // review never went to the reviewer an operator pinned.
    function hintEvent(context: Record<string, unknown>): RuntimeTaskEvent {
      return {
        content: "event",
        context,
        event_id: `evt-${Math.random()}`,
        source: "front-door",
        timestamp: "2026-06-01T00:00:00.000Z",
        type: "task_update",
      } as unknown as RuntimeTaskEvent;
    }

    async function createdReviewFor(events: readonly RuntimeTaskEvent[]): Promise<StartTaskInput> {
      const impl = implTask({ events: [...events], task_id: "dcp-impl-1" });
      const client = new RecordingRuntimeClient({
        allTasks: [impl],
        completedTasks: [impl],
        teamStates: [teamState({ ready: true })],
      });
      await dispatcher(client).scheduleOnce();
      expect(client.startTaskCalls).toHaveLength(1);
      return client.startTaskCalls[0] as StartTaskInput;
    }

    test("assigns the review to the hinted reviewer (canonical metadata location)", async () => {
      const created = await createdReviewFor([
        hintEvent({ metadata: { reviewer_hint: "codex-review@gpt-6-astra" } }),
      ]);
      expect(created.assignedTo).toBe("codex-review@gpt-6-astra");
    });

    test("the newest hint wins", async () => {
      const created = await createdReviewFor([
        hintEvent({ metadata: { reviewer_hint: "codex-review@gpt-6-sol" } }),
        hintEvent({ metadata: { reviewer_hint: "codex-review@gpt-6-astra" } }),
      ]);
      expect(created.assignedTo).toBe("codex-review@gpt-6-astra");
    });

    test("still reads the legacy top-level location", async () => {
      const created = await createdReviewFor([
        hintEvent({ reviewer_hint: "codex-review@gpt-6-sol" }),
      ]);
      expect(created.assignedTo).toBe("codex-review@gpt-6-sol");
    });

    test("leaves the review unassigned without a hint, for live routing to pick", async () => {
      const created = await createdReviewFor([hintEvent({ metadata: {} })]);
      expect(created.assignedTo).toBeUndefined();
    });
  });

  describe("existing reviews are found by exact id, up to a cap", () => {
    // dcp2 azure-smoke-e2e-loop-4 (2026-09-24): reviews were counted from a
    // 100-task window, older ones fell out, an existing id was reused and
    // task_start reset it -- 11 review cycles. Lookups are now exact.
    function reviewOf(sequence: number, status: string): RuntimeTask {
      const id = sequence <= 1 ? "dcp-impl-1-review" : `dcp-impl-1-review-${sequence}`;
      return implTask({
        phase: TASK_PHASE.review,
        review_for: "dcp-impl-1",
        status: status as RuntimeTask["status"],
        task_id: id,
      });
    }

    // Answers listTasks({ taskId }) exactly and a bare listing with nothing,
    // like a project whose bounded task window no longer reaches old reviews.
    function exactOnlyClient(tasks: readonly RuntimeTask[]) {
      return {
        listTasks: async (input: { readonly taskId?: string }) =>
          input.taskId === undefined ? [] : tasks.filter((task) => task.task_id === input.taskId),
      };
    }

    test("returns the first free sequence after finished reviews", async () => {
      const found = await findExistingReviews(
        exactOnlyClient([reviewOf(1, TASK_STATUS.completed), reviewOf(2, TASK_STATUS.failed)]),
        { project: "auto-workflow", task_id: "dcp-impl-1" },
      );
      expect(found).toMatchObject({ kind: "next", nextSequence: 3 });
    });

    test("finds an active older review even when no bounded listing would show it", async () => {
      const found = await findExistingReviews(
        exactOnlyClient([reviewOf(1, TASK_STATUS.completed), reviewOf(2, TASK_STATUS.created)]),
        { project: "auto-workflow", task_id: "dcp-impl-1" },
      );
      expect(found).toEqual({ kind: "active" });
    });

    test("reports the cap once every allowed review has finished", async () => {
      const finished = Array.from({ length: MAX_AUTO_REVIEWS_PER_IMPLEMENTATION }, (_, index) =>
        reviewOf(index + 1, TASK_STATUS.completed));
      const found = await findExistingReviews(exactOnlyClient(finished), {
        project: "auto-workflow",
        task_id: "dcp-impl-1",
      });
      expect(found).toMatchObject({ kind: "cap_reached" });
    });

    test("creates no review at the cap", async () => {
      const impl = implTask({ task_id: "dcp-impl-1" });
      const finished = Array.from({ length: MAX_AUTO_REVIEWS_PER_IMPLEMENTATION }, (_, index) =>
        reviewOf(index + 1, TASK_STATUS.completed));
      const client = new RecordingRuntimeClient({
        allTasks: [impl, ...finished],
        completedTasks: [impl],
        teamStates: [teamState({ ready: true })],
      });

      await dispatcher(client).scheduleOnce();

      expect(client.startTaskCalls).toHaveLength(0);
    });
  });

  describe("a finished review's verdict is acted on, not re-reviewed", () => {
    // dcp2 azure-smoke-e2e-loop-5 (2026-09-24): record_review_verdict completed
    // each review atomically, nothing moved the implementation on, and the
    // dispatcher kept asking for more reviews until the cap -- three reviews
    // for one correct implementation.
    function reviewWithVerdict(verdict: string | undefined): RuntimeTask {
      return implTask({
        events: verdict
          ? [{
              content: `Verdict: ${verdict}.`,
              context: { review_verdict: verdict },
              event_id: "evt-verdict",
              source: "reviewer",
              timestamp: "2026-06-01T00:03:00.000Z",
              type: "task_review_verdict",
            } as unknown as RuntimeTaskEvent]
          : [],
        phase: TASK_PHASE.review,
        review_for: "dcp-impl-1",
        status: TASK_STATUS.completed,
        task_id: "dcp-impl-1-review",
      });
    }

    async function run(tasks: readonly RuntimeTask[]) {
      const impl = implTask({ task_id: "dcp-impl-1" });
      const client = new RecordingRuntimeClient({
        allTasks: [impl, ...tasks],
        completedTasks: [impl],
        teamStates: [teamState({ ready: true })],
      });
      await dispatcher(client).scheduleOnce();
      return client.startTaskCalls;
    }

    test("approved: forks one close task and creates no further review", async () => {
      const started = await run([reviewWithVerdict("approved")]);

      expect(started).toHaveLength(1);
      expect(started[0].taskId).toBe("dcp-impl-1-close");
      expect(started[0].context).toMatchObject({ parent_task_id: "dcp-impl-1", phase: TASK_PHASE.close });
    });

    test("rework_requested: forks one rework task linked to the review", async () => {
      const started = await run([reviewWithVerdict("rework_requested")]);

      expect(started).toHaveLength(1);
      expect(started[0].taskId).toBe("dcp-impl-1-review-rework");
      expect(started[0].context).toMatchObject({
        metadata: { coordinator_rework: { chain_depth: 1, chain_root: "dcp-impl-1" } },
        parent_task_id: "dcp-impl-1",
        phase: TASK_PHASE.rework,
        rework_of: "dcp-impl-1-review",
      });
    });

    // Regression (2026-09-25): this path had no rework limit, and each rework
    // task starts its own review, so the chain never ended.
    test("a rework chain past the limit stops at a design task for the root", async () => {
      const reworkId = "dcp-impl-1-review-rework-review-rework-review-rework";
      const rework = implTask({
        events: [{
          context: { metadata: { coordinator_rework: { chain_depth: 3, chain_root: "dcp-impl-1" } } },
          type: "task_start",
        } as unknown as RuntimeTaskEvent],
        phase: TASK_PHASE.rework,
        task_id: reworkId,
      });
      const review = implTask({
        events: [{
          content: "Verdict: rework_requested.",
          context: { review_verdict: "rework_requested" },
          event_id: "evt-verdict",
          type: "task_review_verdict",
        } as unknown as RuntimeTaskEvent],
        phase: TASK_PHASE.review,
        review_for: reworkId,
        status: TASK_STATUS.completed,
        task_id: `${reworkId}-review`,
      });
      const client = new RecordingRuntimeClient({
        allTasks: [rework, review],
        completedTasks: [rework],
        teamStates: [teamState({ ready: true })],
      });

      await dispatcher(client, { reworkIterationLimit: 3 }).scheduleOnce();

      expect(client.startTaskCalls).toHaveLength(1);
      expect(client.startTaskCalls[0].taskId).toBe("dcp-impl-1-design-4");
      expect(client.startTaskCalls[0].context).toMatchObject({
        metadata: { coordinator_rework: { chain_depth: 4, chain_root: "dcp-impl-1", escalation: "design_after_limit" } },
        phase: TASK_PHASE.design,
      });
      expect(client.updateTaskCalls).toHaveLength(1);
      expect(client.updateTaskCalls[0]).toMatchObject({ status: TASK_STATUS.blocked, taskId: reworkId });
    });

    test("an existing fork means the verdict was already acted on: nothing more is created", async () => {
      const existingClose = implTask({ phase: TASK_PHASE.close, status: TASK_STATUS.created, task_id: "dcp-impl-1-close" });
      const started = await run([reviewWithVerdict("approved"), existingClose]);

      expect(started).toHaveLength(0);
    });

    test("a review that finished without a verdict still gets another review", async () => {
      const started = await run([reviewWithVerdict(undefined)]);

      expect(started).toHaveLength(1);
      expect(started[0].taskId).toBe("dcp-impl-1-review-2");
    });

    test("a settled implementation is not re-checked or re-forked on later polls", async () => {
      // The recording client never lists tasks it was asked to start, so a
      // second poll that looked again would fork the close task twice.
      const impl = implTask({ task_id: "dcp-impl-1" });
      const client = new RecordingRuntimeClient({
        allTasks: [impl, reviewWithVerdict("approved")],
        completedTasks: [impl],
        teamStates: [teamState({ ready: true })],
      });
      const scheduler = dispatcher(client);

      await scheduler.scheduleOnce();
      await scheduler.scheduleOnce();

      expect(client.startTaskCalls.map((call) => call.taskId)).toEqual(["dcp-impl-1-close"]);
    });
  });
});
