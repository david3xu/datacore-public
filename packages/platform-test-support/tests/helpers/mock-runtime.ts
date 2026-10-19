// Shared mock Runtime server lifecycle for platform-test-support tests.
import { afterEach } from "bun:test";

import {
  startMockRuntimeServer,
  type MockRuntimeServer,
} from "../../src/mock-runtime.ts";
import type { StartMockRuntimeServerInput } from "../../src/mock-runtime/types.ts";

type MockRuntimeTestOptions = Pick<
  StartMockRuntimeServerInput,
  "runtimeCurrentSource" | "runtimeCurrentSourceGateProjects"
>;

export function createMockRuntimeTestScope(
  taskEvidenceGateProjects: readonly string[],
  options: MockRuntimeTestOptions = {},
): () => MockRuntimeServer {
  const runtimes: MockRuntimeServer[] = [];

  afterEach(async () => {
    while (runtimes.length > 0) {
      await runtimes.pop()?.shutdown();
    }
  });

  return function startMockRuntimeForTest(): MockRuntimeServer {
    // Port 0 lets the OS choose a free port without a reserve/release race.
    const runtime = startMockRuntimeServer({
      defaultProject: "pkg-test-support",
      httpApiKey: "pkg-test-support-bootstrap",
      httpPort: 0,
      taskEvidenceGateProjects,
      ...options,
    });
    runtimes.push(runtime);
    return runtime;
  };
}
