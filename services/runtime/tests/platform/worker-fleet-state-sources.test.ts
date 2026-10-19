import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  WORKER_FLEET_STATE_CONTRACT_V1,
  WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS,
  WORKER_FLEET_STATE_PRESENCE_MAX_WINDOW_SECONDS,
} from "@datacore/runtime-contracts/worker-fleet-state";

import type { StorageAdapter } from "../../src/adapters/storage/contract.ts";
import { resolvePresence, resolveRegistry } from "../../src/features/workers/sources.ts";

/**
 * ADR 0028 reader precedence. These tests exist because the failure this slice
 * fixes was silent: hosted Runtime read a presence snapshot frozen at deploy
 * time and reported every worker not_live, which is indistinguishable from an
 * idle fleet unless the reader says which source answered.
 */

const NOW_MS = Date.parse("2026-08-21T00:00:00.000Z");

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "fleet-state-"));
}

function storageReturning(
  rows: Record<string, { storedAt: string; payload: unknown } | undefined>,
): StorageAdapter {
  return {
    async getWorkerFleetState(kind: string) {
      const row = rows[kind];
      if (!row) {
        return null;
      }
      return {
        contract: WORKER_FLEET_STATE_CONTRACT_V1,
        entryCount: 1,
        generatedAt: row.storedAt,
        kind,
        payload: row.payload,
        publisherAgentId: "bridge@host",
        stateVersion: 3,
        storedAt: row.storedAt,
      };
    },
  } as unknown as StorageAdapter;
}

function isoSecondsAgo(seconds: number): string {
  return new Date(NOW_MS - seconds * 1000).toISOString();
}

function storageListing(
  rows: readonly { publisher: string; storedAt: string; payload: unknown }[],
): StorageAdapter {
  const mapped = rows.map((row) => ({
    contract: WORKER_FLEET_STATE_CONTRACT_V1,
    entryCount: 1,
    generatedAt: row.storedAt,
    kind: "registry",
    payload: row.payload,
    publisherAgentId: row.publisher,
    stateVersion: 1,
    storedAt: row.storedAt,
  }));
  return {
    async getWorkerFleetState() {
      return mapped[0] ?? null;
    },
    async listWorkerFleetStates() {
      return mapped;
    },
  } as unknown as StorageAdapter;
}

describe("multi-publisher fleet state (one row per host bridge)", () => {
  test("merges every publisher's registry instead of keeping only the newest row", async () => {
    // 2026-09-23: an implementation bridge and two review bridges each published
    // a registry row. Reading only the newest row made whichever bridge
    // heartbeated last the whole fleet, and the review workers read as
    // "not registered" even though their bridges were up.
    const resolved = await resolveRegistry(
      "/nonexistent/registry.json",
      storageListing([
        { publisher: "codex-review@gpt-6-sol", storedAt: isoSecondsAgo(1), payload: { workers: [{ agent_id: "codex-review@gpt-6-sol", phases: ["review"] }] } },
        { publisher: "codex-worker@gpt-6-luna", storedAt: isoSecondsAgo(4), payload: { workers: [{ agent_id: "codex-worker@gpt-6-luna", phases: ["implementation", "rework"] }] } },
      ]),
      NOW_MS,
    );

    expect(resolved.source).toBe("runtime_table");
    expect(resolved.items.map((worker) => worker.agentId).sort()).toEqual([
      "codex-review@gpt-6-sol",
      "codex-worker@gpt-6-luna",
    ]);
  });

  test("when two rows name the same agent, the newest row's entry wins", async () => {
    const resolved = await resolveRegistry(
      "/nonexistent/registry.json",
      storageListing([
        { publisher: "bridge-b", storedAt: isoSecondsAgo(1), payload: { workers: [{ agent_id: "w@m", phases: ["review"] }] } },
        { publisher: "bridge-a", storedAt: isoSecondsAgo(9), payload: { workers: [{ agent_id: "w@m", phases: ["implementation"] }] } },
      ]),
      NOW_MS,
    );

    expect(resolved.items).toHaveLength(1);
    expect(resolved.items[0]?.phases).toEqual(["review"]);
  });

  test("a stale presence row drops out while fresh publishers stay", async () => {
    const storage = {
      async getWorkerFleetState() { return null; },
      async listWorkerFleetStates() {
        return [
          { contract: WORKER_FLEET_STATE_CONTRACT_V1, entryCount: 1, generatedAt: isoSecondsAgo(2), kind: "presence", payload: { workers: [{ agent_id: "fresh@m", last_heartbeat_at: isoSecondsAgo(2) }] }, publisherAgentId: "fresh", stateVersion: 1, storedAt: isoSecondsAgo(2) },
          { contract: WORKER_FLEET_STATE_CONTRACT_V1, entryCount: 1, generatedAt: isoSecondsAgo(WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS + 5), kind: "presence", payload: { workers: [{ agent_id: "dead@m" }] }, publisherAgentId: "dead", stateVersion: 1, storedAt: isoSecondsAgo(WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS + 5) },
        ];
      },
    } as unknown as StorageAdapter;

    const resolved = await resolvePresence("/nonexistent/presence.json", storage, NOW_MS);

    expect(resolved.source).toBe("runtime_table");
    expect(resolved.items.map((worker) => worker.agentId)).toEqual(["fresh@m"]);
  });
});

describe("ADR 0028 worker fleet state reader precedence", () => {
  test("a fresh presence row answers instead of the file", async () => {
    const dir = tempDir();
    try {
      const path = join(dir, "presence.json");
      writeFileSync(path, JSON.stringify({
        contract: "launcher_session_heartbeat_v1",
        workers: [{ agent_id: "from-file@opus", last_heartbeat_at: isoSecondsAgo(5) }],
      }), "utf8");

      const resolved = await resolvePresence(
        path,
        storageReturning({
          presence: {
            storedAt: isoSecondsAgo(10),
            payload: {
              contract: "launcher_session_heartbeat_v1",
              workers: [{ agent_id: "from-table@opus", last_heartbeat_at: isoSecondsAgo(10) }],
            },
          },
        }),
        NOW_MS,
      );

      expect(resolved.source).toBe("runtime_table");
      expect(resolved.items.map((worker) => worker.agentId)).toEqual(["from-table@opus"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("a presence row past the staleness window falls through to the file", async () => {
    const dir = tempDir();
    try {
      const path = join(dir, "presence.json");
      writeFileSync(path, JSON.stringify({
        workers: [{ agent_id: "from-file@opus", last_heartbeat_at: isoSecondsAgo(5) }],
      }), "utf8");

      const resolved = await resolvePresence(
        path,
        storageReturning({
          presence: {
            // One second past the window is enough: this is the exact shape of the
            // hosted failure, where a frozen row kept answering authoritatively.
            storedAt: isoSecondsAgo(WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS + 1),
            payload: { workers: [{ agent_id: "from-table@opus" }] },
          },
        }),
        NOW_MS,
      );

      expect(resolved.source).toBe("file");
      expect(resolved.items.map((worker) => worker.agentId)).toEqual(["from-file@opus"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("a registry row does not expire, because it carries no liveness meaning", async () => {
    const dir = tempDir();
    try {
      const path = join(dir, "registry.json");
      writeFileSync(path, JSON.stringify({ workers: [{ agent_id: "from-file@opus" }] }), "utf8");

      const resolved = await resolveRegistry(
        path,
        storageReturning({
          registry: {
            storedAt: isoSecondsAgo(7 * 24 * 60 * 60),
            payload: { workers: [{ agent_id: "from-table@opus", phases: ["implementation"] }] },
          },
        }),
        NOW_MS,
      );

      expect(resolved.source).toBe("runtime_table");
      expect(resolved.items.map((worker) => worker.agentId)).toEqual(["from-table@opus"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("no row and no file reports missing rather than file", async () => {
    const resolved = await resolvePresence(
      join(tempDir(), "absent.json"),
      storageReturning({}),
      NOW_MS,
    );

    // "the file said no workers" and "there was no file" are different facts and
    // only the second is an operator action.
    expect(resolved.source).toBe("missing");
    expect(resolved.status).toBe("missing");
    expect(resolved.items).toEqual([]);
  });

  test("a storage failure falls back to the file instead of taking the gate down", async () => {
    const dir = tempDir();
    try {
      const path = join(dir, "presence.json");
      writeFileSync(path, JSON.stringify({
        workers: [{ agent_id: "from-file@opus", last_heartbeat_at: isoSecondsAgo(5) }],
      }), "utf8");

      const failing = {
        async getWorkerFleetState() {
          throw new Error("database unavailable");
        },
      } as unknown as StorageAdapter;

      const resolved = await resolvePresence(path, failing, NOW_MS);

      expect(resolved.source).toBe("file");
      expect(resolved.items.map((worker) => worker.agentId)).toEqual(["from-file@opus"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("with no storage configured at all the reader stays file-only", async () => {
    const dir = tempDir();
    try {
      const path = join(dir, "registry.json");
      writeFileSync(path, JSON.stringify({ workers: [{ agent_id: "local@opus" }] }), "utf8");

      const resolved = await resolveRegistry(path, undefined, NOW_MS);

      expect(resolved.source).toBe("file");
      expect(resolved.items.map((worker) => worker.agentId)).toEqual(["local@opus"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("presence freshness follows the window the publisher declares", () => {
  test("a row older than the default stays fresh when its workers declare a longer window", async () => {
    const dir = tempDir();
    try {
      const path = join(dir, "presence.json");
      writeFileSync(path, JSON.stringify({
        workers: [{ agent_id: "from-file@opus", last_heartbeat_at: isoSecondsAgo(5) }],
      }), "utf8");

      // An operator who raises DATACORE_WORKER_PRESENCE_STALE_AFTER_SECONDS on the
      // host must not get a Runtime that silently discards rows the publisher
      // still considers fresh. That would be the frozen-snapshot failure again,
      // wearing a config-drift costume.
      const resolved = await resolvePresence(
        path,
        storageReturning({
          presence: {
            storedAt: isoSecondsAgo(300),
            payload: {
              workers: [{
                agent_id: "from-table@opus",
                last_heartbeat_at: isoSecondsAgo(300),
                stale_after_seconds: 600,
              }],
            },
          },
        }),
        NOW_MS,
      );

      expect(resolved.source).toBe("runtime_table");
      expect(resolved.items.map((worker) => worker.agentId)).toEqual(["from-table@opus"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("the longest declared window in the row governs, not the shortest", async () => {
    const resolved = await resolvePresence(
      join(tempDir(), "absent.json"),
      storageReturning({
        presence: {
          storedAt: isoSecondsAgo(200),
          payload: {
            workers: [
              { agent_id: "short@opus", stale_after_seconds: 60 },
              { agent_id: "long@opus", stale_after_seconds: 900 },
            ],
          },
        },
      }),
      NOW_MS,
    );

    // The row is worth reading while ANY worker in it could still be live;
    // per-worker liveness then decides each one.
    expect(resolved.source).toBe("runtime_table");
    expect(resolved.items).toHaveLength(2);
  });

  test("a window beyond the ceiling is ignored rather than honoured", async () => {
    const dir = tempDir();
    try {
      const path = join(dir, "presence.json");
      writeFileSync(path, JSON.stringify({
        workers: [{ agent_id: "from-file@opus", last_heartbeat_at: isoSecondsAgo(5) }],
      }), "utf8");

      const resolved = await resolvePresence(
        path,
        storageReturning({
          presence: {
            storedAt: isoSecondsAgo(WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS + 1),
            payload: {
              workers: [{
                agent_id: "from-table@opus",
                // Presence that effectively never expires is the frozen snapshot
                // by another name, so configuration must not be able to buy it.
                stale_after_seconds: WORKER_FLEET_STATE_PRESENCE_MAX_WINDOW_SECONDS + 1,
              }],
            },
          },
        }),
        NOW_MS,
      );

      expect(resolved.source).toBe("file");
      expect(resolved.items.map((worker) => worker.agentId)).toEqual(["from-file@opus"]);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("a row that declares no window falls back to the default", async () => {
    const fresh = await resolvePresence(
      join(tempDir(), "absent.json"),
      storageReturning({
        presence: {
          storedAt: isoSecondsAgo(WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS - 1),
          payload: { workers: [{ agent_id: "undeclared@opus" }] },
        },
      }),
      NOW_MS,
    );
    expect(fresh.source).toBe("runtime_table");

    const stale = await resolvePresence(
      join(tempDir(), "absent.json"),
      storageReturning({
        presence: {
          storedAt: isoSecondsAgo(WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS + 1),
          payload: { workers: [{ agent_id: "undeclared@opus" }] },
        },
      }),
      NOW_MS,
    );
    expect(stale.source).toBe("missing");
  });
});
