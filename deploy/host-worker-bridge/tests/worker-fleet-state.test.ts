import { afterEach, describe, expect, test } from "bun:test";
import { publishWorkerFleetState } from "../src/workers/fleet-state";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { makeConfig } = bridgeFixtures;

/**
 * Types a fetch stub as fetch without asserting across incompatible shapes.
 * `as typeof fetch` does not typecheck: fetch carries a `preconnect` property
 * that a bare async function does not have.
 */
function stubFetch(
  handler: (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return Object.assign(handler, { preconnect: () => {} }) as unknown as typeof fetch;
}

describe("worker fleet state publishing (ADR 0028)", () => {
  test("publishes nothing when Runtime access is not configured", async () => {
    // An unconfigured bridge must keep behaving exactly as before rather than
    // erroring on every heartbeat, so this is a silent no-op, not a warning.
    let called = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = stubFetch(async () => {
      called = true;
      return new Response("{}", { status: 200 });
    });

    try {
      await publishWorkerFleetState(
        "presence",
        { workers: [] },
        makeConfig({ runtimeToken: undefined, runtimeUrl: undefined }),
      );
      expect(called).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("posts the envelope with contract, kind and a generated_at stamp", async () => {
    const requests: Array<{ body: any; headers: Headers; url: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = stubFetch(async (url, init) => {
      requests.push({
        body: JSON.parse(String(init?.body)),
        headers: new Headers(init?.headers),
        url: String(url),
      });
      return new Response("{}", { status: 200 });
    });

    try {
      await publishWorkerFleetState(
        "registry",
        { workers: [{ agent_id: "claude-worker@opus" }] },
        makeConfig({ runtimeToken: "token", runtimeUrl: "https://runtime.example" }),
      );

      expect(requests).toHaveLength(1);
      expect(requests[0].url).toBe("https://runtime.example/api/v1/worker-fleet-state");
      expect(requests[0].headers.get("authorization")).toBe("Bearer token");
      expect(requests[0].body.state.contract).toBe("worker_fleet_state_v1");
      expect(requests[0].body.state.kind).toBe("registry");
      expect(Number.isNaN(Date.parse(requests[0].body.state.generated_at))).toBe(false);
      expect(requests[0].body.state.workers).toHaveLength(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("a rejected or unreachable publish never throws into the heartbeat", async () => {
    const originalFetch = globalThis.fetch;

    try {
      globalThis.fetch = stubFetch(async () => new Response("nope", { status: 503 }));
      await publishWorkerFleetState("presence", { workers: [] }, makeConfig({
        runtimeToken: "token",
        runtimeUrl: "https://runtime.example",
      }));

      globalThis.fetch = stubFetch(async () => { throw new Error("ECONNREFUSED"); });
      await publishWorkerFleetState("presence", { workers: [] }, makeConfig({
        runtimeToken: "token",
        runtimeUrl: "https://runtime.example",
      }));
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Reaching here is the assertion: presence must keep being written locally
    // even when Runtime is unreachable, so neither path may propagate.
    expect(true).toBe(true);
  });
});
