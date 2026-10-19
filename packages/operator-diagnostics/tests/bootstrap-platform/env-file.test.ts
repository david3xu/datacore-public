import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadBootstrapEnvFile } from "../../src/local-environment/bootstrap-config.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "operator-diagnostics-bootstrap-env-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("bootstrap environment consumption", () => {
  test("strips shell quotes and preserves non-empty operator values under blank placeholders", () => {
    const envPath = join(tempDir(), ".env");
    writeFileSync(
      envPath,
      "export DATACORE_WORKER_PROJECT_WORKSPACES='{\"azure-smoke\":\"/tmp/workspace\"}'\nDATACORE_COORDINATOR_AGENT_ID=\nDATACORE_HTTP_PORT=43123\n",
      "utf8",
    );

    expect(loadBootstrapEnvFile(envPath, {
      DATACORE_COORDINATOR_AGENT_ID: "operator-coordinator",
      DATACORE_HTTP_PORT: "44123",
    })).toEqual({
      DATACORE_WORKER_PROJECT_WORKSPACES: "{\"azure-smoke\":\"/tmp/workspace\"}",
      DATACORE_COORDINATOR_AGENT_ID: "operator-coordinator",
      DATACORE_HTTP_PORT: "43123",
    });
  });
});
