import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION,
} from "@datacore/runtime-contracts/executor-capability-projection";

import {
  DEFAULT_PROJECTION_MAX_AGE_SECONDS,
  DEFAULT_PROJECTION_PATH,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_UNKNOWN,
  PROJECTION_CONTRACT_V1,
  PROJECTION_MAX_AGE_ENV,
  PROJECTION_PATH_ENV,
  evaluatePreflightAgainstProjection,
  preflightWakeWorker,
  readExecutorCapabilityProjection,
  resolveProjectionReaderConfig,
  type ExecutorCapabilityProjection,
  type ProjectionReaderConfig,
} from "../../src/features/front-door/executor-capability-projection.ts";

const FIXED_NOW = new Date("2026-05-05T12:00:00.000Z");
const fixedClock = () => FIXED_NOW;

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), "dc-runtime-projection-"));
}

function projection(partial: Partial<ExecutorCapabilityProjection> = {}): ExecutorCapabilityProjection {
  return {
    capabilities: partial.capabilities ?? [
      {
        phases: null,
        profile_id: "p1",
        mcp_tool_bundles: ["implementation_worker"],
        projects: ["datacore-platform"],
        target_agent: "codex-worker@impl",
        task_types: null,
      },
    ],
    contract: PROJECTION_CONTRACT_V1,
    generated_at: partial.generated_at ?? "2026-05-05T11:59:30Z",
    source: partial.source ?? {
      coordinator_agent_id: "coordinator-test",
      executor_config_path: "/tmp/executor-config.json",
    },
  };
}

function writeProjectionFile(dir: string, content: unknown): string {
  const path = join(dir, "projection.json");
  const body = typeof content === "string" ? content : JSON.stringify(content);
  writeFileSync(path, body);
  return path;
}

// =======================================================================
// resolveProjectionReaderConfig
// =======================================================================

describe("resolveProjectionReaderConfig", () => {
  test("falls back to defaults when env is empty", () => {
    const config = resolveProjectionReaderConfig({});
    expect(config.path).toBe(DEFAULT_PROJECTION_PATH);
    expect(config.maxAgeSeconds).toBe(DEFAULT_PROJECTION_MAX_AGE_SECONDS);
  });

  test("uses path override when env set", () => {
    const config = resolveProjectionReaderConfig({
      [PROJECTION_PATH_ENV]: "/custom/projection.json",
    });
    expect(config.path).toBe("/custom/projection.json");
  });

  test("uses max age override when env is a valid positive integer", () => {
    const config = resolveProjectionReaderConfig({
      [PROJECTION_MAX_AGE_ENV]: "120",
    });
    expect(config.maxAgeSeconds).toBe(120);
  });

  test("falls back to default when max age env is invalid", () => {
    const config = resolveProjectionReaderConfig({
      [PROJECTION_MAX_AGE_ENV]: "not-a-number",
    });
    expect(config.maxAgeSeconds).toBe(DEFAULT_PROJECTION_MAX_AGE_SECONDS);
  });

  test("falls back to default when max age env is zero or negative", () => {
    const zero = resolveProjectionReaderConfig({ [PROJECTION_MAX_AGE_ENV]: "0" });
    const negative = resolveProjectionReaderConfig({ [PROJECTION_MAX_AGE_ENV]: "-30" });
    expect(zero.maxAgeSeconds).toBe(DEFAULT_PROJECTION_MAX_AGE_SECONDS);
    expect(negative.maxAgeSeconds).toBe(DEFAULT_PROJECTION_MAX_AGE_SECONDS);
  });

  test("treats whitespace-only path env as unset", () => {
    const config = resolveProjectionReaderConfig({ [PROJECTION_PATH_ENV]: "   " });
    expect(config.path).toBe(DEFAULT_PROJECTION_PATH);
  });
});

// =======================================================================
// readExecutorCapabilityProjection
// =======================================================================

describe("readExecutorCapabilityProjection", () => {
  test("returns unknown when path is undefined", async () => {
    const result = await readExecutorCapabilityProjection({ path: undefined, maxAgeSeconds: 60 }, fixedClock);
    expect(result.kind).toBe("unknown");
    if (result.kind === "unknown") {
      expect(result.reason).toContain("not configured");
    }
  });

  test("returns unknown when file is missing", async () => {
    const dir = tmpDir();
    try {
      const result = await readExecutorCapabilityProjection({
        maxAgeSeconds: 60,
        path: join(dir, "absent.json"),
      }, fixedClock);
      expect(result.kind).toBe("unknown");
      if (result.kind === "unknown") {
        expect(result.reason).toContain("not found");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns unknown when JSON is malformed", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, "this is not json");
      const result = await readExecutorCapabilityProjection({ path, maxAgeSeconds: 60 }, fixedClock);
      expect(result.kind).toBe("unknown");
      if (result.kind === "unknown") {
        expect(result.reason).toContain("not valid JSON");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns unknown when shape is invalid (missing fields)", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, { contract: PROJECTION_CONTRACT_V1 });
      const result = await readExecutorCapabilityProjection({ path, maxAgeSeconds: 60 }, fixedClock);
      expect(result.kind).toBe("unknown");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns unknown when capabilities array contains invalid entries", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, {
        capabilities: [{ profile_id: "p1" }],  // missing target_agent
        contract: PROJECTION_CONTRACT_V1,
        generated_at: "2026-05-05T11:59:30Z",
        source: {
          coordinator_agent_id: "c",
          executor_config_path: "/tmp/x.json",
        },
      });
      const result = await readExecutorCapabilityProjection({ path, maxAgeSeconds: 60 }, fixedClock);
      expect(result.kind).toBe("unknown");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns unknown when generated_at is not a parseable date", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, projection({ generated_at: "not-a-date" }));
      const result = await readExecutorCapabilityProjection({ path, maxAgeSeconds: 60 }, fixedClock);
      expect(result.kind).toBe("unknown");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns unknown when projection is older than max age", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(
        dir,
        projection({ generated_at: "2026-05-05T11:00:00Z" }),  // 60 minutes old
      );
      const result = await readExecutorCapabilityProjection({ path, maxAgeSeconds: 60 }, fixedClock);
      expect(result.kind).toBe("unknown");
      if (result.kind === "unknown") {
        expect(result.reason).toContain("stale");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns ok with parsed projection when fresh and valid", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, projection());
      const result = await readExecutorCapabilityProjection({ path, maxAgeSeconds: 60 }, fixedClock);
      expect(result.kind).toBe("ok");
      if (result.kind === "ok") {
        expect(result.projection.contract).toBe(PROJECTION_CONTRACT_V1);
        expect(result.projection.capabilities).toHaveLength(1);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("normalizes null-allowlist fields correctly on read", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, projection({
        capabilities: [
          {
            phases: null,
            profile_id: "p",
            projects: null,
            target_agent: "a",
            task_types: null,
          },
        ],
      }));
      const result = await readExecutorCapabilityProjection({ path, maxAgeSeconds: 60 }, fixedClock);
      expect(result.kind).toBe("ok");
      if (result.kind === "ok") {
        const cap = result.projection.capabilities[0];
        expect(cap.projects).toBeNull();
        expect(cap.phases).toBeNull();
        expect(cap.task_types).toBeNull();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// =======================================================================
// evaluatePreflightAgainstProjection
// =======================================================================

describe("evaluatePreflightAgainstProjection", () => {
  test("matches when project is in capability projects allowlist", () => {
    const result = evaluatePreflightAgainstProjection(
      projection({
        capabilities: [{ phases: null, profile_id: "p", projects: ["datacore-platform"], target_agent: "codex", task_types: null }],
      }),
      { project: "datacore-platform" },
    );
    expect(result.matched).toBe(true);
  });

  test("does not match when project is not in projects allowlist", () => {
    const result = evaluatePreflightAgainstProjection(
      projection({
        capabilities: [{ phases: null, profile_id: "p", projects: ["other"], target_agent: "codex", task_types: null }],
      }),
      { project: "datacore-platform" },
    );
    expect(result.matched).toBe(false);
  });

  test("matches when projects allowlist is null (wildcard)", () => {
    const result = evaluatePreflightAgainstProjection(
      projection({
        capabilities: [{ phases: null, profile_id: "p", projects: null, target_agent: "codex", task_types: null }],
      }),
      { project: "anything" },
    );
    expect(result.matched).toBe(true);
  });

  test("respects target_agent when assignedTo is set on the task", () => {
    const proj = projection({
      capabilities: [
        { phases: null, profile_id: "p1", projects: null, target_agent: "codex", task_types: null },
        { phases: null, profile_id: "p2", projects: null, target_agent: "claude", task_types: null },
      ],
    });
    expect(evaluatePreflightAgainstProjection(proj, { assignedTo: "claude", project: "x" }).matched).toBe(true);
    expect(evaluatePreflightAgainstProjection(proj, { assignedTo: "neither", project: "x" }).matched).toBe(false);
  });

  test("ignores target_agent when assignedTo is not set on the task", () => {
    const proj = projection({
      capabilities: [
        { phases: null, profile_id: "p", projects: null, target_agent: "codex", task_types: null },
      ],
    });
    expect(evaluatePreflightAgainstProjection(proj, { project: "x" }).matched).toBe(true);
  });

  test("respects phase allowlist when task has a phase", () => {
    const proj = projection({
      capabilities: [
        { phases: ["impl"], profile_id: "p", projects: null, target_agent: "a", task_types: null },
      ],
    });
    expect(evaluatePreflightAgainstProjection(proj, { phase: "impl", project: "x" }).matched).toBe(true);
    expect(evaluatePreflightAgainstProjection(proj, { phase: "review", project: "x" }).matched).toBe(false);
  });

  test("ignores phase allowlist when task has no phase", () => {
    const proj = projection({
      capabilities: [
        { phases: ["impl"], profile_id: "p", projects: null, target_agent: "a", task_types: null },
      ],
    });
    // Conservative-toward-ok: a task without phase passes phase-restricted profiles too,
    // because the matcher's matchesPhase treats absent task.phase as matches-any.
    expect(evaluatePreflightAgainstProjection(proj, { project: "x" }).matched).toBe(true);
  });

  test("respects task_type allowlist", () => {
    const proj = projection({
      capabilities: [
        {
          phases: null,
          profile_id: "local-auto-workflow-coordinator-proof",
          projects: ["datacore-platform"],
          target_agent: "codex-worker@gpt-6-luna",
          task_types: ["auto-workflow.coordinator-proof"],
        },
      ],
    });

    expect(
      evaluatePreflightAgainstProjection(proj, {
        assignedTo: "codex-worker@gpt-6-luna",
        project: "datacore-platform",
        taskType: "auto-workflow.coordinator-proof",
      }).matched,
    ).toBe(true);
    expect(
      evaluatePreflightAgainstProjection(proj, {
        assignedTo: "codex-worker@gpt-6-luna",
        project: "datacore-platform",
        taskType: "implementation",
      }).matched,
    ).toBe(false);
    expect(
      evaluatePreflightAgainstProjection(proj, {
        assignedTo: "codex-worker@gpt-6-luna",
        project: "datacore-platform",
      }).matched,
    ).toBe(false);
  });

  test("returns false when capabilities list is empty", () => {
    const result = evaluatePreflightAgainstProjection(
      projection({ capabilities: [] }),
      { project: "x" },
    );
    expect(result.matched).toBe(false);
  });
});

// =======================================================================
// preflightWakeWorker
// =======================================================================

describe("preflightWakeWorker", () => {
  test("status is 'ok' on a clean match", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, projection());
      const result = await preflightWakeWorker(
        { project: "datacore-platform" },
        { path, maxAgeSeconds: 60 },
        fixedClock,
      );
      expect(result.status).toBe(PREFLIGHT_STATUS_OK);
      expect(result.reason).toBeUndefined();
      expect(result.remediation).toBeUndefined();
      expect(result.checked_at).toBe("2026-05-05T12:00:00Z");
      expect(result.projection_version).toBeDefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("status is 'blocked' when projection is fresh but no capability matches", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, projection({
        capabilities: [
          { phases: null, profile_id: "p", projects: ["other"], target_agent: "codex", task_types: null },
        ],
      }));
      const result = await preflightWakeWorker(
        { project: "datacore-platform" },
        { path, maxAgeSeconds: 60 },
        fixedClock,
      );
      expect(result.status).toBe(PREFLIGHT_STATUS_BLOCKED);
      expect(result.reason).toBeDefined();
      expect(result.remediation).toBeDefined();
      expect(result.projection_version).toBeDefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("status is 'unknown' when projection file is missing", async () => {
    const dir = tmpDir();
    try {
      const result = await preflightWakeWorker(
        { project: "datacore-platform" },
        { path: join(dir, "absent.json"), maxAgeSeconds: 60 },
        fixedClock,
      );
      expect(result.status).toBe(PREFLIGHT_STATUS_UNKNOWN);
      expect(result.reason).toContain("not found");
      expect(result.remediation_details).toEqual({
        action_required: expect.stringContaining("projection path"),
        allowed_shape: {
          coordinator: {
            action: "publish_executor_capability_projection",
            env: {
              DATACORE_EXECUTOR_CAPABILITY_PROJECTION_PATH: "shared projection file path readable by Runtime",
            },
          },
          retry: {
            condition: "Runtime can read a fresh executor-capability projection",
            tool: "wake_worker",
          },
        },
        example: {
          projection_path: join(dir, "absent.json"),
          verify_with: "wake_worker.dispatch_preflight.status",
        },
        remediation_kind: "executor_capability_projection_unavailable",
      });
      expect(result.projection_version).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("status is 'blocked' with refresh remediation when projection is stale", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(
        dir,
        projection({ generated_at: "2026-05-05T11:00:00Z" }),
      );
      const result = await preflightWakeWorker(
        { project: "operator-selected-project" },
        { path, maxAgeSeconds: 60 },
        fixedClock,
      );
      expect(result.status).toBe(PREFLIGHT_STATUS_BLOCKED);
      expect(result.reason).toContain("stale");
      expect(result.remediation).toBe(PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION);
      expect(result.projection_version).toBe("2026-05-05T11:00:00Z");
      expect(result.remediation_details).toEqual({
        action_required: PREFLIGHT_BLOCKED_REMEDIATION_STALE_PROJECTION,
        allowed_shape: {
          coordinator: {
            action: "restart_or_republish_projection",
            env: {
              DATACORE_EXECUTOR_CAPABILITY_PROJECTION_MAX_AGE_SECONDS: "positive integer seconds",
              DATACORE_EXECUTOR_CAPABILITY_PROJECTION_PATH: "shared projection file path readable by Runtime",
            },
          },
          retry: {
            condition: "projection_version is newer than the stale version",
            tool: "wake_worker",
          },
        },
        example: {
          projection_path: path,
          stale_projection_version: "2026-05-05T11:00:00Z",
          verify_with: "wake_worker.dispatch_preflight.projection_version",
        },
        remediation_kind: "executor_capability_projection_stale",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("status is 'unknown' when contract version mismatches", async () => {
    const dir = tmpDir();
    try {
      const path = writeProjectionFile(dir, {
        ...projection(),
        contract: "executor_capability_projection_v999",
      });
      const result = await preflightWakeWorker(
        { project: "operator-selected-project" },
        { path, maxAgeSeconds: 60 },
        fixedClock,
      );
      expect(result.status).toBe(PREFLIGHT_STATUS_UNKNOWN);
      expect(result.reason).toContain("contract version");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("checked_at is always set, even on unknown", async () => {
    const result = await preflightWakeWorker(
      { project: "x" },
      { path: undefined, maxAgeSeconds: 60 },
      fixedClock,
    );
    expect(result.checked_at).toBe("2026-05-05T12:00:00Z");
  });
});
