import { describe, expect, test } from "bun:test";

import {
  buildExecutorCapabilityProjection,
  publishExecutorCapabilityProjectionToRuntime,
  type ExecutorCapabilityProjectionPublisher,
} from "../../src/executor/projection.ts";
import type { ExecutorProfile } from "../../src/executor/contract.ts";

// Oracles anchored here rather than inlined.
const COORDINATOR_AGENT_ID = "coordinator-operator-test";
const EXECUTOR_CONFIG_PATH = "/tmp/executor-config.json";
const PROFILE_ID = "profile-a";
const TARGET_AGENT = "worker@impl";
const STORED_AT = "2026-08-08T00:00:00.000Z";
const PROJECTION_VERSION = 3;
const CAPABILITY_COUNT = 1;
const NETWORK_FAILURE = "connect ECONNREFUSED";
const NON_ERROR_REJECTION = "not an Error instance";
const FIXED_NOW = new Date("2026-08-08T00:00:00.000Z");

function profiles(): readonly ExecutorProfile[] {
  return [
    {
      command: "echo",
      executorId: PROFILE_ID,
      profileId: PROFILE_ID,
      targetAgent: TARGET_AGENT,
    } as unknown as ExecutorProfile,
  ];
}

function projection() {
  return buildExecutorCapabilityProjection(
    profiles(),
    {
      coordinator_agent_id: COORDINATOR_AGENT_ID,
      executor_config_path: EXECUTOR_CONFIG_PATH,
    },
    () => FIXED_NOW,
  );
}

function succeedingPublisher(
  captured: { projection?: unknown },
): ExecutorCapabilityProjectionPublisher {
  return {
    publishExecutorCapabilityProjection: async (input) => {
      captured.projection = input.projection;
      return {
        capabilityCount: CAPABILITY_COUNT,
        coordinatorAgentId: COORDINATOR_AGENT_ID,
        projectionVersion: PROJECTION_VERSION,
        storedAt: STORED_AT,
      };
    },
  };
}

describe("publishExecutorCapabilityProjectionToRuntime", () => {
  test("sends the built projection to Runtime unchanged", async () => {
    const captured: { projection?: unknown } = {};
    const built = projection();

    await publishExecutorCapabilityProjectionToRuntime(
      succeedingPublisher(captured),
      built,
    );

    expect(captured.projection).toEqual(built);
  });

  test("swallows a transport failure rather than throwing, matching the file-write tolerance", async () => {
    const publisher: ExecutorCapabilityProjectionPublisher = {
      publishExecutorCapabilityProjection: async () => {
        throw new Error(NETWORK_FAILURE);
      },
    };

    // The assertion is that this resolves. A throw here would prevent Coordinator
    // bootstrap from completing when Runtime is briefly unreachable.
    await expect(
      publishExecutorCapabilityProjectionToRuntime(publisher, projection()),
    ).resolves.toBeUndefined();
  });

  test("swallows a non-Error rejection without throwing", async () => {
    const publisher: ExecutorCapabilityProjectionPublisher = {
      publishExecutorCapabilityProjection: async () => {
        throw NON_ERROR_REJECTION;
      },
    };

    await expect(
      publishExecutorCapabilityProjectionToRuntime(publisher, projection()),
    ).resolves.toBeUndefined();
  });

  test("a publish failure does not prevent a later publish from succeeding", async () => {
    const captured: { projection?: unknown } = {};
    const failing: ExecutorCapabilityProjectionPublisher = {
      publishExecutorCapabilityProjection: async () => {
        throw new Error(NETWORK_FAILURE);
      },
    };

    await publishExecutorCapabilityProjectionToRuntime(failing, projection());
    await publishExecutorCapabilityProjectionToRuntime(
      succeedingPublisher(captured),
      projection(),
    );

    expect(captured.projection).toBeDefined();
  });
});
