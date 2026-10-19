import { defaultProfileAiWorkerProfiles } from "@datacore/platform-contracts/ai-worker-catalog";
import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EXPECTED_WORKERS,
  assertGeneratedWorkerRegistry,
  assertLiveWorker,
  assertMemoryBriefing,
  assertMemorySearch,
  assertRegisteredWorkers,
  assertWarmStart,
  callMcpTool,
  updateEnvContent,
  waitForLiveWorker,
} from "./proof";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-local-edition-proof-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function mcp(content: Record<string, unknown>): Record<string, unknown> {
  return { result: { structuredContent: content } };
}

// Worker registry fixture derived from the SAME canonical catalog the
// validator uses (EXPECTED_WORKERS <- aiTeamWorkerRegistryPayload), so
// fleet changes can never drift this fixture again. The previous
// hardcoded 16-entry copy went stale when the lean@ family (6 aliases,
// P1-5 lean wrappers) joined the catalog: validator expected 22/23,
// fixture supplied 16/17 — three proof tests failed (diagnostic audit
// 2026-06-12, remaining-failures list).
const workers = [...EXPECTED_WORKERS].map((agent_id) => ({ agent_id, token: "token" }));

const lifecycleOperatorWorker = {
  agent_id: "datacore-local-proof-123-claude-code-lifecycle-operator",
  cli: "claude-code",
  model_alias: "lifecycle_operator",
  token: "token",
};

/**
 * Fixture ids derived from the catalog, so a family rename fails the assertion
 * rather than silently passing against a stale literal.
 */
function liveWorkerFixtureValue(): { readonly agentId: string; readonly launcherCli: string } {
  const primary = defaultProfileAiWorkerProfiles().find((worker) => worker.phases.includes("implementation"));
  if (!primary) throw new Error("catalog has no implementation-phase family");
  return { agentId: primary.agent_id, launcherCli: primary.cli };
}
const liveWorkerFixture = liveWorkerFixtureValue();

describe("Local Edition proof helpers", () => {
  test("keeps local-edition proof export surface explicit and stable", async () => {
    const mod = await import("./proof.ts");
    expect(Object.keys(mod).sort()).toEqual([
      "EXPECTED_WORKERS",
      "assertClaudeCodeConfig",
      "assertClaudeDesktopConfig",
      "assertGeneratedWorkerRegistry",
      "assertLiveWorker",
      "assertMemoryBriefing",
      "assertMemorySearch",
      "assertRegisteredWorkers",
      "assertRuntimeWorkerRegistry",
      "assertWarmStart",
      "callMcpTool",
      "hasLiveWorker",
      "liveWorkerCount",
      "main",
      "mcpContent",
      "parseArgs",
      "parseJsonObject",
      "readJsonObject",
      "readStdin",
      "requireValue",
      "updateEnvContent",
      "updateEnvFile",
      "waitForLiveWorker",
      "workersFromPayload",
    ]);
  });

  test("updates bundle env ports and home", () => {
    expect(updateEnvContent("DATACORE_HOME=x\nDATACORE_HTTP_PORT=1\n# COORDINATOR_HTTP_PORT=old\n", {
      DATACORE_HOME: "/tmp/home",
      DATACORE_HTTP_PORT: "2",
      COORDINATOR_HTTP_PORT: "3",
    })).toBe("DATACORE_HOME=/tmp/home\nDATACORE_HTTP_PORT=2\n# COORDINATOR_HTTP_PORT=old\n");
  });

  test("validates generated worker registry", () => {
    const root = tempDir();
    try {
      const path = join(root, "registry.json");
      writeFileSync(path, `${JSON.stringify({ workers })}\n`, "utf8");
      expect(() => assertGeneratedWorkerRegistry(path)).not.toThrow();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("accepts generated lifecycle operator worker in registry", () => {
    const root = tempDir();
    try {
      const path = join(root, "registry.json");
      writeFileSync(path, `${JSON.stringify({ workers: [...workers, lifecycleOperatorWorker] })}\n`, "utf8");
      expect(() => assertGeneratedWorkerRegistry(path)).not.toThrow();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("validates registered and live worker MCP payloads", () => {
    expect(() => assertRegisteredWorkers(mcp({
      count: workers.length,
      registry_source: { status: "loaded" },
      presence_source: { status: "loaded", live_count: 1 },
      workers,
    }))).not.toThrow();
    expect(() => assertRegisteredWorkers(mcp({
      count: workers.length + 1,
      registry_source: { status: "loaded" },
      presence_source: { status: "loaded", live_count: 1 },
      workers: [...workers, lifecycleOperatorWorker],
    }))).not.toThrow();
    expect(() => assertLiveWorker(mcp({
      count: 1,
      presence_source: { contract: "launcher_session_heartbeat_v1" },
      // Derived, not literal: assertLiveWorker resolves the expected worker from
      // the registry, so a hardcoded fixture silently rotted when the catalog
      // changed. A family name is as much a literal as a model alias.
      workers: [{ agent_id: liveWorkerFixture.agentId, live: true, registered: true, launcher: liveWorkerFixture.launcherCli, cli: liveWorkerFixture.launcherCli }],
    }))).not.toThrow();
  });

  test("calls Runtime MCP tools with bearer auth", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const payload = await callMcpTool({
      arguments: { state: "registered" },
      id: 21,
      runtimeUrl: "http://runtime/mcp",
      token: "token-1",
      toolName: "get_workers",
    }, async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(mcp({ workers: [] })), { status: 200 });
    });

    expect(payload).toEqual(mcp({ workers: [] }));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://runtime/mcp");
    expect(calls[0]?.init.headers).toMatchObject({
      Authorization: "Bearer token-1",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      jsonrpc: "2.0",
      id: 21,
      method: "tools/call",
      params: {
        name: "get_workers",
        arguments: { state: "registered" },
      },
    });
  });

  test("waits for live worker MCP readback", async () => {
    const sleeps: number[] = [];
    const payloads = [
      mcp({ count: 0, workers: [] }),
      mcp({
        count: 1,
        presence_source: { contract: "launcher_session_heartbeat_v1" },
        workers: [{ agent_id: liveWorkerFixture.agentId, live: true, registered: true, launcher: liveWorkerFixture.launcherCli }],
      }),
    ];

    const matched = await waitForLiveWorker({
      attempts: 3,
      intervalMs: 5,
      runtimeUrl: "http://runtime/mcp",
      token: "token-1",
    }, {
      callTool: async (options) => {
        expect(options).toMatchObject({
          arguments: { state: "live" },
          id: 22,
          runtimeUrl: "http://runtime/mcp",
          token: "token-1",
          toolName: "get_workers",
        });
        return payloads.shift() ?? mcp({ count: 0, workers: [] });
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(sleeps).toEqual([5]);
    expect(() => assertLiveWorker(matched)).not.toThrow();
  });

  test("validates memory search, briefing, and warm start", () => {
    process.env.CLAUDE_DESKTOP_AGENT_ID = "proof-desktop-agent";
    expect(() => assertMemorySearch(mcp({
      retrieval: "memory",
      read_model: { optional_projection: { status: "not_configured", fallback_read_model: "postgres_fts" } },
      results: [{ content: "Local Edition memory hook proof observation.", source: "proof-desktop-agent", context: { memory_kind: "observation", origin_client: "local-edition-proof", origin_session_id: "local-edition-memory-proof", redaction_state: "no_sensitive_content" } }],
    }))).not.toThrow();
    expect(() => assertMemoryBriefing(mcp({
      retrieval: "memory",
      results: [{ type: "session_briefing", context: { compression_source: "worker", memory_kind: "session_briefing", origin_client: "local-edition-proof", origin_session_id: "local-edition-memory-proof", redaction_state: "redacted", summary_of_event_ids: ["e1"] } }],
    }))).not.toThrow();
    expect(() => assertWarmStart(mcp({
      project: "operator-selected-project",
      layers_included: ["L1", "L5"],
      preamble: "Compressed memory briefing from Runtime observations:\nLocal Edition memory hook proof observation.",
    }))).not.toThrow();
  });

});
