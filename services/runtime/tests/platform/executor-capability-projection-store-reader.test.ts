import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import {
  PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
  PREFLIGHT_UNKNOWN_REASON_STALE,
  PREFLIGHT_UNKNOWN_REASON_TABLE_EMPTY,
  PREFLIGHT_UNKNOWN_REASON_TABLE_UNAVAILABLE,
  PROJECTION_CONTRACT_V1,
} from "@datacore/runtime-contracts/executor-capability-projection";
import type { StoredExecutorCapabilityProjection } from "../../src/adapters/storage/contract.ts";
import { readExecutorCapabilityProjectionPreferringStore } from "../../src/features/front-door/executor-capability-projection.ts";

// Oracles anchored here so a contract change breaks one declaration.
const COORDINATOR_AGENT_ID = "coordinator-operator-test";
const NOW = new Date("2026-08-08T12:00:00.000Z");
const FRESH_GENERATED_AT = "2026-08-08T11:59:00.000Z";
const STALE_GENERATED_AT = "2026-08-01T00:00:00.000Z";
const MAX_AGE_SECONDS = 3600;
const STORED_AT_RECENT = "2026-08-08T11:59:30.000Z";
const FILE_PROFILE_ID = "profile-from-file";
const TABLE_PROFILE_ID = "profile-from-table";
const TARGET_AGENT = "worker@impl";
const EXECUTOR_CONFIG_PATH = "/tmp/executor-config.json";
const STORE_FAILURE_MESSAGE = "storage unavailable";

function projectionPayload(
  generatedAt: string,
  profileId: string,
): Record<string, unknown> {
  return {
    capabilities: [
      {
        mcp_tool_bundles: ["implementation_worker"],
        phases: null,
        profile_id: profileId,
        projects: null,
        target_agent: TARGET_AGENT,
        task_types: null,
      },
    ],
    contract: PROJECTION_CONTRACT_V1,
    generated_at: generatedAt,
    source: {
      coordinator_agent_id: COORDINATOR_AGENT_ID,
      executor_config_path: EXECUTOR_CONFIG_PATH,
    },
  };
}

function storedRow(
  projection: Record<string, unknown>,
): StoredExecutorCapabilityProjection {
  return {
    capabilityCount: 1,
    contract: PROJECTION_CONTRACT_V1,
    coordinatorAgentId: COORDINATOR_AGENT_ID,
    generatedAt: String(projection.generated_at),
    projection,
    projectionVersion: 1,
    storedAt: STORED_AT_RECENT,
  };
}

function storeReturning(
  row: StoredExecutorCapabilityProjection | null,
): { getExecutorCapabilityProjection: () => Promise<StoredExecutorCapabilityProjection | null> } {
  return { getExecutorCapabilityProjection: async () => row };
}

async function writeProjectionFile(
  projection: Record<string, unknown>,
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "projection-fallback-"));
  const path = join(dir, "executor-capability-projection.json");
  await writeFile(path, JSON.stringify(projection), "utf8");
  return path;
}

const now = (): Date => NOW;

describe("readExecutorCapabilityProjectionPreferringStore", () => {
  test("prefers the stored row over a usable file", async () => {
    const filePath = await writeProjectionFile(
      projectionPayload(FRESH_GENERATED_AT, FILE_PROFILE_ID),
    );

    const result = await readExecutorCapabilityProjectionPreferringStore(
      storeReturning(
        storedRow(projectionPayload(FRESH_GENERATED_AT, TABLE_PROFILE_ID)),
      ),
      { maxAgeSeconds: MAX_AGE_SECONDS, path: filePath },
      now,
    );

    expect(result.kind).toBe("ok");
    if (result.kind === "ok") {
      expect(result.projection.capabilities[0]?.profile_id).toBe(TABLE_PROFILE_ID);
    }
  });

  test("falls back to the file when no row has been published", async () => {
    const filePath = await writeProjectionFile(
      projectionPayload(FRESH_GENERATED_AT, FILE_PROFILE_ID),
    );

    const result = await readExecutorCapabilityProjectionPreferringStore(
      storeReturning(null),
      { maxAgeSeconds: MAX_AGE_SECONDS, path: filePath },
      now,
    );

    expect(result.kind).toBe("ok");
    if (result.kind === "ok") {
      expect(result.projection.capabilities[0]?.profile_id).toBe(FILE_PROFILE_ID);
    }
  });

  test("reports the table reason, not a file reason, when neither transport has data", async () => {
    const result = await readExecutorCapabilityProjectionPreferringStore(
      storeReturning(null),
      { maxAgeSeconds: MAX_AGE_SECONDS, path: undefined },
      now,
    );

    expect(result).toEqual({
      kind: "unknown",
      reason: PREFLIGHT_UNKNOWN_REASON_TABLE_EMPTY,
    });
  });

  test("a storage failure is distinguishable from an empty table", async () => {
    const result = await readExecutorCapabilityProjectionPreferringStore(
      {
        getExecutorCapabilityProjection: async () => {
          throw new Error(STORE_FAILURE_MESSAGE);
        },
      },
      { maxAgeSeconds: MAX_AGE_SECONDS, path: undefined },
      now,
    );

    expect(result).toEqual({
      kind: "unknown",
      reason: PREFLIGHT_UNKNOWN_REASON_TABLE_UNAVAILABLE,
    });
  });

  test("a storage failure does not silently fall through to a stale file", async () => {
    const filePath = await writeProjectionFile(
      projectionPayload(FRESH_GENERATED_AT, FILE_PROFILE_ID),
    );

    const result = await readExecutorCapabilityProjectionPreferringStore(
      {
        getExecutorCapabilityProjection: async () => {
          throw new Error(STORE_FAILURE_MESSAGE);
        },
      },
      { maxAgeSeconds: MAX_AGE_SECONDS, path: filePath },
      now,
    );

    expect(result.kind).toBe("unknown");
    if (result.kind === "unknown") {
      expect(result.reason).toBe(PREFLIGHT_UNKNOWN_REASON_TABLE_UNAVAILABLE);
    }
  });

  test("staleness is judged on generated_at, so a recently stored old projection is stale", async () => {
    const result = await readExecutorCapabilityProjectionPreferringStore(
      storeReturning(
        storedRow(projectionPayload(STALE_GENERATED_AT, TABLE_PROFILE_ID)),
      ),
      { maxAgeSeconds: MAX_AGE_SECONDS, path: undefined },
      now,
    );

    expect(result.kind).toBe("unknown");
    if (result.kind === "unknown") {
      expect(result.reason).toBe(PREFLIGHT_UNKNOWN_REASON_STALE);
      expect(result.generatedAt?.toISOString()).toBe(STALE_GENERATED_AT);
    }
  });

  test("an invalid stored payload is reported as a shape problem, not as an empty table", async () => {
    const result = await readExecutorCapabilityProjectionPreferringStore(
      storeReturning(
        storedRow({
          ...projectionPayload(FRESH_GENERATED_AT, TABLE_PROFILE_ID),
          generated_at: "not-a-date",
        }),
      ),
      { maxAgeSeconds: MAX_AGE_SECONDS, path: undefined },
      now,
    );

    expect(result.kind).toBe("unknown");
    if (result.kind === "unknown") {
      expect(result.reason).not.toBe(PREFLIGHT_UNKNOWN_REASON_TABLE_EMPTY);
      expect([
        PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
        PREFLIGHT_UNKNOWN_REASON_STALE,
      ]).toContain(result.reason);
    }
  });
});
