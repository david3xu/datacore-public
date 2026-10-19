import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CliExecutorProfile } from "../../src/executor/contract.ts";
import {
  buildExecutorCapabilityProjection,
  PROJECTION_CONTRACT_V1,
  PROJECTION_FILE_MODE,
  publishExecutorCapabilityProjection,
  writeExecutorCapabilityProjection,
  type ExecutorCapabilityProjection,
  type ExecutorCapabilityProjectionSource,
} from "../../src/executor/projection.ts";

function profile(overrides: Partial<CliExecutorProfile> = {}): CliExecutorProfile {
  return {
    command: ["worker"],
    envAllowlist: [],
    executorId: "codex-worker",
    maxParallelism: 1,
    mcpToolBundles: ["implementation_worker"],
    mode: "cli",
    retryBudget: 0,
    sessionPolicy: "new_session",
    targetAgent: "codex-worker@impl",
    timeoutSeconds: 60,
    ...overrides,
  };
}

const SOURCE: ExecutorCapabilityProjectionSource = {
  coordinator_agent_id: "coordinator-test",
  executor_config_path: "/tmp/executor-config.json",
};

function tmpProjectionDir(): string {
  return mkdtempSync(join(tmpdir(), "dc-projection-"));
}

describe("buildExecutorCapabilityProjection", () => {
  test("emits the v1 contract identifier", () => {
    const projection = buildExecutorCapabilityProjection([], SOURCE);
    expect(projection.contract).toBe(PROJECTION_CONTRACT_V1);
  });

  test("returns empty capabilities for empty profile list", () => {
    const projection = buildExecutorCapabilityProjection([], SOURCE);
    expect(projection.capabilities).toEqual([]);
  });

  test("preserves the source block verbatim", () => {
    const projection = buildExecutorCapabilityProjection([], SOURCE);
    expect(projection.source).toEqual(SOURCE);
  });

  test("uses the injected clock and truncates ms", () => {
    const fixed = new Date("2026-05-05T12:34:56.789Z");
    const projection = buildExecutorCapabilityProjection([], SOURCE, () => fixed);
    expect(projection.generated_at).toBe("2026-05-05T12:34:56Z");
  });

  test("maps a CLI profile to a single capability tuple", () => {
    const projection = buildExecutorCapabilityProjection(
      [profile({ executorId: "p1", targetAgent: "agent-a", projects: ["alpha"], phases: ["impl"], taskTypes: ["impl"] })],
      SOURCE,
    );
    expect(projection.capabilities).toEqual([
      {
        mcp_tool_bundles: ["implementation_worker"],
        phases: ["impl"],
        profile_id: "p1",
        projects: ["alpha"],
        target_agent: "agent-a",
        task_types: ["impl"],
      },
    ]);
  });

  test("treats absent allowlist as null (matches-any)", () => {
    const projection = buildExecutorCapabilityProjection([profile({ executorId: "any" })], SOURCE);
    expect(projection.capabilities[0]).toMatchObject({
      phases: null,
      projects: null,
      task_types: null,
    });
  });

  test("treats empty allowlist as null (matches-any)", () => {
    const projection = buildExecutorCapabilityProjection(
      [profile({ executorId: "p", projects: [], phases: [], taskTypes: [] })],
      SOURCE,
    );
    expect(projection.capabilities[0]).toMatchObject({
      phases: null,
      projects: null,
      task_types: null,
    });
  });

  test("sorts allowlist values alphabetically for determinism", () => {
    const projection = buildExecutorCapabilityProjection(
      [profile({ executorId: "p", projects: ["zeta", "alpha", "mu"] })],
      SOURCE,
    );
    expect(projection.capabilities[0].projects).toEqual(["alpha", "mu", "zeta"]);
  });

  test("sorts capabilities by profile_id for determinism", () => {
    const projection = buildExecutorCapabilityProjection(
      [
        profile({ executorId: "zulu" }),
        profile({ executorId: "alpha" }),
        profile({ executorId: "mike" }),
      ],
      SOURCE,
    );
    expect(projection.capabilities.map((c) => c.profile_id)).toEqual(["alpha", "mike", "zulu"]);
  });

  test("does not mutate the input allowlist arrays", () => {
    const projects = ["zeta", "alpha"];
    buildExecutorCapabilityProjection([profile({ executorId: "p", projects })], SOURCE);
    expect(projects).toEqual(["zeta", "alpha"]);
  });
});

describe("writeExecutorCapabilityProjection", () => {
  test("writes JSON with a trailing newline", () => {
    const dir = tmpProjectionDir();
    try {
      const path = join(dir, "projection.json");
      const projection = buildExecutorCapabilityProjection([profile()], SOURCE);
      writeExecutorCapabilityProjection(path, projection);
      const raw = readFileSync(path, "utf8");
      expect(raw.endsWith("\n")).toBe(true);
      expect(JSON.parse(raw)).toEqual(projection as unknown as Record<string, unknown>);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("creates intermediate directories", () => {
    const dir = tmpProjectionDir();
    try {
      const path = join(dir, "deep", "nested", "projection.json");
      writeExecutorCapabilityProjection(path, buildExecutorCapabilityProjection([], SOURCE));
      expect(statSync(path).isFile()).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("sets file mode to 0600 (owner read-write only)", () => {
    const dir = tmpProjectionDir();
    try {
      const path = join(dir, "projection.json");
      writeExecutorCapabilityProjection(path, buildExecutorCapabilityProjection([], SOURCE));
      const mode = statSync(path).mode & 0o777;
      expect(mode).toBe(PROJECTION_FILE_MODE);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("overwrites existing file atomically", () => {
    const dir = tmpProjectionDir();
    try {
      const path = join(dir, "projection.json");
      writeFileSync(path, "stale content");
      const projection = buildExecutorCapabilityProjection([profile()], SOURCE);
      writeExecutorCapabilityProjection(path, projection);
      const raw = readFileSync(path, "utf8");
      expect(JSON.parse(raw)).toEqual(projection as unknown as Record<string, unknown>);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("publishExecutorCapabilityProjection", () => {
  test("returns the projection on successful publish", () => {
    const dir = tmpProjectionDir();
    try {
      const path = join(dir, "projection.json");
      const result = publishExecutorCapabilityProjection(path, [profile()], SOURCE);
      expect(result).toBeDefined();
      expect(result?.contract).toBe(PROJECTION_CONTRACT_V1);
      expect(statSync(path).isFile()).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns undefined when write fails (does not throw)", () => {
    // Force write failure by passing a path whose parent is a regular file,
    // not a directory. mkdirSync(dirname(path), { recursive: true }) will
    // throw EEXIST because the parent already exists as a file.
    const dir = tmpProjectionDir();
    try {
      const blockingFile = join(dir, "not-a-dir");
      writeFileSync(blockingFile, "blocker");
      const path = join(blockingFile, "projection.json");
      const result = publishExecutorCapabilityProjection(path, [profile()], SOURCE);
      expect(result).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("file content matches the returned projection structure", () => {
    const dir = tmpProjectionDir();
    try {
      const path = join(dir, "projection.json");
      const fixed = new Date("2026-05-05T00:00:00.000Z");
      const result = publishExecutorCapabilityProjection(
        path,
        [
          profile({ executorId: "p1", targetAgent: "a", projects: ["x"] }),
          profile({ executorId: "p0", targetAgent: "b" }),
        ],
        SOURCE,
        () => fixed,
      );
      expect(result).toBeDefined();
      const onDisk = JSON.parse(readFileSync(path, "utf8")) as ExecutorCapabilityProjection;
      expect(onDisk).toEqual(result as unknown as ExecutorCapabilityProjection);
      expect(onDisk.capabilities.map((c) => c.profile_id)).toEqual(["p0", "p1"]);
      expect(onDisk.generated_at).toBe("2026-05-05T00:00:00Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
