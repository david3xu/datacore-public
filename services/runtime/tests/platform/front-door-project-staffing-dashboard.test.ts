import { describe, expect, test } from "bun:test";

import { FrontDoorProjectStaffingDashboardService } from "../../src/features/front-door/project-staffing-dashboard.ts";

describe("FrontDoorProjectStaffingDashboardService", () => {
  test("summarizes staffing mismatch tasks and hotspots from the project queue", async () => {
    const service = new FrontDoorProjectStaffingDashboardService(
      {
        async summarizeQueue(input: Record<string, unknown>) {
          expect(input).toEqual({
            project: undefined,
            taskLimit: undefined,
          });
          return {
            front_door_action: "project_workflow_queue",
            project: "project-a",
            total_active_tasks: 5,
            lifecycle_blocked_tasks: [
              {
                assigned_to: "reviewer-only",
                phase: "implementation",
                status: "blocked",
                summary: "Assigned reviewer on implementation",
                task_id: "task-phase-mismatch",
                task_type: "feature",
                updated_at: "2026-05-09T19:00:00.000Z",
                workflow_failure_summary: {
                  category: "routing_blocked",
                  code: "assigned_worker_phase_mismatch",
                  detail: "Assigned worker reviewer-only does not advertise support for phase implementation.",
                  next_step: "Reassign the task to a worker that advertises support for this phase, or update the worker registry.",
                  owner: "runtime",
                  summary: "Blocked by phase/role mismatch: the assigned worker does not advertise support for this phase.",
                },
              },
            ],
            routing_blocked_tasks: [
              {
                assigned_to: "registered-but-unroutable-worker",
                phase: "implementation",
                status: "blocked",
                summary: "No matching executor route",
                task_id: "task-route-missing",
                task_type: "feature",
                updated_at: "2026-05-09T19:10:00.000Z",
                route_explanation: {
                  dispatch_rationale_code: "route_not_found",
                  dispatch_rationale_detail: "No executor profile matched task task-route-missing.",
                  dispatch_rationale_target_agent: "registered-but-unroutable-worker",
                  dispatch_rationale_task_phase: "implementation",
                  dispatch_rationale_task_type: "feature",
                  source_event_type: "coordination_escalated",
                  timestamp: "2026-05-09T19:11:00.000Z",
                },
                workflow_failure_summary: {
                  category: "routing_blocked",
                  code: "route_not_found",
                  detail: "No executor profile matched task task-route-missing.",
                  next_step: "Change the assignee or add a matching executor profile for this task.",
                  owner: "coordinator",
                  source_event_type: "coordination_escalated",
                  summary: "Blocked by Coordinator routing: no executor profile matches the task.",
                },
              },
            ],
          };
        },
      } as any,
    );

    const result = await service.summarizeStaffing({});

    expect(result).toEqual({
      front_door_action: "project_staffing_dashboard",
      project: "project-a",
      staffing_hotspots: ["no_matching_worker_or_route", "phase_support_mismatch"],
      staffing_mismatch_tasks: [
        {
          assigned_to: "registered-but-unroutable-worker",
          phase: "implementation",
          route_explanation: {
            dispatch_rationale_code: "route_not_found",
            dispatch_rationale_detail: "No executor profile matched task task-route-missing.",
            dispatch_rationale_target_agent: "registered-but-unroutable-worker",
            dispatch_rationale_task_phase: "implementation",
            dispatch_rationale_task_type: "feature",
            source_event_type: "coordination_escalated",
            timestamp: "2026-05-09T19:11:00.000Z",
          },
          status: "blocked",
          summary: "No matching executor route",
          task_id: "task-route-missing",
          task_type: "feature",
          updated_at: "2026-05-09T19:10:00.000Z",
          workflow_failure_summary: {
            category: "routing_blocked",
            code: "route_not_found",
            detail: "No executor profile matched task task-route-missing.",
            next_step: "Change the assignee or add a matching executor profile for this task.",
            owner: "coordinator",
            source_event_type: "coordination_escalated",
            summary: "Blocked by Coordinator routing: no executor profile matches the task.",
          },
        },
        {
          assigned_to: "reviewer-only",
          phase: "implementation",
          status: "blocked",
          summary: "Assigned reviewer on implementation",
          task_id: "task-phase-mismatch",
          task_type: "feature",
          updated_at: "2026-05-09T19:00:00.000Z",
          workflow_failure_summary: {
            category: "routing_blocked",
            code: "assigned_worker_phase_mismatch",
            detail: "Assigned worker reviewer-only does not advertise support for phase implementation.",
            next_step: "Reassign the task to a worker that advertises support for this phase, or update the worker registry.",
            owner: "runtime",
            summary: "Blocked by phase/role mismatch: the assigned worker does not advertise support for this phase.",
          },
        },
      ],
      total_active_tasks: 5,
      visible_queue: {
        front_door_action: "project_workflow_queue",
        project: "project-a",
        total_active_tasks: 5,
        lifecycle_blocked_tasks: [
          {
            assigned_to: "reviewer-only",
            phase: "implementation",
            status: "blocked",
            summary: "Assigned reviewer on implementation",
            task_id: "task-phase-mismatch",
            task_type: "feature",
            updated_at: "2026-05-09T19:00:00.000Z",
            workflow_failure_summary: {
              category: "routing_blocked",
              code: "assigned_worker_phase_mismatch",
              detail: "Assigned worker reviewer-only does not advertise support for phase implementation.",
              next_step: "Reassign the task to a worker that advertises support for this phase, or update the worker registry.",
              owner: "runtime",
              summary: "Blocked by phase/role mismatch: the assigned worker does not advertise support for this phase.",
            },
          },
        ],
        routing_blocked_tasks: [
          {
            assigned_to: "registered-but-unroutable-worker",
            phase: "implementation",
            status: "blocked",
            summary: "No matching executor route",
            task_id: "task-route-missing",
            task_type: "feature",
            updated_at: "2026-05-09T19:10:00.000Z",
            route_explanation: {
              dispatch_rationale_code: "route_not_found",
              dispatch_rationale_detail: "No executor profile matched task task-route-missing.",
              dispatch_rationale_target_agent: "registered-but-unroutable-worker",
              dispatch_rationale_task_phase: "implementation",
              dispatch_rationale_task_type: "feature",
              source_event_type: "coordination_escalated",
              timestamp: "2026-05-09T19:11:00.000Z",
            },
            workflow_failure_summary: {
              category: "routing_blocked",
              code: "route_not_found",
              detail: "No executor profile matched task task-route-missing.",
              next_step: "Change the assignee or add a matching executor profile for this task.",
              owner: "coordinator",
              source_event_type: "coordination_escalated",
              summary: "Blocked by Coordinator routing: no executor profile matches the task.",
            },
          },
        ],
      },
    });
  });
});
