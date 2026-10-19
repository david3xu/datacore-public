import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { findLocalEditionForbiddenSourceArtifacts } from "./artifact-language";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-local-edition-artifact-language-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("local edition artifact language guard", () => {
  test("allows compiled JavaScript and shell artifacts", () => {
    const root = tempDir();
    try {
      mkdirSync(join(root, "bundle", "support"), { recursive: true });
      writeFileSync(join(root, "bundle", "support", "update-worker-presence.js"), "export {};\n");
      writeFileSync(join(root, "bundle", "support", "start.sh"), "#!/bin/sh\n");
      expect(findLocalEditionForbiddenSourceArtifacts(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("reports unpacked source files and bytecode caches", () => {
    const root = tempDir();
    try {
      mkdirSync(join(root, "bundle", "support", "__pycache__"), { recursive: true });
      writeFileSync(join(root, "bundle", "support", "old.ts"), "export {};\n");
      writeFileSync(join(root, "bundle", "support", "old.py"), "print('old')\n");
      writeFileSync(join(root, "bundle", "support", "__pycache__", "old.pyc"), "bytecode");
      expect(findLocalEditionForbiddenSourceArtifacts(root).map((violation) => violation.path)).toEqual([
        "bundle/support/__pycache__/old.pyc",
        "bundle/support/old.py",
        "bundle/support/old.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
