import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { createRuntimeContext } from "../../src/app/runtime.ts";
import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "platform-test-api-key";
const encryptionKey = "platform-test-encryption-key";
const defaultProject = `platform-default-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server

let runtime: RunningServer | undefined;
let pool: Pool | undefined;

const agentIds = {
  admin: `operator-${randomUUID().slice(0, 8)}`,
  coordinator: `coordinator-${randomUUID().slice(0, 8)}`,
  coordinatorTwo: `coordinator-${randomUUID().slice(0, 8)}`,
  gateway: `gateway-${randomUUID().slice(0, 8)}`,
  worker: `worker-${randomUUID().slice(0, 8)}`,
} as const;

const agentTokens: Record<string, string> = {};

async function request(
  path: string,
  token: string,
  init?: RequestInit,
): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

async function mcpRequest(
  token: string,
  body: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(headers ?? {}),
    },
    body: JSON.stringify(body),
  });
}

describe("Platform identity and claim prerequisites (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for Platform identity/claim e2e coverage.",
      );
    }

    pool = new Pool({ connectionString: databaseUrl });
    runtime = await startRuntimeServer({
      databaseUrl,
      defaultProject,
      encryptionKey,
      httpApiKey: apiKey,
      httpPort: 0,
      searchBackend: "postgres",
      storageBackend: "postgres",
    });
    serverPort = runtime.port;

    const adminRuntime = await createRuntimeContext({
      databaseUrl,
      defaultProject,
      encryptionKey,
      httpApiKey: apiKey,
      httpPort: serverPort,
      searchBackend: "postgres",
      storageBackend: "postgres",
    });

    try {
      agentTokens.admin = (
        await adminRuntime.identityService.createAgent({
          agentId: agentIds.admin,
          scopes: ["admin"],
        })
      ).token;
      agentTokens.coordinator = (
        await adminRuntime.identityService.createAgent({
          agentId: agentIds.coordinator,
          scopes: ["events:read", "events:write", "tasks:write"],
        })
      ).token;
      agentTokens.coordinatorTwo = (
        await adminRuntime.identityService.createAgent({
          agentId: agentIds.coordinatorTwo,
          scopes: ["events:read", "events:write", "tasks:write"],
        })
      ).token;
      agentTokens.gateway = (
        await adminRuntime.identityService.createAgent({
          agentId: agentIds.gateway,
          scopes: ["events:write", "forward_identity"],
        })
      ).token;
      agentTokens.worker = (
        await adminRuntime.identityService.createAgent({
          agentId: agentIds.worker,
          scopes: ["events:write"],
        })
      ).token;
    } finally {
      await adminRuntime.shutdown();
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM projected_facts WHERE project = $1", [defaultProject]);
      await pool.query("DELETE FROM task_leases WHERE project = $1", [defaultProject]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = $1", [defaultProject]);
      await pool.query("RESET datacore.allow_event_mutation");
      await pool.query("DELETE FROM agents WHERE agent_id = ANY($1::text[])", [
        Object.values(agentIds),
      ]);
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("per-agent bearer writes enforce source-match and reject mismatches", async () => {
    const accepted = await request("/api/v1/events", agentTokens.coordinator, {
      method: "POST",
      body: JSON.stringify({
        content: "identity source match",
        project: defaultProject,
        source: agentIds.coordinator,
        type: "note",
      }),
    });

    expect(accepted.status).toBe(201);
    const acceptedPayload = (await accepted.json()) as { source: string };
    expect(acceptedPayload.source).toBe(agentIds.coordinator);

    const rejected = await request("/api/v1/events", agentTokens.coordinator, {
      method: "POST",
      body: JSON.stringify({
        content: "identity mismatch",
        project: defaultProject,
        source: "someone-else",
        type: "note",
      }),
    });

    expect(rejected.status).toBe(403);
  });

  test("graph write routes enforce source-match and reject mismatches", async () => {
    const registerRejected = await request("/api/v1/graph/projects/register", agentTokens.coordinator, {
      method: "POST",
      body: JSON.stringify({
        content: "graph project mismatch",
        project: defaultProject,
        source: "someone-else",
      }),
    });

    expect(registerRejected.status).toBe(403);

    const appendRejected = await request("/api/v1/graph/events", agentTokens.coordinator, {
      method: "POST",
      body: JSON.stringify({
        content: "graph event mismatch",
        context: {
          kind: "markdown_document",
          node_id: "doc:file:README.md",
          path: "README.md",
        },
        project: defaultProject,
        source: "someone-else",
        type: "doc_node",
      }),
    });

    expect(appendRejected.status).toBe(403);

    const idempotentRejected = await request("/api/v1/graph/events/idempotent", agentTokens.coordinator, {
      method: "POST",
      body: JSON.stringify({
        content: "graph idempotent event mismatch",
        context: {
          kind: "markdown_document",
          node_id: "doc:file:README.md",
          path: "README.md",
        },
        project: defaultProject,
        source: "someone-else",
        type: "doc_node",
      }),
    });

    expect(idempotentRejected.status).toBe(403);
  });

  test("forwarded identity without forward_identity scope is rejected", async () => {
    const rejected = await request("/api/v1/events", agentTokens.worker, {
      method: "POST",
      headers: {
        "X-Datacore-Forwarded-Agent": "claude-code",
      },
      body: JSON.stringify({
        content: "should be rejected",
        project: defaultProject,
        source: "claude-code",
        type: "note",
      }),
    });

    expect(rejected.status).toBe(403);
    const payload = (await rejected.json()) as {
      error: { message: string };
    };
    expect(payload.error.message).toBe(
      "Forwarded identity requires the forward_identity scope.",
    );
  });

  test("auth resolve returns direct and forwarded Runtime identities", async () => {
    const direct = await request("/api/v1/auth/resolve", agentTokens.gateway);
    expect(direct.status).toBe(200);
    const directPayload = (await direct.json()) as {
      authenticated_agent_id: string;
      effective_agent_id: string;
      legacy_shared: boolean;
      scopes: string[];
    };
    expect(directPayload.authenticated_agent_id).toBe(agentIds.gateway);
    expect(directPayload.effective_agent_id).toBe(agentIds.gateway);
    expect(directPayload.legacy_shared).toBe(false);
    expect(directPayload.scopes).toContain("forward_identity");

    const forwarded = await request("/api/v1/auth/resolve", agentTokens.gateway, {
      headers: {
        "X-Datacore-Forwarded-Agent": "claude-code",
      },
    });
    expect(forwarded.status).toBe(200);
    const forwardedPayload = (await forwarded.json()) as {
      authenticated_agent_id: string;
      effective_agent_id: string;
      forwarded_agent_id?: string;
    };
    expect(forwardedPayload.authenticated_agent_id).toBe(agentIds.gateway);
    expect(forwardedPayload.effective_agent_id).toBe("claude-code");
    expect(forwardedPayload.forwarded_agent_id).toBe("claude-code");
  });

  test("C3: POST /api/v1/agents mints a working token for an admin-scoped caller and rejects everyone else", async () => {
    const mintedAgentId = `c3-e2e-${randomUUID().slice(0, 8)}`;

    // Only an explicitly admin-scoped per-agent token can mint.
    const minted = await request("/api/v1/agents", agentTokens.admin, {
      method: "POST",
      body: JSON.stringify({ agent_id: mintedAgentId, scopes: ["events:read", "events:write"] }),
    });
    expect(minted.status).toBe(201);
    const mintedPayload = (await minted.json()) as {
      agent_id: string;
      scopes: string[];
      status: string;
      token: string;
    };
    expect(mintedPayload.agent_id).toBe(mintedAgentId);
    expect(mintedPayload.scopes).toEqual(["events:read", "events:write"]);
    expect(mintedPayload.status).toBe("ok");
    expect(typeof mintedPayload.token).toBe("string");

    const legacyDenied = await request("/api/v1/agents", apiKey, {
      method: "POST",
      body: JSON.stringify({ agent_id: `${mintedAgentId}-legacy-denied`, scopes: ["events:read"] }),
    });
    expect(legacyDenied.status).toBe(403);

    // the minted token is real: it authenticates and resolves as itself,
    // not as a copy of the admin caller.
    const resolved = await request("/api/v1/auth/resolve", mintedPayload.token);
    expect(resolved.status).toBe(200);
    const resolvedPayload = (await resolved.json()) as { authenticated_agent_id: string; scopes: string[] };
    expect(resolvedPayload.authenticated_agent_id).toBe(mintedAgentId);
    expect(resolvedPayload.scopes).toEqual(["events:read", "events:write"]);

    // a non-admin caller (the minted token itself, or any other
    // non-admin agent) is rejected -- minting is not self-service.
    const rejected = await request("/api/v1/agents", mintedPayload.token, {
      method: "POST",
      body: JSON.stringify({ agent_id: `${mintedAgentId}-should-not-exist`, scopes: ["events:read"] }),
    });
    expect(rejected.status).toBe(403);

    // no bearer at all is rejected before scope is even considered.
    const unauthenticated = await fetch(`http://127.0.0.1:${serverPort}/api/v1/agents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: "no-auth-agent", scopes: ["events:read"] }),
    });
    expect(unauthenticated.status).toBe(401);

    // a malformed body (missing the required scopes field) fails schema
    // validation rather than the identity service.
    const malformed = await request("/api/v1/agents", agentTokens.admin, {
      method: "POST",
      body: JSON.stringify({ agent_id: `${mintedAgentId}-malformed` }),
    });
    expect(malformed.status).toBe(422);

    // re-minting the same agent_id is rejected rather than silently
    // reissuing a new token for an identity that already exists.
    const duplicate = await request("/api/v1/agents", agentTokens.admin, {
      method: "POST",
      body: JSON.stringify({ agent_id: mintedAgentId, scopes: ["events:read"] }),
    });
    expect(duplicate.status).toBe(409);

    if (pool) {
      await pool.query("DELETE FROM agents WHERE agent_id = $1", [mintedAgentId]);
    }
  });

  // Token lifecycle part C (approved 2026-09-25): the expires_at column,
  // the mint lifetime, and the defaults, against real Postgres. The 401 on
  // an expired token is covered in tests/platform/identity.test.ts with a
  // controlled clock; here the stored value is read back through a real
  // authentication.
  test("POST /api/v1/agents stores token expiry: admin 30 days by default, worker none, explicit honoured", async () => {
    const suffix = randomUUID().slice(0, 8);
    const mint = async (body: Record<string, unknown>) =>
      await request("/api/v1/agents", agentTokens.admin, { method: "POST", body: JSON.stringify(body) });
    const DAY_MS = 24 * 60 * 60 * 1000;
    const before = Date.now();

    const admin = await mint({ agent_id: `expiry-admin-${suffix}`, scopes: ["admin"] });
    expect(admin.status).toBe(201);
    const adminPayload = (await admin.json()) as { expires_at: string | null; token: string };
    expect(adminPayload.expires_at).not.toBeNull();
    const adminExpiry = Date.parse(adminPayload.expires_at as string);
    expect(adminExpiry).toBeGreaterThanOrEqual(before + 30 * DAY_MS - 60_000);
    expect(adminExpiry).toBeLessThanOrEqual(Date.now() + 30 * DAY_MS + 60_000);
    // the stored expiry does not stop a token that has not reached it.
    expect((await request("/api/v1/auth/resolve", adminPayload.token)).status).toBe(200);

    const worker = await mint({ agent_id: `expiry-worker-${suffix}`, scopes: ["events:read"] });
    expect(worker.status).toBe(201);
    expect(((await worker.json()) as { expires_at: string | null }).expires_at).toBeNull();

    const explicit = await mint({ agent_id: `expiry-explicit-${suffix}`, scopes: ["events:read"], expires_in_days: 7 });
    expect(explicit.status).toBe(201);
    const explicitExpiry = Date.parse(((await explicit.json()) as { expires_at: string }).expires_at);
    expect(Math.abs(explicitExpiry - (before + 7 * DAY_MS))).toBeLessThan(120_000);

    for (const expires_in_days of [0, 366, 1.5]) {
      expect((await mint({ agent_id: `expiry-bad-${suffix}`, scopes: ["events:read"], expires_in_days })).status).toBe(422);
    }

    if (pool) {
      await pool.query("DELETE FROM agents WHERE agent_id LIKE $1", [`expiry-%-${suffix}`]);
    }
  });

  // Token lifecycle part A (codebase remediation plan, approved
  // 2026-09-25): revocation had no HTTP route, so on dcp2 retiring a token
  // needed an interactive `az containerapp exec` into the Runtime.
  test("POST /api/v1/agents/revoke revokes a token for an admin caller, and the token then fails", async () => {
    const agentId = `revoke-e2e-${randomUUID().slice(0, 8)}`;
    const revoke = (bearer: string, targetAgentId: string) =>
      request("/api/v1/agents/revoke", bearer, {
        method: "POST",
        body: JSON.stringify({ agent_id: targetAgentId }),
      });
    const minted = await request("/api/v1/agents", agentTokens.admin, {
      method: "POST",
      body: JSON.stringify({ agent_id: agentId, scopes: ["events:read"] }),
    });
    expect(minted.status).toBe(201);
    const { token } = (await minted.json()) as { token: string };
    expect((await request("/api/v1/auth/resolve", token)).status).toBe(200);

    // a non-admin caller cannot revoke, not even its own token.
    expect((await revoke(token, agentId)).status).toBe(403);
    expect((await request("/api/v1/auth/resolve", token)).status).toBe(200);

    // no bearer at all is rejected before scope is considered.
    const unauthenticated = await fetch(`http://127.0.0.1:${serverPort}/api/v1/agents/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: agentId }),
    });
    expect(unauthenticated.status).toBe(401);

    // a body without agent_id fails schema validation.
    expect((await request("/api/v1/agents/revoke", agentTokens.admin, { method: "POST", body: "{}" })).status).toBe(422);

    expect((await revoke(apiKey, agentId)).status).toBe(403);

    // an admin revokes it; the response carries no token material.
    const revoked = await revoke(agentTokens.admin, agentId);
    expect(revoked.status).toBe(200);
    const revokedPayload = (await revoked.json()) as Record<string, unknown>;
    expect(revokedPayload.agent_id).toBe(agentId);
    expect(revokedPayload.status).toBe("revoked");
    expect(typeof revokedPayload.revoked_at).toBe("string");
    expect(revokedPayload).not.toHaveProperty("token");
    expect(JSON.stringify(revokedPayload)).not.toContain(token);

    // the revoked token no longer authenticates.
    expect((await request("/api/v1/auth/resolve", token)).status).toBe(401);

    // revoking again, or revoking an agent that never existed, says so.
    expect((await revoke(agentTokens.admin, agentId)).status).toBe(404);
    expect((await revoke(agentTokens.admin, `never-minted-${agentId}`)).status).toBe(404);

    if (pool) {
      await pool.query("DELETE FROM agents WHERE agent_id = $1", [agentId]);
    }
  });

  test("coordinator-style and gateway-style platform audit events append through shared validation", async () => {
    const coordinatorAppend = await request("/api/v1/events", agentTokens.coordinator, {
      method: "POST",
      body: JSON.stringify({
        content: "Coordinator dispatched runnable task to cli executor.",
        project: defaultProject,
        source: agentIds.coordinator,
        type: "coordination_dispatched",
        context: {
          attempt: 1,
          executor_id: "cli-primary",
          lease_id: randomUUID(),
          work_id: "task-platform-append",
          work_kind: "task",
        },
      }),
    });

    expect(coordinatorAppend.status).toBe(201);
    const coordinatorPayload = (await coordinatorAppend.json()) as { type: string };
    expect(coordinatorPayload.type).toBe("coordination_dispatched");

    // Production gateways append audit events over HTTP
    // (runtimeClient.appendEvent), not MCP: per-agent MCP tool-bundle
    // gating correctly denies log_event to an identity with no granted
    // bundles, and the gateway identity intentionally has none. This
    // assertion therefore exercises the same shared-validation path the
    // real gateway uses. (Diagnostic audit 2026-06-12 finding #5
    // reclassified: shared validation accepts gateway events fine; the
    // old MCP-shaped assertion predated bundle gating.)
    const gatewayAppend = await request("/api/v1/events", agentTokens.gateway, {
      method: "POST",
      body: JSON.stringify({
        content: "Gateway denied egress to an unapproved model.",
        project: defaultProject,
        source: agentIds.gateway,
        type: "gateway_policy_denied",
        context: {
          denial_reason: "provider_not_allowed",
          effective_agent: "claude-code",
          model: "gpt-5.4",
          policy_rule_id: "allowlist-openai-only",
          provider: "anthropic",
          request_id: `req-${randomUUID()}`,
        },
      }),
    });

    expect(gatewayAppend.status).toBe(201);
    const gatewayPayload = (await gatewayAppend.json()) as { type: string };
    expect(gatewayPayload.type).toBe("gateway_policy_denied");
  });

  test("task lease claims are atomic and can be released explicitly", async () => {
    const taskId = `platform-claim-${randomUUID().slice(0, 8)}`;

    const started = await request("/api/v1/tasks", apiKey, {
      method: "POST",
      body: JSON.stringify({
        source: "bootstrap",
        summary: "Task for claim proof",
        project: defaultProject,
        task_id: taskId,
        task_type: "review",
      }),
    });
    expect(started.status).toBe(201);

    const firstClaim = await request(
      "/api/v1/tasks/claims",
      agentTokens.coordinator,
      {
        method: "POST",
        body: JSON.stringify({
          project: defaultProject,
          task_id: taskId,
          lease_seconds: 60,
        }),
      },
    );
    expect(firstClaim.status).toBe(201);
    const firstClaimPayload = (await firstClaim.json()) as {
      claimant_agent_id: string;
      lease_id: string;
      task_id: string;
      work_kind: string;
    };
    expect(firstClaimPayload.claimant_agent_id).toBe(agentIds.coordinator);
    expect(firstClaimPayload.task_id).toBe(taskId);
    expect(firstClaimPayload.work_kind).toBe("task");

    const secondClaim = await request(
      "/api/v1/tasks/claims",
      agentTokens.coordinatorTwo,
      {
        method: "POST",
        body: JSON.stringify({
          project: defaultProject,
          task_id: taskId,
          lease_seconds: 60,
        }),
      },
    );
    expect(secondClaim.status).toBe(409);

    const released = await mcpRequest(agentTokens.coordinator, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "release_task_claim",
        arguments: {
          project: defaultProject,
          task_id: taskId,
          lease_id: firstClaimPayload.lease_id,
        },
      },
    });
    expect(released.status).toBe(200);
    const releasedPayload = (await released.json()) as {
      result: { structuredContent: { released_at: string; lease_id: string } };
    };
    expect(releasedPayload.result.structuredContent.lease_id).toBe(firstClaimPayload.lease_id);
    expect(typeof releasedPayload.result.structuredContent.released_at).toBe("string");

    const thirdClaim = await request(
      "/api/v1/tasks/claims",
      agentTokens.coordinatorTwo,
      {
        method: "POST",
        body: JSON.stringify({
          project: defaultProject,
          task_id: taskId,
          lease_seconds: 60,
        }),
      },
    );
    expect(thirdClaim.status).toBe(201);

    const auditRead = await request(
      `/api/v1/events?project=${encodeURIComponent(defaultProject)}&type=coordination_claimed&limit=10`,
      agentTokens.coordinator,
      {
        method: "GET",
      },
    );
    expect(auditRead.status).toBe(200);
    const auditPayload = (await auditRead.json()) as {
      count: number;
      events: Array<{ context?: { task_id?: string; work_id?: string }; type: string }>;
    };
    expect(auditPayload.count).toBeGreaterThanOrEqual(2);
    expect(
      auditPayload.events.some(
        (event) =>
          event.type === "coordination_claimed" &&
          event.context?.work_id === taskId,
      ),
    ).toBe(true);
  });
});
