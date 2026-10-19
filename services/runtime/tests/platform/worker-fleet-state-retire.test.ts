import { describe, expect, test } from "bun:test";

import type { StorageAdapter, StoredWorkerFleetState } from "../../src/adapters/storage/contract.ts";
import { handleRetireWorkerFleetState } from "../../src/features/workers/fleet-state-handlers.ts";
import { ROUTE_TABLE } from "../../src/platform/contracts/endpoints.ts";

// dcp2 (2026-09-24): a retired host bridge's registry row
// (codex-worker@gpt-5.6-terra) stayed on the roster indefinitely -- registry
// rows never age out, and only the publishing identity could overwrite one.

const STALE_ROW: StoredWorkerFleetState = {
  contract: "worker_fleet_state_v1",
  entryCount: 1,
  generatedAt: "2026-09-20T00:00:00.000Z",
  kind: "registry",
  payload: { workers: [{ agent_id: "codex-worker@gpt-5.6-terra" }] },
  publisherAgentId: "codex-worker@gpt-5.6-terra",
  stateVersion: 7,
  storedAt: "2026-09-20T00:00:00.000Z",
};

function storeWith(rows: StoredWorkerFleetState[]): { store: StorageAdapter; calls: string[] } {
  const calls: string[] = [];
  const store = {
    async deleteWorkerFleetState(kind: string, publisher: string) {
      calls.push(`${kind}:${publisher}`);
      const index = rows.findIndex((row) => row.kind === kind && row.publisherAgentId === publisher);
      return index === -1 ? null : rows.splice(index, 1)[0];
    },
  } as unknown as StorageAdapter;
  return { calls, store };
}

function retire(query: string) {
  return new Request(`http://runtime.test/api/v1/worker-fleet-state?${query}`, { method: "DELETE" });
}

async function expectStatus(promise: Promise<unknown>, status: number): Promise<void> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught);
  expect((error as { status?: number } | undefined)?.status).toBe(status);
}

describe("retiring worker fleet state", () => {
  test("removes exactly the named publisher's row and reports it", async () => {
    const rows = [STALE_ROW, { ...STALE_ROW, publisherAgentId: "codex-worker@gpt-5.6-luna" }];
    const { calls, store } = storeWith(rows);

    const response = await handleRetireWorkerFleetState(
      retire("kind=registry&publisher_agent_id=codex-worker%40gpt-5.6-terra"),
      store,
    );

    expect(await response.json()).toEqual({
      entry_count: 1,
      kind: "registry",
      publisher_agent_id: "codex-worker@gpt-5.6-terra",
      retired: true,
      state_version: 7,
      stored_at: "2026-09-20T00:00:00.000Z",
    });
    expect(calls).toEqual(["registry:codex-worker@gpt-5.6-terra"]);
    // The other publisher's row is untouched.
    expect(rows.map((row) => row.publisherAgentId)).toEqual(["codex-worker@gpt-5.6-luna"]);
  });

  test("requires the publisher, so nothing is retired by omission", async () => {
    const { calls, store } = storeWith([STALE_ROW]);
    await expectStatus(handleRetireWorkerFleetState(retire("kind=registry"), store), 422);
    expect(calls).toEqual([]);
  });

  test("requires a supported kind", async () => {
    const { calls, store } = storeWith([STALE_ROW]);
    await expectStatus(
      handleRetireWorkerFleetState(retire("kind=everything&publisher_agent_id=x"), store),
      422,
    );
    expect(calls).toEqual([]);
  });

  test("reports a publisher with no row as not found", async () => {
    const { store } = storeWith([]);
    await expectStatus(
      handleRetireWorkerFleetState(retire("kind=registry&publisher_agent_id=nobody"), store),
      404,
    );
  });

  test("an adapter without retirement says so instead of pretending", async () => {
    await expectStatus(
      handleRetireWorkerFleetState(retire("kind=registry&publisher_agent_id=x"), {} as StorageAdapter),
      501,
    );
  });

  test("the route is operator-only (admin scope)", () => {
    const route = ROUTE_TABLE.find((entry) => entry.handler === "retireWorkerFleetState");
    expect(route?.method).toBe("DELETE");
    expect(route?.requiredScopes).toEqual(["admin"]);
  });
});
