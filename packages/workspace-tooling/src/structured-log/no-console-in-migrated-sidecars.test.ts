import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");

const MIGRATED_FILES = [
  "packages/worker-runtime/src/handoff-orchestrator.ts",
  "deploy/host-worker-bridge/src/bridge.ts",
  "packages/observability/src/litellm-cost-middleware.ts",
];

describe("invariant: migrated sidecars route logs through structured-log", () => {
  test("no console.* in orchestrator, bridge, or cost-middleware src", () => {
    const consoleCall = /\bconsole\.(log|info|warn|error|debug|trace)\s*\(/;
    const offenders: string[] = [];

    for (const rel of MIGRATED_FILES) {
      const abs = join(REPO_ROOT, rel);
      const source = readFileSync(abs, "utf8");
      let lineNum = 0;
      for (const line of source.split("\n")) {
        lineNum += 1;
        const stripped = line.split("//")[0] ?? line;
        if (consoleCall.test(stripped)) {
          offenders.push(`${rel}:${lineNum}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
