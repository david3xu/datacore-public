import { describe, expect, test } from "bun:test";

import { FrontDoorRoutingExplanationService } from "../../src/features/front-door/routing-explanations.ts";

describe("FrontDoorRoutingExplanationService", () => {
  test("returns normalized route explanation from the latest coordination escalation", async () => {
    const service = new FrontDoorRoutingExplanationService(
      {
        async listEvents(input: Record<string, unknown>) {
          expect(input).toEqual({
            limit: 20,
            project: "project-a",
            type: "coordination_escalated",
          });
          return {
            results: [
              {
                context: {
                  dispatch_rationale_code: "route_not_found",
                  dispatch_rationale_detail: "No executor profile matched task task-1.",
                  dispatch_rationale_remediation: {
                    action_required: "Register a matching profile.",
                    remediation_kind: "executor_profile_zero_match",
                  },
                  dispatch_rationale_target_agent: "registered-but-unroutable-worker",
                  dispatch_rationale_task_phase: "implementation",
                  dispatch_rationale_task_type: "feature",
                  work_id: "task-1",
                },
                timestamp: "2026-05-09T20:00:00.000Z",
                type: "coordination_escalated",
              },
            ],
          };
        },
      } as any,
    );

    const result = await service.explain({
      project: "project-a",
      taskId: "task-1",
    });

    expect(result).toEqual({
      dispatch_rationale_code: "route_not_found",
      dispatch_rationale_detail: "No executor profile matched task task-1.",
      dispatch_rationale_remediation: {
        action_required: "Register a matching profile.",
        remediation_kind: "executor_profile_zero_match",
      },
      dispatch_rationale_target_agent: "registered-but-unroutable-worker",
      dispatch_rationale_task_phase: "implementation",
      dispatch_rationale_task_type: "feature",
      source_event_type: "coordination_escalated",
      timestamp: "2026-05-09T20:00:00.000Z",
    });
  });
});
