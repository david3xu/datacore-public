import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFirstManifestField, updateEnvContent } from "./env";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-compatibility-proof-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("compatibility proof env helpers", () => {
  test("reads fields from the first manifest row", () => {
    const root = tempDir();
    try {
      const manifest = join(root, "full-platform.json");
      writeFileSync(manifest, `${JSON.stringify({ rows: [{ runtime_image: "runtime:test" }] })}\n`, "utf8");
      expect(readFirstManifestField(manifest, "runtime_image")).toBe("runtime:test");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("updates existing env keys and appends missing non-empty keys", () => {
    expect(
      updateEnvContent("A=1\nDATACORE_RUNTIME_IMAGE=old\n", {
        DATACORE_RUNTIME_IMAGE: "new",
        DATACORE_COORDINATOR_BUILD_CONTEXT: "/tmp/coordinator",
        DATACORE_GATEWAY_BUILD_CONTEXT: "",
      }),
    ).toBe("A=1\nDATACORE_RUNTIME_IMAGE=new\nDATACORE_COORDINATOR_BUILD_CONTEXT=/tmp/coordinator\n");
  });
});
