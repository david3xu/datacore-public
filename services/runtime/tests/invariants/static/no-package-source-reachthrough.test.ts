import { walkFiles } from "@datacore/platform-test-support";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, test } from "bun:test";

const RUNTIME_ROOT = join(import.meta.dir, "..", "..", "..");
const REPO_ROOT = join(RUNTIME_ROOT, "..", "..");
const SCAN_ROOTS = [
  "services/runtime/src",
  "services/runtime/scripts",
  "services/runtime/tests",
  "services/coordinator/src",
  "services/coordinator/tests",
  "services/gateway/src",
  "services/gateway/tests",
  "scripts",
] as const;
const PACKAGE_SOURCE_PATTERN =
  /(?:\.\.\/)+packages\/[^/\n]+\/src\/|(?:^|[/"'`\s])packages\/[^/\n]+\/src\//;


describe("invariant: supported code paths do not reach through package source trees", () => {
  test("src/, scripts/, and tests/ avoid packages/*/src path coupling", () => {
    const violations: string[] = [];

    for (const scanRoot of SCAN_ROOTS) {
      const absRoot = join(REPO_ROOT, scanRoot);
      for (const file of walkFiles(absRoot, { include: (path) => path.endsWith(".ts") })) {
        const repoRel = relative(REPO_ROOT, file);
        const content = readFileSync(file, "utf8");
        if (PACKAGE_SOURCE_PATTERN.test(content)) {
          violations.push(repoRel);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
