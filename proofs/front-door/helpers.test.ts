import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_REQUEST_TASK_ACTION,
  MCP_TOOL_START_TASK,
  MCP_TOOL_UPDATE_TASK,
} from "@datacore/runtime-contracts/runtime-mcp";
import {
  assertCloseReadyHttpTeamState,
  assertDecisionBlockedMcpReadback,
  assertGatewaySuccess,
  assertMcpSuccess,
  assertMcpToolErrorContains,
  assertNegativeTeamState,
  assertPositiveTeamState,
  assertReworkHttpTeamState,
  assertToolList,
  buildPayload,
  extractJsonField,
  matchesGatewayUsageEvent,
  matchesNegativeEvents,
  matchesPositiveEvents,
  matchesTaskStatus,
  prepareProofEnvironment,
  seedTaskViaHttp,
  waitForRuntimeMatch,
  updateEnvContent,
  writeMcpRequest,
} from "./helpers";
import { parseHeader } from "./http-header";
import { resolvePayloadBuilder } from "./payload-builders";

describe("front-door proof helpers", () => {
  test("keeps front-door index export surface explicit and stable", async () => {
    const mod = await import("./index.ts");
    expect(Object.keys(mod).sort()).toEqual(["main"]);
  });

  test("keeps front-door helpers export surface explicit and stable", async () => {
    const mod = await import("./helpers.ts");
    expect(Object.keys(mod).sort()).toEqual([
      "assertCloseReadyHttpTeamState",
      "assertDecisionBlockedMcpReadback",
      "assertGatewaySuccess",
      "assertMcpSuccess",
      "assertMcpToolErrorContains",
      "assertNegativeMcpReadback",
      "assertNegativeTeamState",
      "assertPositiveMcpReadback",
      "assertPositiveTeamState",
      "assertReworkHttpTeamState",
      "assertReworkVerdictMcpReadback",
      "assertToolList",
      "buildPayload",
      "categorySet",
      "contextOf",
      "environmentValue",
      "extractJsonField",
      "fail",
      "fetchRuntimeJson",
      "gatewayRequestPayload",
      "handleMatcherCommand",
      "jsonObject",
      "jsonObjectOrEmpty",
      "logEventPayload",
      "main",
      "matchesGatewayUsageEvent",
      "matchesNegativeEvents",
      "matchesPositiveEvents",
      "matchesTaskStatus",
      "matchingEvents",
      "mcpInitializePayload",
      "mcpToolCallPayload",
      "mcpToolsListPayload",
      "objectArray",
      "optional",
      "parseArgs",
      "parseJson",
      "parseStdinJson",
      "prepareEnvFile",
      "prepareProofEnvironment",
      "readJson",
      "readStdin",
      "requestActionPayload",
      "requireValue",
      "required",
      "resultContent",
      "reviewVerdictPayload",
      "reviewerIsolationReason",
      "seedTaskPayload",
      "seedTaskViaHttp",
      "startTaskPayload",
      "teamStatePayload",
      "updateEnvContent",
      "updateTaskPayload",
      "waitForRuntimeMatch",
      "writeFrontDoorConfig",
      "writeJson",
      "writeMcpInitialize",
      "writeMcpRequest",
      "writeMcpToolCall",
      "writeMcpToolsList",
      "writeSummary",
    ]);
  });

  test("keeps split command module export surfaces explicit and stable", async () => {
    const assertionCommands = await import("./assertion-commands.ts");
    expect(Object.keys(assertionCommands).sort()).toEqual(["handleAssertionCommand"]);

    const assertionMcpCommands = await import("./assertion-mcp-commands.ts");
    expect(Object.keys(assertionMcpCommands).sort()).toEqual(["handleMcpAssertionCommand"]);

    const assertionTeamStateCommands = await import("./assertion-team-state-commands.ts");
    expect(Object.keys(assertionTeamStateCommands).sort()).toEqual(["handleTeamStateAssertionCommand"]);

    const matcherCommands = await import("./matcher-commands.ts");
    expect(Object.keys(matcherCommands).sort()).toEqual(["fetchRuntimeJson", "handleMatcherCommand", "waitForRuntimeMatch"]);

    const matcherQueryCommands = await import("./matcher-query-commands.ts");
    expect(Object.keys(matcherQueryCommands).sort()).toEqual(["handleQueryMatcherCommand"]);

    const matcherWaitCommands = await import("./matcher-wait-commands.ts");
    expect(Object.keys(matcherWaitCommands).sort()).toEqual(["handleWaitMatcherCommand"]);

    const utilityCommands = await import("./utility-commands.ts");
    expect(Object.keys(utilityCommands).sort()).toEqual(["handleUtilityCommand"]);

    const utilityProofCommands = await import("./utility-proof-commands.ts");
    expect(Object.keys(utilityProofCommands).sort()).toEqual(["handleProofUtilityCommand"]);

    const utilityMcpCommands = await import("./utility-mcp-commands.ts");
    expect(Object.keys(utilityMcpCommands).sort()).toEqual(["handleMcpUtilityCommand"]);

    const utilityHttpCommands = await import("./utility-http-commands.ts");
    expect(Object.keys(utilityHttpCommands).sort()).toEqual(["handleHttpUtilityCommand"]);

    const runtimeWait = await import("./runtime-wait.ts");
    expect(Object.keys(runtimeWait).sort()).toEqual(["fetchRuntimeJson", "waitForRuntimeMatch"]);

    const payloadBuilders = await import("./payload-builders.ts");
    expect(Object.keys(payloadBuilders).sort()).toEqual(["resolvePayloadBuilder"]);

    const httpHeader = await import("./http-header.ts");
    expect(Object.keys(httpHeader).sort()).toEqual(["parseHeader"]);

    const commandDispatch = await import("./command-dispatch.ts");
    expect(Object.keys(commandDispatch).sort()).toEqual(["dispatchCommand"]);

    const filesEnv = await import("./files-env.ts");
    expect(Object.keys(filesEnv).sort()).toEqual(["prepareEnvFile", "prepareProofEnvironment", "updateEnvContent"]);

    const filesOutput = await import("./files-output.ts");
    expect(Object.keys(filesOutput).sort()).toEqual(["extractJsonField", "writeFrontDoorConfig", "writeSummary"]);

    const mcpTransport = await import("./mcp-transport.ts");
    expect(Object.keys(mcpTransport).sort()).toEqual(["writeMcpRequest"]);

    const mcpRequestWriters = await import("./mcp-request-writers.ts");
    expect(Object.keys(mcpRequestWriters).sort()).toEqual(["writeMcpInitialize", "writeMcpToolCall", "writeMcpToolsList"]);
  });

  test("updates proof env with appended values", () => {
    const updated = updateEnvContent("A=1\nDATACORE_HTTP_PORT=1\n", {
      DATACORE_HTTP_PORT: "2",
      DATACORE_WORKER_BRIDGE_PORT: "3",
    });
    expect(updated).toBe("A=1\nDATACORE_HTTP_PORT=2\nDATACORE_WORKER_BRIDGE_PORT=3\n");
  });

  test("prepares proof env from template and allocated ports", () => {
    const root = join(tmpdir(), `datacore-front-door-proof-${crypto.randomUUID()}`);
    const artifactDir = join(root, "artifacts");
    const envPath = join(root, ".env");
    const templatePath = join(root, ".env.example");
    mkdirSync(root, { recursive: true });
    try {
      writeFileSync(templatePath, "DATACORE_HTTP_PORT=1\nDATACORE_COORDINATOR_PROJECT_SCOPE=old\n", "utf8");
      prepareProofEnvironment({
        artifactDir,
        envPath,
        envTemplatePath: templatePath,
        ports: [1001, 1002, 1003, 1004, 1005],
        proofProject: "proof-project",
      });

      const content = readFileSync(envPath, "utf8");
      expect(existsSync(artifactDir)).toBe(true);
      expect(content).toContain("DATACORE_HTTP_PORT=1001\n");
      expect(content).toContain("COORDINATOR_HTTP_PORT=1002\n");
      expect(content).toContain("DATACORE_COORDINATOR_PROJECT_SCOPE=proof-project\n");
      expect(content).toContain("DATACORE_RUNTIME_SOURCE_DIR=services/runtime\n");
      expect(content).toContain("DATACORE_WORKER_BRIDGE_PORT=1005\n");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("extracts string JSON fields", () => {
    expect(extractJsonField({ token: "abc" }, "token")).toBe("abc");
    expect(() => extractJsonField({ token: 1 }, "token")).toThrow("Missing string field");
  });

  test("parses HTTP header values and rejects invalid shape", () => {
    expect(parseHeader("Authorization: Bearer token")).toEqual(["Authorization", "Bearer token"]);
    expect(() => parseHeader("Authorization")).toThrow('Expected HTTP header in "Name: value" form');
  });

  test("resolves payload builders and rejects unknown kinds", () => {
    const builder = resolvePayloadBuilder("mcp-tools-list");
    expect(builder({})).toEqual(buildPayload("mcp-tools-list", {}));
    expect(() => resolvePayloadBuilder("unknown-kind")).toThrow("Unknown payload kind: unknown-kind");
  });

  test("writes MCP request responses through the helper client", async () => {
    const root = join(tmpdir(), `datacore-front-door-mcp-${crypto.randomUUID()}`);
    const outputPath = join(root, "response.json");
    const calls: Array<{ url: string; init: RequestInit }> = [];
    try {
      await writeMcpRequest({
        runtimeUrl: "http://runtime/mcp",
        token: "token-1",
        payload: { jsonrpc: "2.0", method: "initialize", id: 1 },
        outputPath,
      }, async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({ result: {} }), { status: 200 });
      });

      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe("http://runtime/mcp");
      expect(calls[0]?.init.headers).toMatchObject({
        Authorization: "Bearer token-1",
        "Content-Type": "application/json",
      });
      expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ jsonrpc: "2.0", method: "initialize", id: 1 });
      expect(JSON.parse(readFileSync(outputPath, "utf8"))).toEqual({ result: {} });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("posts seed task payloads through the Runtime helper client", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    await seedTaskViaHttp({
      apiBase: "http://runtime/api/v1",
      authHeader: "Authorization: Bearer admin-token",
      values: {
        "task-id": "T1",
        summary: "seed task",
        source: "proof",
        project: "project",
        "assigned-to": "worker",
        phase: "implementation",
        "decision-ref": "ADR-1",
      },
    }, async (url, init) => {
      calls.push({ url, init });
      return new Response("", { status: 204 });
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://runtime/api/v1/tasks");
    expect(calls[0]?.init.headers).toMatchObject({
      Authorization: "Bearer admin-token",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({
      task_id: "T1",
      summary: "seed task",
      context: { phase: "implementation", decision_ref: "ADR-1" },
    });
  });

  test("builds representative Runtime MCP payloads", () => {
    process.env.IMPLEMENTATION_AGENT = "codex@test";
    process.env.REVIEW_AGENT = "copilot@test";
    expect(buildPayload("start-task", {
      source: "proof",
      project: "project",
      "task-id": "T1",
      summary: "summary",
      "assigned-to-env": "IMPLEMENTATION_AGENT",
      status: "blocked",
      "task-type": "front-door-proof",
      phase: "implementation",
      "decision-ref": "ADR-1",
    })).toEqual({
      source: "proof",
      project: "project",
      task_id: "T1",
      summary: "summary",
      assigned_to: "codex@test",
      status: "blocked",
      task_type: "front-door-proof",
      context: { phase: "implementation", decision_ref: "ADR-1" },
    });
    expect(buildPayload("request-task-action", {
      action: "delegate",
      source: "proof",
      project: "project",
      "task-id": "T1",
      "requested-assigned-to-env": "REVIEW_AGENT",
    })).toMatchObject({ requested_assigned_to: "copilot@test" });
    expect(buildPayload("gateway-request", { project: "project", "request-id": "R1", "task-id": "T1", phase: "close" })).toMatchObject({
      model: "gpt-4o-mini",
      provider: "openai-compatible",
      context: { phase: "close", task_id: "T1" },
    });
  });

  test("asserts MCP success, tool lists, and structured tool errors", () => {
    expect(() => assertMcpSuccess({ result: {} }, "ok")).not.toThrow();
    expect(() => assertMcpSuccess({ error: { message: "bad" } }, "bad call")).toThrow("bad call failed");
    expect(() => assertToolList({ result: { tools: [MCP_TOOL_START_TASK, MCP_TOOL_REQUEST_TASK_ACTION, MCP_TOOL_GET_TASK_TEAM_STATE, MCP_TOOL_RECORD_REVIEW_VERDICT, MCP_TOOL_UPDATE_TASK].map((name) => ({ name })) } })).not.toThrow();
    expect(() => assertMcpToolErrorContains({ result: { isError: true, structuredContent: { error: { message: "expected blocker" } } } }, "blocked", "expected blocker")).not.toThrow();
  });

  test("matches task status and audit event bundles", () => {
    process.env.REVIEW_AGENT = "reviewer";
    expect(matchesTaskStatus({ tasks: [{ task_id: "T1", status: "in_progress", phase: "implementation" }] }, "T1", "in_progress", "implementation")).toBe(true);
    const positiveEvents = {
      events: [
        { type: "task_action_request", context: { task_id: "T1", action: "delegate", requested_assigned_to: "reviewer" } },
        { type: "coordination_claimed", context: { task_id: "T1" } },
        { type: "coordination_dispatched", context: { task_id: "T1", target_agent: "reviewer" } },
        { type: "task_update", context: { task_id: "T1", status: "in_progress" } },
      ],
    };
    expect(matchesPositiveEvents(positiveEvents, "T1")).toBe(true);
    const negativeEvents = {
      events: [
        { type: "task_action_request", context: { task_id: "T2", action: "review" } },
        { type: "coordination_claimed", context: { task_id: "T2" } },
        { type: "coordination_escalated", context: { task_id: "T2", escalation_reason: "Review phase cannot target the same assignee as the reviewed task" } },
      ],
    };
    expect(matchesNegativeEvents(negativeEvents, "T2")).toBe(true);
    expect(matchesGatewayUsageEvent({ events: [{ type: "gateway_usage_recorded", context: { request_id: "R1", task_id: "T1", phase: "close" } }] }, "R1", "T1", "close")).toBe(true);
  });

  test("waits for Runtime matcher payloads across transient misses", async () => {
    const payloads = [
      { tasks: [{ task_id: "T1", status: "created" }] },
      { tasks: [{ task_id: "T1", status: "in_progress" }] },
    ];
    const sleeps: number[] = [];

    const matched = await waitForRuntimeMatch({
      attempts: 3,
      authHeader: "Authorization: Bearer token",
      intervalMs: 5,
      label: "task status",
      matches: (payload) => matchesTaskStatus(payload, "T1", "in_progress"),
      url: "http://runtime/api/v1/tasks?task_id=T1",
    }, {
      fetchJson: async (url, authHeader) => {
        expect(url).toBe("http://runtime/api/v1/tasks?task_id=T1");
        expect(authHeader).toBe("Authorization: Bearer token");
        return payloads.shift() ?? {};
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(matched).toEqual({ tasks: [{ task_id: "T1", status: "in_progress" }] });
    expect(sleeps).toEqual([5]);
  });

  test("reports timeout when Runtime matcher payload never arrives", async () => {
    await expect(waitForRuntimeMatch({
      attempts: 2,
      authHeader: "Authorization: Bearer token",
      intervalMs: 0,
      label: "missing task status",
      matches: () => false,
      url: "http://runtime/api/v1/tasks?task_id=T1",
    }, {
      fetchJson: async () => ({ tasks: [] }),
      sleep: async () => {},
    })).rejects.toThrow("Timed out waiting for missing task status");
  });

  test("asserts lifecycle team-state shapes", () => {
    process.env.IMPLEMENTATION_AGENT = "impl";
    process.env.REVIEW_AGENT = "review";
    expect(() => assertPositiveTeamState({ status: "in_progress", current_assigned_to: "review", latest_action_request: { action: "delegate", requested_assigned_to: "review" } })).not.toThrow();
    expect(() => assertNegativeTeamState({ status: "created", phase: "review", current_assigned_to: "impl", latest_action_request: { action: "review" }, wake_readiness: { state: "no_eligible_worker", blocked_agent_id: "impl", reason: "Review phase cannot target the same assignee as the reviewed task" } })).not.toThrow();
    expect(() => assertReworkHttpTeamState({ status: "rework", phase: "rework", lifecycle_readiness: { blockers: [{ category: "active_rework" }], summary: "Task is in rework" } })).not.toThrow();
    expect(() => assertCloseReadyHttpTeamState({ status: "assigned", phase: "close", wake_readiness: { state: "no_eligible_worker", reason: 'No worker for phase "close"' }, lifecycle_readiness: { blockers: [{ category: "no_eligible_worker" }] } })).not.toThrow();
  });

  test("asserts decision blockers and gateway response", () => {
    expect(() => assertDecisionBlockedMcpReadback({ result: { structuredContent: { phase: "implementation", status: "blocked", lifecycle_readiness: { ready: false, summary: "Needs decision_ref or linked design/decision task", blockers: [{ category: "missing_decision_readiness" }, { category: "task_blocked" }] } } } })).not.toThrow();
    expect(() => assertGatewaySuccess({ provider: "openai-compatible", model: "gpt-4o-mini", request_id: "R1", usage: { total_tokens: 3 }, output_text: "stub:gpt-4o-mini:ok" }, "R1")).not.toThrow();
  });
});
