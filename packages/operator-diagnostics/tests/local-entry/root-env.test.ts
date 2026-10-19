import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadEnvFileValues, loadRootEnvValues, resolveRootEnvPath } from "../../src/local-entry/root-env.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "operator-diagnostics-root-env-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("local-entry environment loading", () => {
  test("uses the shared shell-env reader and overlays logical file values", () => {
    const root = tempDir();
    const path = resolveRootEnvPath(root);
    writeFileSync(path, "export FILE_VALUE='quoted value'\nOVERRIDE=from-file\nBLANK=\n", "utf8");

    expect(loadRootEnvValues(root, { OVERRIDE: "from-operator", BLANK: "operator-value" })).toEqual({
      FILE_VALUE: "quoted value",
      OVERRIDE: "from-file",
      BLANK: "",
    });
  });

  test("keeps a missing root file optional and a missing explicit env file as an error", () => {
    const root = tempDir();
    const baseEnv = { KEEP: "value" };

    expect(loadRootEnvValues(root, baseEnv)).toEqual(baseEnv);
    expect(loadRootEnvValues(root, baseEnv)).not.toBe(baseEnv);
    expect(() => loadEnvFileValues(join(root, "missing.env"), baseEnv)).toThrow(`Missing ${join(root, "missing.env")}`);
  });
});
