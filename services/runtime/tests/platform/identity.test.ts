import { describe, expect, test } from "bun:test";

import type {
  ClaimTaskLeaseInput,
  CreateAgentRecordInput,
  EventListFilters,
  FactListFilters,
  ProjectedFact,
  ReleaseTaskLeaseInput,
  StoredAgentCredential,
  StoredAgentRecord,
  TaskHistoryFilters,
  TaskLeaseRecord,
  TaskHistoryScanResult,
} from "../../src/adapters/storage/contract.ts";
import type { StorageAdapter } from "../../src/adapters/storage/contract.ts";
import { isDatacoreError } from "../../src/platform/errors/index.ts";
import type { StoredEvent } from "../../src/platform/events/envelope.ts";
import {
  IdentityService,
  applyAuthenticatedWriteContext,
} from "../../src/platform/identity/index.ts";
import { handleRevokeAgent } from "../../src/platform/identity/handlers.ts";

class InMemoryIdentityStorage implements StorageAdapter {
  private readonly agents = new Map<string, StoredAgentCredential>();

  async init(): Promise<void> {}

  async append(_event: StoredEvent): Promise<StoredEvent> {
    throw new Error("append is not used in identity tests");
  }

  async listRecent(_filters: EventListFilters): Promise<StoredEvent[]> {
    throw new Error("listRecent is not used in identity tests");
  }

  async healthcheck(): Promise<{ healthy: boolean; detail?: string }> {
    return { healthy: true };
  }

  async eventCount(): Promise<number | null> {
    return 0;
  }

  async projectedFactCount(): Promise<number | null> {
    return 0;
  }

  async listTaskHistory(_filters: TaskHistoryFilters): Promise<TaskHistoryScanResult> {
    throw new Error("listTaskHistory is not used in identity tests");
  }

  async listFacts(_filters: FactListFilters): Promise<ProjectedFact[]> {
    throw new Error("listFacts is not used in identity tests");
  }

  async rebuildFactsProjection(): Promise<{ rebuilt: number }> {
    throw new Error("rebuildFactsProjection is not used in identity tests");
  }

  async findActiveAgentById(agentId: string): Promise<StoredAgentRecord | null> {
    const record = this.agents.get(agentId);
    if (!record || record.revokedAt) {
      return null;
    }

    return this.toStoredRecord(record);
  }

  async findActiveAgentByTokenDigest(tokenDigest: string): Promise<StoredAgentCredential | null> {
    for (const record of this.agents.values()) {
      if (!record.revokedAt && record.tokenDigest === tokenDigest) {
        return { ...record, scopes: [...record.scopes] };
      }
    }

    return null;
  }

  async createAgent(input: CreateAgentRecordInput): Promise<StoredAgentRecord> {
    const record: StoredAgentCredential = {
      agentId: input.agentId,
      createdAt: new Date().toISOString(),
      digestVersion: input.digestVersion,
      ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
      scopes: [...input.scopes],
      tokenDigest: input.tokenDigest,
    };
    this.agents.set(record.agentId, record);
    return this.toStoredRecord(record);
  }

  async revokeAgent(agentId: string): Promise<StoredAgentRecord | null> {
    const record = this.agents.get(agentId);
    if (!record || record.revokedAt) {
      return null;
    }

    const revoked: StoredAgentCredential = {
      ...record,
      revokedAt: new Date().toISOString(),
      scopes: [...record.scopes],
    };
    this.agents.set(agentId, revoked);
    return this.toStoredRecord(revoked);
  }

  async listAgents(includeRevoked: boolean): Promise<readonly StoredAgentRecord[]> {
    return [...this.agents.values()]
      .filter((record) => includeRevoked || !record.revokedAt)
      .map((record) => ({
        agentId: record.agentId,
        createdAt: record.createdAt,
        revokedAt: record.revokedAt,
        scopes: [...record.scopes],
      }));
  }

  async claimTaskLease(
    _input: ClaimTaskLeaseInput,
    _auditEvent: StoredEvent,
  ): Promise<TaskLeaseRecord> {
    throw new Error("claimTaskLease is not used in identity tests");
  }

  async getActiveTaskLease(_project: string, _taskId: string): Promise<TaskLeaseRecord | null> {
    throw new Error("getActiveTaskLease is not used in identity tests");
  }

  async releaseTaskLease(_input: ReleaseTaskLeaseInput): Promise<TaskLeaseRecord | null> {
    throw new Error("releaseTaskLease is not used in identity tests");
  }

  private toStoredRecord(record: StoredAgentCredential): StoredAgentRecord {
    return {
      agentId: record.agentId,
      createdAt: record.createdAt,
      ...(record.expiresAt ? { expiresAt: record.expiresAt } : {}),
      revokedAt: record.revokedAt,
      scopes: [...record.scopes],
    };
  }
}

async function expectDatacoreError(
  action: Promise<unknown>,
  expected: { readonly status: number; readonly message: string },
): Promise<void> {
  try {
    await action;
    throw new Error("Expected Datacore error.");
  } catch (error) {
    expect(isDatacoreError(error)).toBe(true);
    if (!isDatacoreError(error)) {
      throw error;
    }

    expect(error.status).toBe(expected.status);
    expect(error.message).toBe(expected.message);
  }
}

function createIdentityService(
  storage = new InMemoryIdentityStorage(),
  now?: () => Date,
): IdentityService {
  return new IdentityService(storage, {
    encryptionKey: "identity-test-encryption-key",
    httpApiKey: "legacy-bootstrap-key",
  }, now ? { now } : {});
}

function createBearerRequest(
  token: string,
  headers: Record<string, string> = {},
): Request {
  return new Request("http://datacore.test/api/v1/events", {
    headers: {
      authorization: `Bearer ${token}`,
      ...headers,
    },
  });
}

describe("platform/identity", () => {
  test("accepts only one bearer separator and one token field", async () => {
    const service = createIdentityService();

    for (const authorization of [
      "Bearer  legacy-bootstrap-key",
      "Bearer legacy-bootstrap-key extra",
      "Bearer\tlegacy-bootstrap-key",
    ]) {
      await expectDatacoreError(
        service.authenticateRequest(
          new Request("http://datacore.test/api/v1/events", {
            headers: { authorization },
          }),
        ),
        { status: 401, message: "Unauthorized." },
      );
    }
  });

  test("authenticates a created agent token against the stored digest", async () => {
    const service = createIdentityService();
    const created = await service.createAgent({
      agentId: "claude-code",
      scopes: ["tasks:write", "events:write", "events:read"],
    });

    expect(created.token).toContain("dc_claude-code_");

    const identity = await service.authenticateRequest(createBearerRequest(created.token));
    expect(identity).toEqual({
      authenticatedAgentId: "claude-code",
      effectiveAgentId: "claude-code",
      legacyShared: false,
      scopes: ["events:read", "events:write", "tasks:write"],
    });
  });

  // Token lifecycle proposal part C (approved 2026-09-25): tokens that carry
  // `admin` expire after 30 days unless the mint names another lifetime;
  // worker tokens have no default expiry yet. An expired token is refused
  // with a 401 that says when it expired.
  describe("token expiry", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const mintedAt = new Date("2026-09-26T00:00:00.000Z");

    test("admin tokens expire after 30 days by default; worker tokens do not", async () => {
      const service = createIdentityService(new InMemoryIdentityStorage(), () => mintedAt);
      const admin = await service.createAgent({ agentId: "operator-test", scopes: ["admin", "tasks:read"] });
      const worker = await service.createAgent({ agentId: "worker-test", scopes: ["tasks:read"] });

      expect(admin.expiresAt).toBe(new Date(mintedAt.getTime() + 30 * DAY_MS).toISOString());
      expect(worker.expiresAt).toBeUndefined();
    });

    test("an explicit lifetime is honoured, for admin and worker tokens alike", async () => {
      const service = createIdentityService(new InMemoryIdentityStorage(), () => mintedAt);
      const admin = await service.createAgent({ agentId: "operator-short", scopes: ["admin"], expiresInDays: 7 });
      const worker = await service.createAgent({ agentId: "worker-90", scopes: ["tasks:read"], expiresInDays: 90 });

      expect(admin.expiresAt).toBe(new Date(mintedAt.getTime() + 7 * DAY_MS).toISOString());
      expect(worker.expiresAt).toBe(new Date(mintedAt.getTime() + 90 * DAY_MS).toISOString());
    });

    test("a lifetime outside 1 to 365 days is refused", async () => {
      const service = createIdentityService(new InMemoryIdentityStorage(), () => mintedAt);
      for (const expiresInDays of [0, -1, 366, 1.5]) {
        const refused = await service
          .createAgent({ agentId: `bad-lifetime-${String(expiresInDays)}`, scopes: ["admin"], expiresInDays })
          .then(() => null, (error: unknown) => error);
        expect(isDatacoreError(refused) && refused.status).toBe(422);
      }
    });

    test("a token works until its expiry and is refused with a 401 after it", async () => {
      const storage = new InMemoryIdentityStorage();
      let now = mintedAt;
      const service = createIdentityService(storage, () => now);
      const admin = await service.createAgent({ agentId: "operator-expiring", scopes: ["admin"], expiresInDays: 1 });

      now = new Date(mintedAt.getTime() + DAY_MS - 1);
      const stillValid = await service.authenticateRequest(createBearerRequest(admin.token));
      expect(stillValid.authenticatedAgentId).toBe("operator-expiring");

      now = new Date(mintedAt.getTime() + DAY_MS);
      await expectDatacoreError(service.authenticateRequest(createBearerRequest(admin.token)), {
        status: 401,
        message: `Token for agent "operator-expiring" expired at ${admin.expiresAt}.`,
      });
    });

    test("tokens minted before expiry existed keep working", async () => {
      const storage = new InMemoryIdentityStorage();
      // A pre-existing row: no expiresAt, as every row has before the column is added.
      const service = createIdentityService(storage, () => new Date("2030-01-01T00:00:00.000Z"));
      const legacy = await createIdentityService(storage).createAgent({ agentId: "old-worker", scopes: ["tasks:read"] });
      const identity = await service.authenticateRequest(createBearerRequest(legacy.token));
      expect(identity.authenticatedAgentId).toBe("old-worker");
    });
  });

  // Token lifecycle proposal part A: the HTTP revoke route's handler. The
  // admin-scope gate runs before the handler (endpoints.ts), and the route
  // itself is exercised against Postgres in
  // tests/e2e/platform.identity-and-claims.e2e.test.ts.
  test("revoke handler revokes the token, returns no token material, and 404s a repeat", async () => {
    const service = createIdentityService();
    const created = await service.createAgent({ agentId: "retiring-worker", scopes: ["events:read"] });
    const revokeRequest = (body: unknown) =>
      new Request("http://datacore.test/api/v1/agents/revoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    const response = await handleRevokeAgent(revokeRequest({ agent_id: "retiring-worker" }), service);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload).toMatchObject({ agent_id: "retiring-worker", scopes: ["events:read"], status: "revoked" });
    expect(typeof payload.revoked_at).toBe("string");
    expect(payload).not.toHaveProperty("token");
    expect(JSON.stringify(payload)).not.toContain(created.token);

    await expectDatacoreError(service.authenticateRequest(createBearerRequest(created.token)), {
      status: 401,
      message: "Unauthorized.",
    });
    await expectDatacoreError(handleRevokeAgent(revokeRequest({ agent_id: "retiring-worker" }), service), {
      status: 404,
      message: 'Agent "retiring-worker" was not found or is already revoked.',
    });
    // a body without agent_id fails schema validation, not the identity service.
    const malformed = await handleRevokeAgent(revokeRequest({}), service).then(
      () => null,
      (error: unknown) => error,
    );
    expect(isDatacoreError(malformed) && malformed.status).toBe(422);
    expect(isDatacoreError(malformed) && malformed.detail?.field).toBe("/agent_id");
  });

  test("allows forwarded identity only for agents with the forward_identity scope", async () => {
    const service = createIdentityService();
    const created = await service.createAgent({
      agentId: "gateway",
      scopes: ["events:write", "forward_identity"],
    });

    const identity = await service.authenticateRequest(
      createBearerRequest(created.token, {
        "x-datacore-forwarded-agent": "codex",
      }),
    );

    expect(identity).toEqual({
      authenticatedAgentId: "gateway",
      effectiveAgentId: "codex",
      forwardedAgentId: "codex",
      legacyShared: false,
      scopes: ["events:write", "forward_identity"],
    });
  });

  test("rejects forwarded identity for agents without the forward_identity scope", async () => {
    const service = createIdentityService();
    const created = await service.createAgent({
      agentId: "worker",
      scopes: ["events:write"],
    });

    await expectDatacoreError(
      service.authenticateRequest(
        createBearerRequest(created.token, {
          "x-datacore-forwarded-agent": "codex",
        }),
      ),
      {
        status: 403,
        message: "Forwarded identity requires the forward_identity scope.",
      },
    );
  });

  test("rejects source mismatch for non-legacy authenticated writes", () => {
    expect(() =>
      applyAuthenticatedWriteContext(
        {
          content: "hello",
          source: "codex",
          type: "note",
        },
        {
          authenticatedAgentId: "claude-code",
          effectiveAgentId: "claude-code",
          legacyShared: false,
          scopes: ["events:write"],
        },
      ),
    ).toThrow("Authenticated agent cannot write events for a different source.");
  });

  test("annotates authenticated write context and preserves legacy bootstrap compatibility", () => {
    const payload = applyAuthenticatedWriteContext(
      {
        content: "hello",
        context: {
          project: "checkout",
        },
        source: "demo-agent",
        type: "note",
      },
      {
        authenticatedAgentId: "legacy-shared",
        effectiveAgentId: "legacy-shared",
        legacyShared: true,
        scopes: ["events:write"],
      },
    );

    expect(payload).toEqual({
      content: "hello",
      context: {
        project: "checkout",
        auth_mode: "legacy_shared_key",
        authenticated_agent_id: "legacy-shared",
      },
      source: "demo-agent",
      type: "note",
    });
  });

  test("legacy shared credentials retain operational scopes without admin", async () => {
    const service = createIdentityService();
    const identity = await service.authenticateRequest(
      createBearerRequest("legacy-bootstrap-key"),
    );

    expect(identity.scopes).toEqual([
      "events:read",
      "events:write",
      "tasks:read",
      "tasks:write",
      "facts:read",
      "facts:rebuild",
    ]);
  });

  test("rejects forwarded identity on the legacy bootstrap key", async () => {
    const service = createIdentityService();

    await expectDatacoreError(
      service.authenticateRequest(
        createBearerRequest("legacy-bootstrap-key", {
          "x-datacore-forwarded-agent": "codex",
        }),
      ),
      {
        status: 403,
        message: "Forwarded identity is unavailable for the legacy shared key.",
      },
    );
  });
});
