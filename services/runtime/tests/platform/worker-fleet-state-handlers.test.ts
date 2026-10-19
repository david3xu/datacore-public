import { describe, expect, test } from "bun:test";

import { WORKER_FLEET_STATE_CONTRACT_V1 } from "@datacore/runtime-contracts/worker-fleet-state";
import { RUNTIME_WORKER_FLEET_STATE_PATH } from "@datacore/runtime-contracts/runtime-http-paths";

import type { StorageAdapter } from "../../src/adapters/storage/contract.ts";
import {
  handlePublishWorkerFleetState,
  handleReadWorkerFleetState,
} from "../../src/features/workers/fleet-state-handlers.ts";

const BASE_URL = `http://127.0.0.1:43123${RUNTIME_WORKER_FLEET_STATE_PATH}`;

function publishRequest(state: unknown): Request {
  return new Request(BASE_URL, {
    body: JSON.stringify({ state }),
    method: "POST",
  });
}

function recordingStorage(): {
  readonly adapter: StorageAdapter;
  readonly published: unknown[];
} {
  const published: unknown[] = [];
  const adapter = {
    async publishWorkerFleetState(input: Record<string, unknown>) {
      published.push(input);
      return { ...input, stateVersion: 1, storedAt: "2026-08-21T00:00:00.000Z" };
    },
  } as unknown as StorageAdapter;
  return { adapter, published };
}

describe("worker fleet state HTTP surface (ADR 0028)", () => {
  test("publishes with the authenticated identity as the publisher", async () => {
    const { adapter, published } = recordingStorage();

    const response = await handlePublishWorkerFleetState(
      publishRequest({
        contract: WORKER_FLEET_STATE_CONTRACT_V1,
        generated_at: "2026-08-21T00:00:00.000Z",
        kind: "presence",
        workers: [{ agent_id: "claude-worker@opus" }, { agent_id: "claude-review@opus" }],
      }),
      adapter,
      "bridge@host",
    );

    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, unknown>;
    expect(body.publisher_agent_id).toBe("bridge@host");
    expect(body.kind).toBe("presence");
    // entry_count comes from the payload rather than the caller, so a publisher
    // cannot misreport how much state it sent.
    expect(body.entry_count).toBe(2);
    expect(published).toHaveLength(1);
  });

  test("rejects a contract version this Runtime does not accept", async () => {
    const { adapter } = recordingStorage();

    await expect(handlePublishWorkerFleetState(
      publishRequest({
        contract: "worker_fleet_state_v0",
        generated_at: "2026-08-21T00:00:00.000Z",
        kind: "presence",
      }),
      adapter,
      "bridge@host",
    )).rejects.toThrow(/state.contract/);
  });

  test("rejects an unknown kind at the boundary where the caller sees it", async () => {
    const { adapter } = recordingStorage();

    await expect(handlePublishWorkerFleetState(
      publishRequest({
        contract: WORKER_FLEET_STATE_CONTRACT_V1,
        generated_at: "2026-08-21T00:00:00.000Z",
        kind: "workspaces",
      }),
      adapter,
      "bridge@host",
    )).rejects.toThrow(/state.kind/);
  });

  test("rejects a non-timestamp generated_at", async () => {
    const { adapter } = recordingStorage();

    await expect(handlePublishWorkerFleetState(
      publishRequest({
        contract: WORKER_FLEET_STATE_CONTRACT_V1,
        generated_at: "whenever",
        kind: "registry",
      }),
      adapter,
      "bridge@host",
    )).rejects.toThrow(/generated_at/);
  });

  test("reading requires a kind, since one row per kind is the storage shape", async () => {
    const adapter = { async getWorkerFleetState() { return null; } } as unknown as StorageAdapter;

    await expect(handleReadWorkerFleetState(
      new Request(BASE_URL),
      adapter,
    )).rejects.toThrow(/kind/);
  });

  test("reading reports age so a caller can tell fresh state from frozen state", async () => {
    const storedAt = new Date(Date.now() - 45_000).toISOString();
    const adapter = {
      async getWorkerFleetState() {
        return {
          contract: WORKER_FLEET_STATE_CONTRACT_V1,
          entryCount: 1,
          generatedAt: storedAt,
          kind: "presence",
          payload: { workers: [{ agent_id: "claude-worker@opus" }] },
          publisherAgentId: "bridge@host",
          stateVersion: 7,
          storedAt,
        };
      },
    } as unknown as StorageAdapter;

    const response = await handleReadWorkerFleetState(
      new Request(`${BASE_URL}?kind=presence`),
      adapter,
    );

    const body = await response.json() as Record<string, unknown>;
    expect(body.state_version).toBe(7);
    expect(body.age_seconds as number).toBeGreaterThanOrEqual(44);
  });

  test("a kind that has never been published is a 404, not an empty success", async () => {
    const adapter = { async getWorkerFleetState() { return null; } } as unknown as StorageAdapter;

    await expect(handleReadWorkerFleetState(
      new Request(`${BASE_URL}?kind=registry`),
      adapter,
    )).rejects.toThrow(/No worker fleet state/);
  });
});
