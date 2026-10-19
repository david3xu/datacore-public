import { describe, expect, test } from "bun:test";
import { walkFiles } from "@datacore/platform-test-support";
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..", "..");
const SCAN_ROOTS = [
  join(REPO_ROOT, "src"),
  join(REPO_ROOT, "tests"),
] as const;

const FORBIDDEN_PATTERNS = [
  "datacore-runtime/src/",
  "../datacore-runtime/src/",
  "../../datacore-runtime/src/",
  "../../../datacore-runtime/src/",
  "services/shared/src/",
  "../shared/src/",
  "../../shared/src/",
  "../../../shared/src/",
  "../../../../shared/src/",
] as const;
const SELF_PATH = join(
  REPO_ROOT,
  "tests/static/no-runtime-source-imports.test.ts",
);


describe("Coordinator import boundaries", () => {
  test("src/ and tests/ stay on published Runtime contracts and package surfaces", () => {
    const violations: string[] = [];

    for (const root of SCAN_ROOTS) {
      for (const file of walkFiles(root, { include: (path) => path.endsWith(".ts") })) {
        if (file === SELF_PATH) {
          continue;
        }
        const content = readFileSync(file, "utf8");
        for (const pattern of FORBIDDEN_PATTERNS) {
          if (content.includes(pattern)) {
            violations.push(`${relative(REPO_ROOT, file)} -> ${pattern}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
