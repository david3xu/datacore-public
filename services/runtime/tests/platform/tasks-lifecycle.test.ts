// Tests task lifecycle, evidence, history, and close gates.
import { describe, expect, test } from "bun:test";
import { IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE } from "@datacore/lifecycle-vocabulary";
import { isDatacoreError } from "../../src/platform/errors/index.ts";
import { buildEnvelope, type EventContext } from "../../src/platform/events/envelope.ts";
import {
  RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT,
  TASK_EVIDENCE_GATE_CANARY_PROJECT,
} from "../../src/platform/config/index.ts";
import {
  DEFAULT_PROJECT,
  createServices,
  createWorkersService,
  expectDatacoreError,
} from "./tasks-lifecycle-fixtures.ts";

describe("task lifecycle, evidence, history, and close gates", () => {
  test("startTask promotes top-level phase into canonical task context", async () => {
    const { storage, tasks } = createServices();

    const started = await tasks.startTask({
      // A top-level implementation phase is guarded like context.phase, so
      // the task needs a readiness link (see "guards honour a top-level phase").
      context: { decision_ref: "decision-phase-ergonomics" },
      phase: "implementation",
      source: "claude-desktop",
      summary: "Implement phase ergonomics",
      taskId: "task-top-level-phase-start",
    });

    expect(started.context?.phase).toBe("implementation");

    const views = await tasks.listTasks({ taskId: "task-top-level-phase-start" });
    expect(views.tasks[0]?.phase).toBe("implementation");
  });

  test("startTask materializes the implementation required_evidence default when none is supplied", async () => {
    const { tasks } = createServices();

    const started = await tasks.startTask({
      context: { decision_ref: "decision-gap3" },
      phase: "implementation",
      source: "claude-desktop",
      summary: "Implementation task with no declared evidence",
      taskId: "task-gap3-default-applied",
    });

    // Wave-1 Gap 3 (decision 019ebc38-0e68): absent required_evidence
    // on a phase=implementation create materializes the single-source
    // default into the persisted task_start context.
    expect(started.context?.required_evidence).toEqual([
      ...IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE,
    ]);
  });

  test("startTask records an explicit empty required_evidence as an opt-out", async () => {
    const { tasks } = createServices();

    const started = await tasks.startTask({
      context: { decision_ref: "decision-gap3", required_evidence: [] },
      phase: "implementation",
      source: "claude-desktop",
      summary: "Implementation task with explicit evidence opt-out",
      taskId: "task-gap3-explicit-opt-out",
    });

    expect(started.context?.required_evidence).toEqual([]);
  });

  test("startTask leaves an explicit required_evidence list untouched", async () => {
    const { tasks } = createServices();

    const started = await tasks.startTask({
      context: { decision_ref: "decision-gap3", required_evidence: ["test_output"] },
      phase: "implementation",
      source: "claude-desktop",
      summary: "Implementation task with caller-declared evidence",
      taskId: "task-gap3-explicit-list",
    });

    expect(started.context?.required_evidence).toEqual(["test_output"]);
  });

  test("startTask applies no required_evidence default outside the implementation phase", async () => {
    const { tasks } = createServices();

    const started = await tasks.startTask({
      phase: "design",
      source: "claude-desktop",
      summary: "Design task gets no evidence default",
      taskId: "task-gap3-design-no-default",
    });

    expect(started.context?.required_evidence).toBeUndefined();
  });

  test("scratch-artifact implementation tasks do not inherit code-oriented evidence defaults", async () => {
    const { tasks } = createServices();
    const taskId = "task-scratch-artifact-no-code-evidence-default";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-scratch-artifact",
        phase: "implementation",
        workspace_intent: { kind: "scratch_artifact" },
      } satisfies EventContext,
      source: "claude-code",
      summary: "Create a one-off smoke artifact",
      taskId,
    });

    const task = await tasks.getTask(taskId, DEFAULT_PROJECT);
    expect(task.requiredEvidence).toEqual([]);
  });

  test("completed implementation with unmet default evidence blocks the review advance (Gap 10)", async () => {
    const { tasks } = createServices();
    const taskId = "task-gap10-advance-blocked";

    await tasks.startTask({
      context: { decision_ref: "ADR-gap10-advance" },
      phase: "implementation",
      source: "claude-desktop",
      summary: "Implementation completing without its default evidence",
      taskId,
    });
    await tasks.updateTask({
      content: "Complete without evidence.",
      source: "claude-desktop",
      status: "completed",
      taskId,
    });

    const workerBundle = createWorkersService({ workers: [] }, {});
    let state;
    try {
      state = await tasks.getTaskTeamState({ project: DEFAULT_PROJECT, taskId }, workerBundle.workers);
    } finally {
      workerBundle.cleanup();
    }

    expect(state.lifecycleReadiness.ready).toBe(false);
    const evidenceBlockers = state.lifecycleReadiness.blockers.filter(
      (blocker) => blocker.category === "missing_required_evidence",
    );
    expect(evidenceBlockers.length).toBeGreaterThan(0);
    expect(evidenceBlockers[0]?.reason).toBe(
      "Completed implementation cannot advance to review until required evidence is recorded.",
    );
    expect(evidenceBlockers[0]?.missingEvidence).toContain("test_output");
  });

  test("completed implementation with satisfied evidence is ready to advance (Gap 10)", async () => {
    const { storage, tasks } = createServices();
    const taskId = "task-gap10-advance-ready";

    await tasks.startTask({
      context: { decision_ref: "ADR-gap10-advance-ready" },
      phase: "implementation",
      source: "claude-desktop",
      summary: "Implementation completing with its default evidence satisfied",
      taskId,
    });
    // Graph-backed code_graph_updated needs a task-linked graph event,
    // not just a declaration.
    storage.events.push(
      buildEnvelope({
        content: "Implementation updated the code graph.",
        context: {
          kind: "file",
          node_id: "code:services/example/gap10.ts",
          task_id: taskId,
        },
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        type: "code_node",
      }),
    );
    await tasks.updateTask({
      content: "Complete with the full default evidence declared.",
      context: { evidence: [...IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE] },
      source: "claude-desktop",
      status: "completed",
      taskId,
    });

    const workerBundle = createWorkersService({ workers: [] }, {});
    let state;
    try {
      state = await tasks.getTaskTeamState({ project: DEFAULT_PROJECT, taskId }, workerBundle.workers);
    } finally {
      workerBundle.cleanup();
    }

    // The empty test registry adds an orthogonal no_eligible_worker
    // blocker; this test's claim is solely that satisfied evidence
    // produces NO missing_required_evidence blockers.
    expect(
      state.lifecycleReadiness.blockers.filter(
        (blocker) => blocker.category === "missing_required_evidence",
      ),
    ).toEqual([]);
  });

  test("in-progress implementation with default evidence is not evidence-blocked (Gap 10)", async () => {
    const { tasks } = createServices();
    const taskId = "task-gap10-in-progress";

    await tasks.startTask({
      context: { decision_ref: "ADR-gap10-in-progress" },
      phase: "implementation",
      source: "claude-desktop",
      summary: "Implementation still in progress",
      taskId,
    });
    await tasks.updateTask({
      content: "Working on it.",
      source: "claude-desktop",
      status: "in_progress",
      taskId,
    });

    const workerBundle = createWorkersService({ workers: [] }, {});
    let state;
    try {
      state = await tasks.getTaskTeamState({ project: DEFAULT_PROJECT, taskId }, workerBundle.workers);
    } finally {
      workerBundle.cleanup();
    }

    expect(
      state.lifecycleReadiness.blockers.filter(
        (blocker) => blocker.category === "missing_required_evidence",
      ),
    ).toEqual([]);
  });

  test("updateTask promotes top-level phase into canonical task context", async () => {
    const { tasks } = createServices();

    await tasks.startTask({
      source: "claude-desktop",
      summary: "Route to implementation later",
      taskId: "task-top-level-phase-update",
    });

    const updated = await tasks.updateTask({
      content: "Move to implementation.",
      context: { decision_ref: "decision-phase-ergonomics" },
      phase: "implementation",
      source: "claude-desktop",
      status: "assigned",
      taskId: "task-top-level-phase-update",
    });

    expect(updated.context?.phase).toBe("implementation");

    const views = await tasks.listTasks({ taskId: "task-top-level-phase-update" });
    expect(views.tasks[0]?.phase).toBe("implementation");
  });

  test("top-level phase rejects non-lifecycle values", async () => {
    const { tasks } = createServices();

    await expect(
      tasks.startTask({
        phase: "metadata-only",
        source: "claude-desktop",
        summary: "Invalid phase",
        taskId: "task-invalid-top-level-phase",
      }),
    ).rejects.toMatchObject({
      message: '"phase" must be one of: research, design, decision, implementation, review, rework, close.',
      status: 422,
    });
  });

  test("task history includes coordination audit events linked by work_id", async () => {
    const { storage, tasks } = createServices();
    const taskId = "task-dispatch-audit-visible";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-dispatch-audit-visible",
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-desktop",
      status: "assigned",
      summary: "Verify dispatch audit visibility",
      taskId,
      taskType: "implementation",
    });

    storage.events.push(
      buildEnvelope(
        {
          content: `Dispatched task ${taskId} via executor codex-gpt-5.4.`,
          context: {
            attempt: 1,
            executor_id: "codex-gpt-5.4",
            lease_id: "019dfa55-7457-71c2-a5ef-8351cafc1a7b",
            target_agent: "codex-worker@gpt-6-luna",
            work_id: taskId,
            work_kind: "task",
          },
          project: DEFAULT_PROJECT,
          source: "codex-worker@gpt-6-luna",
          type: "coordination_dispatched",
        },
      ),
    );

    const listed = await tasks.listTasks({
      status: "all",
      taskId,
    });

    expect(listed.tasks).toHaveLength(1);
    expect(listed.tasks[0]?.events.map((event) => event.type)).toEqual([
      "task_start",
      "coordination_dispatched",
    ]);
    expect(listed.tasks[0]?.status).toBe("assigned");
  });

  // The task-history memory gate is removed (operator decision 2026-09-25): no
  // reader used a task's lessons and notes from task listings, and they stay
  // reachable through the close-lesson guard, search and warm_start. A listing
  // carries only the task's own lifecycle events, in every project, including
  // the old canary.
  test("task listings never carry lesson or note events, even for the former canary project", async () => {
    const { storage, tasks } = createServices({
      defaultProject: "auto-workflow-evidence-gate-canary",
      runtimeCurrentSourceGateProjects: [],
    });
    const taskId = "task-memory-events-never-listed";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-memory-events-never-listed",
        phase: "implementation",
      } satisfies EventContext,
      project: "auto-workflow-evidence-gate-canary",
      source: "claude-desktop",
      summary: "Verify lesson and note events stay out of task listings",
      taskId,
      taskType: "implementation",
    });

    storage.events.push(
      buildEnvelope(
        {
          content: "Lesson learned during this slice's review.",
          context: {
            memory_kind: "lesson",
            phase: "close",
            task_id: taskId,
          },
          project: "auto-workflow-evidence-gate-canary",
          source: "claude-desktop",
          type: "lesson",
        },
      ),
      buildEnvelope(
        {
          content: "Operator note: dispatch path required a Coordinator restart.",
          context: {
            memory_kind: "manual_note",
            task_id: taskId,
          },
          project: "auto-workflow-evidence-gate-canary",
          source: "operator",
          type: "note",
        },
      ),
    );

    const listed = await tasks.listTasks({
      project: "auto-workflow-evidence-gate-canary",
      status: "all",
      taskId,
    });

    expect(listed.tasks).toHaveLength(1);
    const eventTypes = listed.tasks[0]?.events.map((event) => event.type) ?? [];
    expect(eventTypes).toEqual(["task_start"]);
    expect(listed.tasks[0]?.eventCount).toBe(1);
    expect(listed.tasks[0]).not.toHaveProperty("memoryEvents");
  });

  test("task history excludes lesson and note events outside the memory-events gate allowlist", async () => {
    const { storage, tasks } = createServices({
      defaultProject: "local",
      runtimeCurrentSourceGateProjects: [],
    });
    const taskId = "task-memory-events-not-surfaced-outside-canary";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-memory-events-not-surfaced",
        phase: "implementation",
      } satisfies EventContext,
      project: "operator-selected-project",
      source: "claude-desktop",
      summary: "Verify memory events stay excluded outside the gate",
      taskId,
      taskType: "implementation",
    });

    storage.events.push(
      buildEnvelope(
        {
          content: "Lesson on local project should not be surfaced under non-canary scope.",
          context: {
            memory_kind: "lesson",
            phase: "close",
            task_id: taskId,
          },
          project: "operator-selected-project",
          source: "claude-desktop",
          type: "lesson",
        },
      ),
      buildEnvelope(
        {
          content: "Note on local project should not be surfaced under non-canary scope.",
          context: {
            memory_kind: "manual_note",
            task_id: taskId,
          },
          project: "operator-selected-project",
          source: "operator",
          type: "note",
        },
      ),
    );

    const listed = await tasks.listTasks({
      project: "operator-selected-project",
      status: "all",
      taskId,
    });

    expect(listed.tasks).toHaveLength(1);
    const eventTypes = listed.tasks[0]?.events.map((event) => event.type) ?? [];
    expect(eventTypes).not.toContain("lesson");
    expect(eventTypes).not.toContain("note");
    expect(eventTypes).toContain("task_start");
  });

  test("task history excludes memory events when project scope is wildcard", async () => {
    const { storage, tasks } = createServices({
      defaultProject: "auto-workflow-evidence-gate-canary",
      runtimeCurrentSourceGateProjects: [],
    });
    const taskId = "task-memory-events-wildcard-scope";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-memory-events-wildcard-scope",
        phase: "implementation",
      } satisfies EventContext,
      project: "auto-workflow-evidence-gate-canary",
      source: "claude-desktop",
      summary: "Wildcard scope falls back to byte-identical task-only history",
      taskId,
      taskType: "implementation",
    });

    storage.events.push(
      buildEnvelope(
        {
          content: "Lesson under canary project that should not surface under wildcard scope.",
          context: {
            memory_kind: "lesson",
            phase: "close",
            task_id: taskId,
          },
          project: "auto-workflow-evidence-gate-canary",
          source: "claude-desktop",
          type: "lesson",
        },
      ),
    );

    const listed = await tasks.listTasks({
      project: "*",
      status: "all",
      taskId,
    });

    expect(listed.tasks).toHaveLength(1);
    const eventTypes = listed.tasks[0]?.events.map((event) => event.type) ?? [];
    expect(eventTypes).not.toContain("lesson");
    expect(eventTypes).toContain("task_start");
  });

  test("replay surfaces lifecycle fields on TaskView", async () => {
    const { tasks } = createServices();
    const taskId = "task-lifecycle-view";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-7",
        depends_on: ["dep-a", "dep-b"],
        parent_task_id: "parent-1",
        phase: "implementation",
        required_evidence: ["diff_link", "review_note"],
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implement lifecycle surface",
      taskId,
      taskType: "implementation",
    });

    await tasks.updateTask({
      content: "Review requested with evidence.",
      context: {
        evidence: ["diff_link"],
        phase: "review",
        review_for: taskId,
      } satisfies EventContext,
      source: "claude-code",
      status: "rework",
      taskId,
    });

    const listed = await tasks.listTasks({
      status: "all",
      taskId,
    });

    expect(listed.tasks).toHaveLength(1);
    expect(listed.tasks[0]).toEqual(
      expect.objectContaining({
        decisionRef: "ADR-7",
        dependsOn: ["dep-a", "dep-b"],
        evidence: ["diff_link"],
        parentTaskId: "parent-1",
        phase: "review",
        requiredEvidence: ["diff_link", "review_note"],
        reviewFor: taskId,
        status: "rework",
      }),
    );
  });

  test("completion gate rejects completed status for canary project when required evidence is missing", async () => {
    const { tasks } = createServices();
    const taskId = "task-missing-evidence";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-missing-evidence",
        phase: "implementation",
        required_evidence: ["diff_link", "review_note"],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Need evidence before close",
      taskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Mark complete too early.",
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        status: "completed",
        taskId,
      }),
      {
        status: 422,
        message: "Task cannot be completed until all required_evidence entries are present.",
      },
    );
  });

  test("completion gate does not enforce missing evidence outside rollout projects", async () => {
    const { tasks } = createServices();
    const taskId = "task-local-missing-evidence";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-local-missing-evidence",
        phase: "implementation",
        required_evidence: ["diff_link", "review_note"],
      } satisfies EventContext,
      project: "operator-selected-project",
      source: "claude-code",
      summary: "Local can still close before evidence gate rollout",
      taskId,
    });

    const completed = await tasks.updateTask({
      content: "Completed before evidence gate rollout.",
      project: "operator-selected-project",
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
    expect(completed.project).toBe("operator-selected-project");
  });

  test("completion gate accepts completed status for canary project when required evidence is present", async () => {
    const { tasks } = createServices();
    const taskId = "task-with-evidence";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-with-evidence",
        phase: "implementation",
        required_evidence: ["diff_link", "review_note"],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Can close once evidence exists",
      taskId,
    });

    const completed = await tasks.updateTask({
      content: "Completed with evidence.",
      context: {
        evidence: ["diff_link", "review_note"],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
    expect(completed.context?.evidence).toEqual(["diff_link", "review_note"]);
  });

  test("completion gate rejects structured lifecycle gate evidence without matching context object", async () => {
    const { tasks } = createServices();
    const taskId = "task-missing-research-gate-object";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-missing-research-gate-object",
        phase: "implementation",
        required_evidence: ["research_gate_v1"],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Need structured research gate evidence before close",
      taskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Completed with only the research evidence string.",
        context: {
          evidence: ["research_gate_v1"],
        } satisfies EventContext,
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        status: "completed",
        taskId,
      }),
      {
        status: 422,
        message:
          "Task cannot be completed until structured lifecycle gate evidence includes its matching context object.",
      },
    );
  });

  test("completion gate accepts structured lifecycle gate evidence with matching context object", async () => {
    const { tasks } = createServices();
    const taskId = "task-with-research-gate-object";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-with-research-gate-object",
        phase: "implementation",
        required_evidence: ["research_gate_v1"],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Can close once research gate evidence exists",
      taskId,
    });

    const completed = await tasks.updateTask({
      content: "Completed with structured research gate evidence.",
      context: {
        evidence: ["research_gate_v1"],
        research_gate_v1: {
          fit_decision: "Use the SDK as a runner spike only.",
          revalidation_rule: "Re-check official docs before runner implementation changes.",
          sources: ["https://learn.microsoft.com/agents"],
          version_capture: "Microsoft.Agents.AI.Foundry prerelease checked for this task.",
        },
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
    expect(completed.context?.research_gate_v1).toEqual(
      expect.objectContaining({
        fit_decision: "Use the SDK as a runner spike only.",
      }),
    );
  });

  test("completion gate rejects graph-backed evidence without task-scoped graph events", async () => {
    const { tasks } = createServices();
    const taskId = "task-missing-graph-evidence";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-missing-graph-evidence",
        phase: "implementation",
        required_evidence: ["code_change", "code_graph_updated"],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Need graph-backed evidence before close",
      taskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Completed with claimed graph evidence but no graph event.",
        context: {
          evidence: ["code_change", "code_graph_updated"],
        } satisfies EventContext,
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        status: "completed",
        taskId,
      }),
      {
        status: 422,
        message:
          "Task cannot be completed until graph-backed required_evidence entries have matching Runtime graph events.",
      },
    );
  });

  test("completion gate accepts graph-backed evidence with task-scoped graph events", async () => {
    const { storage, tasks } = createServices();
    const taskId = "task-with-graph-evidence";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-with-graph-evidence",
        phase: "implementation",
        required_evidence: [
          "code_change",
          "code_graph_updated",
          "doc_graph_updated",
          "doc_code_bridge_updated",
        ],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Can close once graph-backed evidence exists",
      taskId,
    });

    storage.events.push(
      buildEnvelope({
        content: "Task touched the Runtime task guard implementation.",
        context: {
          kind: "file",
          node_id: "code:services/runtime/src/features/tasks/task-completion-guards.ts",
          task_id: taskId,
        },
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        type: "code_node",
      }),
      buildEnvelope({
        content: "Task updated the forced discipline operations contract.",
        context: {
          kind: "operations_doc",
          node_id: "doc:docs/operations/forced-code-doc-discipline.md",
          task_id: taskId,
        },
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        type: "doc_node",
      }),
      buildEnvelope({
        content: "Bridge forced discipline documentation to the Runtime guard implementation.",
        context: {
          from_node_id: "doc:docs/operations/forced-code-doc-discipline.md",
          from_node_kind: "doc",
          relation: "governs",
          task_id: taskId,
          to_node_id: "code:services/runtime/src/features/tasks/task-completion-guards.ts",
          to_node_kind: "code",
        },
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        type: "bridge_edge",
      }),
    );

    const completed = await tasks.updateTask({
      content: "Completed with graph-backed evidence.",
      context: {
        evidence: [
          "code_change",
          "code_graph_updated",
          "doc_graph_updated",
          "doc_code_bridge_updated",
        ],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
  });

  test("runtime current-source gate rejects canary completion when Runtime image is stale", async () => {
    const { tasks } = createServices({
      runtimeCurrentSource: {
        diagnostic: "Runtime image datacore-local-runtime:0.0.0-test is not traceable.",
        image: "datacore-local-runtime:0.0.0-test",
        status: "drifted",
        version: "0.0.0-test",
      },
    });
    const taskId = "task-stale-runtime-closeout";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-stale-runtime-closeout",
        phase: "implementation",
        // Explicit opt-out (Wave-1 Gap 3): these tests isolate the
        // current-source gate; without this, the materialized
        // implementation evidence default fires first.
        required_evidence: [],
      } satisfies EventContext,
      project: RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Canary closeout requires current source",
      taskId,
    });

    try {
      await tasks.updateTask({
        content: "Complete while Runtime is stale.",
        project: RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        status: "completed",
        taskId,
      });
      throw new Error("Expected Runtime current-source gate rejection.");
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (!isDatacoreError(error)) {
        throw error;
      }

      expect(error.status).toBe(422);
      expect(error.message).toBe(
        "Task cannot be completed until the Runtime reports it is running current source.",
      );
      expect(error.detail).toEqual(
        expect.objectContaining({
          parameter: "status",
          readiness_blocker: "runtime_current_source_required",
          remediation: expect.objectContaining({
            remediation_kind: "runtime_image_stale",
          }),
          runtime_current_source_status: "drifted",
          runtime_image: "datacore-local-runtime:0.0.0-test",
          runtime_version: "0.0.0-test",
          task_id: taskId,
        }),
      );
    }
  });

  test("runtime current-source gate accepts canary completion when Runtime is current source", async () => {
    const { tasks } = createServices({
      runtimeCurrentSource: {
        image: "datacore-local-runtime:0.0.0-test-a1b2c3d",
        status: "current-source",
        version: "0.0.0-test",
      },
    });
    const taskId = "task-current-runtime-closeout";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-current-runtime-closeout",
        phase: "implementation",
        // Explicit opt-out (Wave-1 Gap 3): isolates the current-source
        // gate from the materialized implementation evidence default.
        required_evidence: [],
      } satisfies EventContext,
      project: RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Canary closeout sees current source",
      taskId,
    });

    const completed = await tasks.updateTask({
      content: "Complete after Runtime current-source proof.",
      project: RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
    expect(completed.project).toBe(RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT);
  });

  test("runtime current-source gate preserves non-canary completion while Runtime status is unknown", async () => {
    const { tasks } = createServices({
      runtimeCurrentSource: {
        diagnostic: "Runtime image was not configured.",
        status: "unknown",
        version: "0.0.0-test",
      },
    });
    const taskId = "task-non-canary-runtime-unknown";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-non-canary-runtime-unknown",
        phase: "implementation",
      } satisfies EventContext,
      project: "operator-selected-project",
      source: "claude-code",
      summary: "Non-canary remains ungated",
      taskId,
    });

    const completed = await tasks.updateTask({
      content: "Complete outside current-source rollout.",
      project: "operator-selected-project",
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
    expect(completed.project).toBe("operator-selected-project");
  });

  // Every event write must name its project, in every project. This has been
  // unconditional since runtime 0.1.9 (strict project enforcement, 0acd3b3);
  // the per-project DATACORE_REQUIRE_EXPLICIT_PROJECT_PROJECTS gate that
  // outlived it was never consulted and has been removed.
  test("event writes without a project are refused in every project", async () => {
    for (const defaultProject of [DEFAULT_PROJECT, "auto-workflow-evidence-gate-canary", "operator-selected-project"]) {
      const { rawTasks } = createServices({ defaultProject });

      await expectDatacoreError(
        rawTasks.startTask({
          source: "claude-code",
          summary: "Project must be selected by the door keeper",
          taskId: "task-missing-project",
        }),
        {
          status: 422,
          message: 'Field "project" is required.',
        },
      );
    }
  });

  test("event writes that name their project land", async () => {
    const { tasks } = createServices();

    const started = await tasks.startTask({
      project: "operator-selected-project",
      source: "claude-code",
      summary: "Explicit project",
      taskId: "task-explicit-project",
    });

    expect(started.project).toBe("operator-selected-project");
    expect(started.type).toBe("task_start");
  });

  test("close completion requires linked lesson capture", async () => {
    const { storage, tasks } = createServices();
    const taskId = "task-close-needs-lesson";

    await tasks.startTask({
      context: {
        phase: "close",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Close only after lesson capture",
      taskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Close without lesson.",
        context: {
          phase: "close",
        } satisfies EventContext,
        source: "claude-code",
        status: "completed",
        taskId,
      }),
      {
        status: 422,
        message: "Close tasks cannot be completed until a lesson event links to the task.",
      },
    );

    storage.events.push(
      buildEnvelope(
        {
          content: "Closing lesson captured for future warm-start.",
          context: {
            memory_kind: "lesson",
            phase: "close",
            task_id: taskId,
          },
          project: DEFAULT_PROJECT,
          source: "claude-code",
          type: "lesson",
        },
      ),
    );

    const completed = await tasks.updateTask({
      content: "Closed after linked lesson capture.",
      context: {
        phase: "close",
      } satisfies EventContext,
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
  });

  test("completion gate blocks event-backed lesson_ref until a task-linked lesson event exists", async () => {
    const { storage, tasks } = createServices();
    const taskId = "task-lesson-ref-event-backed";

    await tasks.startTask({
      context: {
        decision_ref: "ADR-task-lesson-ref-event-backed",
        phase: "implementation",
        required_evidence: ["lesson_ref"],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Lesson capture required as declared evidence",
      taskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Declared lesson_ref evidence but no lesson event exists yet.",
        context: {
          evidence: ["lesson_ref"],
          phase: "implementation",
        } satisfies EventContext,
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        status: "completed",
        taskId,
      }),
      {
        status: 422,
        message:
          "Task cannot be completed until event-backed required_evidence entries have matching task-linked Runtime events.",
      },
    );

    storage.events.push(
      buildEnvelope(
        {
          content: "Lesson captured during implementation, linked via metadata scope.",
          context: {
            metadata: {
              task_id: taskId,
            },
            phase: "implementation",
          },
          project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
          source: "claude-code",
          type: "lesson",
        },
      ),
    );

    const completed = await tasks.updateTask({
      content: "Completed once the task-linked lesson event exists.",
      context: {
        evidence: ["lesson_ref"],
        phase: "implementation",
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
  });

  test("close lesson capture accepts lessons linked through metadata task scope", async () => {
    const { storage, tasks } = createServices();
    const taskId = "task-close-metadata-scoped-lesson";

    await tasks.startTask({
      context: {
        phase: "close",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Close with metadata-scoped lesson linkage",
      taskId,
    });

    storage.events.push(
      buildEnvelope(
        {
          content: "Closing lesson linked through context.metadata.task_id only.",
          context: {
            memory_kind: "lesson",
            metadata: {
              task_id: taskId,
            },
            phase: "close",
          },
          project: DEFAULT_PROJECT,
          source: "claude-code",
          type: "lesson",
        },
      ),
    );

    const completed = await tasks.updateTask({
      content: "Closed after metadata-scoped lesson capture.",
      context: {
        phase: "close",
      } satisfies EventContext,
      source: "claude-code",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
  });


});
