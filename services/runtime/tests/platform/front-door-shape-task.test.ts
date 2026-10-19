import { describe, expect, test } from "bun:test";

import { FrontDoorShapeTaskService } from "../../src/features/front-door/shape-task.ts";

describe("FrontDoorShapeTaskService", () => {
  test("reports missing implementation readiness and suggested context additions", async () => {
    const service = new FrontDoorShapeTaskService(
      {
        async getTask() {
          return {
            decisionRef: undefined,
            dependsOn: [],
            phase: "implementation",
            project: "project-a",
            requiredEvidence: [],
            reviewFor: undefined,
            reworkOf: undefined,
            summary: "Shape me before execution",
            taskId: "task-shape-1",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: {
              blockers: [
                {
                  category: "missing_decision_readiness",
                  reason: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
                },
              ],
            },
            recommended_next_action: {
              action: "resolve_blocker",
              reason: "Record or link the required decision/design readiness before implementation can proceed.",
            },
            workflow_failure_summary: {
              category: "lifecycle_blocked",
              code: "missing_decision_readiness",
              detail: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
              next_step: "Record or link the required design/decision readiness before implementation continues.",
              owner: "runtime",
              summary: "Blocked by lifecycle readiness: design or decision linkage is still missing.",
            },
          };
        },
      } as any,
      {} as any,
    );

    const result = await service.shapeTaskForExecution({ taskId: "task-shape-1" });

    expect(result).toEqual({
      front_door_action: "shape_task_for_execution",
      missing_readiness_requirements: ["decision_ref or linked design/decision task"],
      phase: "implementation",
      project: "project-a",
      recommended_next_action: {
        action: "resolve_blocker",
        reason: "Record or link the required decision/design readiness before implementation can proceed.",
      },
      shape_ready: false,
      suggested_context_additions: ["decision_ref", "depends_on", "required_evidence"],
      suggested_required_evidence: [
        "code_change",
        "test_output",
        "code_graph_updated",
        "source_of_truth_checked",
        "hardcoded_coupling_checked",
        "fallback_behavior_checked",
      ],
      summary: "Shape me before execution",
      task_id: "task-shape-1",
      workspace_intent: null,
      workflow_failure_summary: {
        category: "lifecycle_blocked",
        code: "missing_decision_readiness",
        detail: "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
        next_step: "Record or link the required design/decision readiness before implementation continues.",
        owner: "runtime",
        summary: "Blocked by lifecycle readiness: design or decision linkage is still missing.",
      },
    });
  });

  test("embeds review handoff context when shaping review/rework work", async () => {
    const service = new FrontDoorShapeTaskService(
      {
        async getTask() {
          return {
            decisionRef: "ADR-review",
            dependsOn: ["impl-1"],
            phase: "review",
            project: "project-a",
            requiredEvidence: ["review_note"],
            reviewFor: "impl-1",
            reworkOf: undefined,
            summary: "Review handoff task",
            taskId: "task-shape-review",
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: { blockers: [] },
            recommended_next_action: {
              action: "record_review_verdict",
              reason: "Review-phase work should end with an explicit review verdict.",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
      {
        async handoffOf() {
          return {
            review_handoff: {
              blockers: [],
              decision_ref: "ADR-review",
              depends_on: ["impl-1"],
              evidence: [],
              latest_review_verdict: null,
              required_evidence: ["review_note"],
              review_for: "impl-1",
              rework_of: null,
            },
          };
        },
      } as any,
    );

    const result = await service.shapeTaskForExecution({ taskId: "task-shape-review" });

    expect(result).toEqual({
      front_door_action: "shape_task_for_execution",
      missing_readiness_requirements: [],
      phase: "review",
      project: "project-a",
      recommended_next_action: {
        action: "record_review_verdict",
        reason: "Review-phase work should end with an explicit review verdict.",
      },
      review_handoff: {
        blockers: [],
        decision_ref: "ADR-review",
        depends_on: ["impl-1"],
        evidence: [],
        latest_review_verdict: null,
        required_evidence: ["review_note"],
        review_for: "impl-1",
        rework_of: null,
      },
      shape_ready: true,
      suggested_context_additions: [],
      suggested_required_evidence: [],
      summary: "Review handoff task",
      task_id: "task-shape-review",
      workspace_intent: null,
      workflow_failure_summary: null,
    });
  });

  test("does not suggest code evidence defaults for scratch-artifact tasks", async () => {
    const service = new FrontDoorShapeTaskService(
      {
        async getTask() {
          return {
            decisionRef: "ADR-scratch-artifact",
            dependsOn: ["design-scratch-artifact"],
            phase: "implementation",
            project: "project-a",
            requiredEvidence: [],
            reviewFor: undefined,
            reworkOf: undefined,
            summary: "Create a one-off smoke artifact",
            taskId: "task-scratch-artifact",
            workspaceIntent: { kind: "scratch_artifact" },
          };
        },
      } as any,
      {
        async nextActionOf() {
          return {
            lifecycle_readiness: { blockers: [] },
            recommended_next_action: {
              action: "wake_worker",
              reason: "Worker is ready.",
            },
            workflow_failure_summary: null,
          };
        },
      } as any,
      {} as any,
    );

    const result = await service.shapeTaskForExecution({ taskId: "task-scratch-artifact" });
    expect(result.suggested_context_additions).toEqual([]);
    expect(result.suggested_required_evidence).toEqual([]);
  });
});
