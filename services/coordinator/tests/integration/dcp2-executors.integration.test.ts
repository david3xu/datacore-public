import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { loadExecutorProfiles } from "../../src/executor/config.ts";
import type { CoordinatorTask } from "../../src/executor/contract.ts";
import { TaskRouter, RouteNotFoundError } from "../../src/router/service.ts";

// The dcp2 deployment's generated executor catalog is derived from this worker
// fleet manifest. It must route only to the selected Codex and AgY CLI profiles.
const DCP2_PROFILE_PATH = resolve(
  import.meta.dir,
  "../../../../infra/hosted/coordinator-executors.dcp2.json",
);
const DCP2_MANIFEST_PATH = resolve(import.meta.dir, "../../../../infra/hosted/dcp2-worker-fleet.json");
const DEPLOYED_WORKERS = (JSON.parse(readFileSync(DCP2_MANIFEST_PATH, "utf8")) as {
  readonly workers: readonly { readonly agent_id: string }[];
}).workers.map((worker) => worker.agent_id);

function makeTask(overrides: Partial<CoordinatorTask> = {}): CoordinatorTask {
  return {
    project: "azure-smoke",
    summary: "fixture summary",
    taskId: `task-${randomUUID().slice(0, 8)}`,
    ...overrides,
  };
}

describe("dcp2 executor catalog", () => {
  test("loads through the Coordinator's own loader, reviewer isolation included", () => {
    const profiles = loadExecutorProfiles(DCP2_PROFILE_PATH);
    expect(profiles.length).toBe(22);
    // Constructing the router enforces at most one default per routing scope.
    expect(() => new TaskRouter(profiles)).not.toThrow();
  });

  test("names only the workers dcp2 actually runs", () => {
    const profiles = loadExecutorProfiles(DCP2_PROFILE_PATH);
    expect(profiles.map((profile) => profile.targetAgent).sort()).toEqual([...DEPLOYED_WORKERS].sort());
  });

  test("every profile is pull-dispatched through the host worker bridge", () => {
    const profiles = loadExecutorProfiles(DCP2_PROFILE_PATH);
    for (const profile of profiles) {
      expect(profile.dispatchMode).toBe("pull");
      expect(profile.command.some((part) => part.endsWith("dispatch-via-host-bridge.sh"))).toBe(true);
    }
  });

  test("an unassigned review routes to the selected Luna reviewer default", () => {
    const router = new TaskRouter(loadExecutorProfiles(DCP2_PROFILE_PATH));
    expect(router.routeTask(makeTask({ phase: "review" })).targetAgent).toBe(
      "codex-review@gpt-6-luna",
    );
  });

  test("unassigned implementation and rework route to the selected Luna worker default", () => {
    const router = new TaskRouter(loadExecutorProfiles(DCP2_PROFILE_PATH));
    expect(router.routeTask(makeTask({ phase: "implementation" })).targetAgent).toBe(
      "codex-worker@gpt-6-luna",
    );
    expect(router.routeTask(makeTask({ phase: "rework" })).targetAgent).toBe(
      "codex-worker@gpt-6-luna",
    );
  });

  test("Astra reviews when explicitly assigned", () => {
    const router = new TaskRouter(loadExecutorProfiles(DCP2_PROFILE_PATH));
    expect(
      router.routeTask(makeTask({ assignedTo: "codex-review@gpt-6-astra", phase: "review" })).targetAgent,
    ).toBe("codex-review@gpt-6-astra");
  });

  test("an undeployed worker is refused rather than silently routed", () => {
    const router = new TaskRouter(loadExecutorProfiles(DCP2_PROFILE_PATH));
    for (const agent of ["claude-review@opus", "codex-review@gpt-5.6-sol"]) {
      expect(() => router.routeTask(makeTask({ assignedTo: agent, phase: "review" })))
        .toThrow(RouteNotFoundError);
    }
  });
});
