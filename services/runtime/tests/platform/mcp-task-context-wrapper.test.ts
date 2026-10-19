import { describe, expect, test } from "bun:test";

import type { StoredEvent } from "../../src/platform/events/envelope.ts";
import type { AuthenticatedRequestIdentity } from "../../src/platform/identity/index.ts";
import { dispatchFrontDoorToolCall } from "../../src/transport/mcp/front-door-tools.ts";
import { dispatchTaskToolCall } from "../../src/transport/mcp/task-tools.ts";
import type { McpHandlerDependencies } from "../../src/transport/mcp/tool-types.ts";
import {
  createToolResult,
  readObject,
  readOptionalContext,
  readOptionalInteger,
  readOptionalString,
  readOptionalStringArray,
  readOptionalWorkerStateFilter,
  readRequiredString,
} from "../../src/transport/mcp/mcp-helpers.ts";

const CANARY_PROJECT = "auto-workflow-evidence-gate-canary";
const DEFAULT_PROJECT = "non-canary-default";
const SOURCE = "mcp-task-context-test";
const IDENTITY: AuthenticatedRequestIdentity = {
  agentId: SOURCE,
  authMode: "agent_token",
  scopes: ["tasks:write"],
};

const helpers = {
  createToolResult,
  readObject,
  readOptionalContext,
  readOptionalInteger,
  readOptionalString,
  readOptionalStringArray,
  readOptionalWorkerStateFilter,
  readRequiredString,
};

function eventFromInput(
  input: { readonly content?: string; readonly context?: Record<string, unknown>; readonly project?: string },
  type: StoredEvent["type"],
): StoredEvent {
  return {
    content: input.content ?? "task context wrapper test",
    context: input.context,
    eventId: "019e16cf-0000-7000-8000-000000000001",
    project: input.project ?? DEFAULT_PROJECT,
    source: SOURCE,
    timestamp: "2026-05-11T11:00:00.000Z",
    type,
  };
}

function dependenciesWithTaskService(taskService: Record<string, unknown>): McpHandlerDependencies {
  return {
    defaultProject: DEFAULT_PROJECT,
    mcpSchemaAuditGateProjects: [CANARY_PROJECT],
    tasksService: taskService,
  } as unknown as McpHandlerDependencies;
}

describe("MCP task context wrapper schema audit remediation", () => {
  test("start_task round-trips canary-gated dedicated task context fields", async () => {
    let captured: Record<string, unknown> | undefined;
    const dependencies = dependenciesWithTaskService({
      startTask: async (input: Record<string, unknown>) => {
        captured = input;
        return eventFromInput(input, "task_start");
      },
    });

    await dispatchTaskToolCall(
      {
        arguments: {
          decision_ref: "019e16c2-756f",
          depends_on: ["upstream-task"],
          evidence: ["design_note"],
          metadata: { audit: "direct-start-task" },
          parent_task_id: "parent-task",
          phase: "review",
          project: CANARY_PROJECT,
          required_evidence: ["design_note", "test_output"],
          review_for: "implementation-task",
          source: SOURCE,
          summary: "review task",
          task_id: "review-task",
        },
        name: "start_task",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    expect(captured?.context).toEqual({
      decision_ref: "019e16c2-756f",
      depends_on: ["upstream-task"],
      evidence: ["design_note"],
      metadata: { audit: "direct-start-task" },
      parent_task_id: "parent-task",
      required_evidence: ["design_note", "test_output"],
      review_for: "implementation-task",
    });
  });

  test("start_task honours established fields everywhere; schema-audit fields stay gated", async () => {
    let captured: Record<string, unknown> | undefined;
    const dependencies = dependenciesWithTaskService({
      startTask: async (input: Record<string, unknown>) => {
        captured = input;
        return eventFromInput(input, "task_start");
      },
    });

    await dispatchTaskToolCall(
      {
        arguments: {
          decision_ref: "hidden-outside-canary",
          evidence: ["design_note"],
          project: "ordinary-project",
          required_evidence: [],
          review_for: "implementation-task",
          source: SOURCE,
          summary: "ordinary task",
          task_id: "ordinary-task",
        },
        name: "start_task",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    // Same rule as update_task: established fields always pass through, and an
    // explicit empty required_evidence survives as the opt-out. decision_ref is
    // a schema-audit field, so it stays behind DATACORE_MCP_SCHEMA_AUDIT_GATE_PROJECTS.
    expect(captured?.context).toEqual({
      evidence: ["design_note"],
      required_evidence: [],
      review_for: "implementation-task",
    });
  });

  test("update_task round-trips newly dedicated task context fields only for canary projects", async () => {
    const captured: Record<string, unknown>[] = [];
    const dependencies = dependenciesWithTaskService({
      updateTask: async (input: Record<string, unknown>) => {
        captured.push(input);
        return eventFromInput(input, "task_update");
      },
    });

    await dispatchTaskToolCall(
      {
        arguments: {
          content: "canary update",
          decision_ref: "019e16c2-756f",
          depends_on: ["dependency"],
          escalation_reason: "schema audit",
          evidence: ["code_change"],
          executor_profile_id: "codex-gpt-5.4",
          project: CANARY_PROJECT,
          rework_of: "review-task",
          source: SOURCE,
          status: "in_progress",
          task_id: "canary-task",
        },
        name: "update_task",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    await dispatchTaskToolCall(
      {
        arguments: {
          content: "non-canary update",
          decision_ref: "hidden-outside-canary",
          evidence: ["code_change"],
          project: "ordinary-project",
          source: SOURCE,
          status: "in_progress",
          task_id: "ordinary-task",
        },
        name: "update_task",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    expect(captured[0]?.context).toEqual({
      decision_ref: "019e16c2-756f",
      depends_on: ["dependency"],
      escalation_reason: "schema audit",
      evidence: ["code_change"],
      executor_profile_id: "codex-gpt-5.4",
      rework_of: "review-task",
    });
    expect(captured[1]?.context).toEqual({ evidence: ["code_change"] });
    expect(captured[1]?.context).not.toHaveProperty("decision_ref");
  });

  test("write tools can return minimal acknowledgements without echoing content/context", async () => {
    const capturedLogEventInputs: Record<string, unknown>[] = [];
    const dependencies = {
      ...dependenciesWithTaskService({
        updateTask: async (input: Record<string, unknown>) =>
          eventFromInput(input, "task_update"),
      }),
      memoryService: {
        // log_event writes through appendExternalEvent (the guarded external path).
        appendExternalEvent: async (input: Record<string, unknown>) => {
          capturedLogEventInputs.push(input);
          return eventFromInput(input, input.type as StoredEvent["type"]);
        },
      },
    } as unknown as McpHandlerDependencies;

    const updateResult = await dispatchTaskToolCall(
      {
        arguments: {
          content: "large update body that should not be echoed",
          response_mode: "minimal",
          source: SOURCE,
          status: "in_progress",
          task_id: "minimal-task",
        },
        name: "update_task",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    expect(updateResult?.structuredContent).toEqual({
      event_id: "019e16cf-0000-7000-8000-000000000001",
      project: DEFAULT_PROJECT,
      source: SOURCE,
      timestamp: "2026-05-11T11:00:00.000Z",
      type: "task_update",
    });
    expect(updateResult?.structuredContent).not.toHaveProperty("content");
    expect(updateResult?.structuredContent).not.toHaveProperty("context");

    const logResult = await dispatchTaskToolCall(
      {
        arguments: {
          content: "large lesson body that should not be echoed",
          response_mode: "minimal",
          source: SOURCE,
          type: "lesson",
        },
        name: "log_event",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    expect(logResult?.structuredContent).toEqual({
      event_id: "019e16cf-0000-7000-8000-000000000001",
      project: DEFAULT_PROJECT,
      source: SOURCE,
      timestamp: "2026-05-11T11:00:00.000Z",
      type: "lesson",
    });
    expect(capturedLogEventInputs[0]).not.toHaveProperty("response_mode");
  });

  test("read tools can return compact worker projections", async () => {
    const dependencies = {
      ...dependenciesWithTaskService({
        getTaskTeamState: async () => ({
          currentAssignedTo: undefined,
          eligibleWorkers: [
            {
              agentId: "codex-worker@gpt-6-luna",
              cli: "codex",
              lastHeartbeatAt: "2026-05-11T11:00:00.000Z",
              live: true,
              livenessReason: "Noisy reason omitted in compact mode",
              livenessState: "heartbeat_live",
              modelAlias: "gpt-6-luna",
              registered: true,
              staleAfterSeconds: 30,
            },
          ],
          latestActionRequest: undefined,
          latestReviewVerdict: undefined,
          lease: undefined,
          lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
          phase: "implementation",
          project: DEFAULT_PROJECT,
          reviewFor: undefined,
          reworkOf: undefined,
          status: "created",
          summary: "compact team state",
          taskId: "compact-task",
          taskType: undefined,
          wakeReadiness: { reason: "ready", state: "ready" },
          workerPresenceSource: { status: "loaded" },
        }),
      }),
      workersService: {
        // ADR 0028: get_workers resolves one snapshot through table state before
        // reading, so the double provides it. The snapshot is unused here because
        // listWorkers is stubbed outright.
        resolveSnapshot: async () => ({ presence: { status: "loaded" }, registry: { status: "loaded" }, workers: [] }),
        listWorkers: () => ({
          count: 1,
          presenceSource: {
            contract: "launcher_session_heartbeat_v1",
            liveCount: 1,
            path: "/tmp/presence.json",
            status: "loaded",
          },
          registrySource: {
            path: "/tmp/registry.json",
            status: "loaded",
            workerCount: 2,
          },
          stateFilter: "live",
          workers: [
            {
              agentId: "codex-worker@gpt-6-luna",
              cli: "codex",
              live: true,
              livenessReason: "Noisy reason omitted in compact mode",
              livenessState: "heartbeat_live",
              modelAlias: "gpt-6-luna",
              registered: true,
            },
          ],
        }),
      },
    } as unknown as McpHandlerDependencies;

    const teamStateResult = await dispatchTaskToolCall(
      {
        arguments: {
          response_mode: "compact",
          task_id: "compact-task",
        },
        name: "get_task_team_state",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    expect(teamStateResult?.structuredContent).toMatchObject({
      eligible_workers: [
        {
          agent_id: "codex-worker@gpt-6-luna",
          cli: "codex",
          live: true,
          liveness_state: "heartbeat_live",
          model_alias: "gpt-6-luna",
        },
      ],
      eligible_workers_summary: {
        by_liveness_state: { heartbeat_live: 1 },
        live_count: 1,
        registered_count: 1,
        total: 1,
      },
    });
    expect((teamStateResult?.structuredContent as Record<string, unknown>).eligible_workers)
      .not.toEqual([
        expect.objectContaining({ liveness_reason: expect.any(String) }),
      ]);

    const workersResult = await dispatchTaskToolCall(
      {
        arguments: {
          response_mode: "compact",
          state: "live",
        },
        name: "get_workers",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    expect(workersResult?.structuredContent).toMatchObject({
      worker_summary: {
        by_liveness_state: { heartbeat_live: 1 },
        live_count: 1,
        registered_count: 2,
        total: 1,
      },
      workers: [
        {
          agent_id: "codex-worker@gpt-6-luna",
          cli: "codex",
          live: true,
          liveness_state: "heartbeat_live",
          model_alias: "gpt-6-luna",
        },
      ],
    });
  });

  test("front-door write wrappers pass response_mode to response serializers", async () => {
    const captured: Record<string, unknown>[] = [];
    const dependencies = {
      frontDoorActionsService: {
        sendToReview: async (input: Record<string, unknown>) => {
          captured.push(input);
          return { front_door_action: "send_to_review" };
        },
        wakeWorker: async (input: Record<string, unknown>) => {
          captured.push(input);
          return { front_door_action: "wake_worker" };
        },
      },
    } as unknown as McpHandlerDependencies;

    await dispatchFrontDoorToolCall(
      {
        arguments: {
          response_mode: "compact",
          source: SOURCE,
          task_id: "review-task",
        },
        name: "send_to_review",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    await dispatchFrontDoorToolCall(
      {
        arguments: {
          response_mode: "compact",
          source: SOURCE,
          task_id: "wake-task",
        },
        name: "wake_worker",
      },
      dependencies,
      IDENTITY,
      helpers,
    );

    expect(captured).toEqual([
      {
        content: undefined,
        project: undefined,
        requestedReviewer: undefined,
        responseMode: "compact",
        source: SOURCE,
        taskId: "review-task",
      },
      {
        content: undefined,
        project: undefined,
        requestedAssignedTo: undefined,
        responseMode: "compact",
        source: SOURCE,
        taskId: "wake-task",
      },
    ]);
  });
});
