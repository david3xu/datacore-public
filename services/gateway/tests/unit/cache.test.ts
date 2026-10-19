import { describe, expect, it } from "bun:test";

import { RuntimeIdentityCache } from "../../src/auth/cache.js";
import type { RuntimeIdentityResolution } from "../../src/runtime/client.js";

function identity(agentId: string): RuntimeIdentityResolution {
  return {
    authenticatedAgentId: agentId,
    effectiveAgentId: agentId,
    legacyShared: false,
    scopes: ["events:write"],
  };
}

describe("RuntimeIdentityCache", () => {
  it("returns cached entries until ttl expiry", async () => {
    const cache = new RuntimeIdentityCache(10_000, 10);
    let calls = 0;

    const first = await cache.resolve({ bearerToken: "token-a" }, async () => {
      calls += 1;
      return identity("agent-a");
    });
    const second = await cache.resolve({ bearerToken: "token-a" }, async () => {
      calls += 1;
      return identity("agent-a-2");
    });

    expect(first.effectiveAgentId).toBe("agent-a");
    expect(second.effectiveAgentId).toBe("agent-a");
    expect(calls).toBe(1);
  });

  it("evicts least-recently-used entries after max size", async () => {
    const cache = new RuntimeIdentityCache(10_000, 1);

    await cache.resolve({ bearerToken: "token-a" }, async () => identity("agent-a"));
    await cache.resolve({ bearerToken: "token-b" }, async () => identity("agent-b"));

    let refreshCalls = 0;
    const refreshed = await cache.resolve({ bearerToken: "token-a" }, async () => {
      refreshCalls += 1;
      return identity("agent-a-fresh");
    });

    expect(refreshCalls).toBe(1);
    expect(refreshed.effectiveAgentId).toBe("agent-a-fresh");
  });
});
