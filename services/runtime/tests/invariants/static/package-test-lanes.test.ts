import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import { REPO_ROOT, readInternalPackageNames } from "./package-inventory.ts";

const PACKAGES = readInternalPackageNames();

function hasPackageTests(root: string): boolean {
  if (!existsSync(root)) {
    return false;
  }

  const entries = readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    const abs = join(root, entry.name);
    if (entry.isDirectory() && hasPackageTests(abs)) {
      return true;
    }
    if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      return true;
    }
  }

  return false;
}

describe("invariant: package-local test lanes stay declared and wired", () => {
  test("each internal package declares a local test script and owns at least one package test", () => {
    const violations: string[] = [];

    for (const name of PACKAGES) {
      const packageRoot = join(REPO_ROOT, "packages", name);
      const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
        readonly scripts?: Record<string, unknown>;
      };
      if (manifest.scripts?.test !== "bun test") {
        violations.push(`packages/${name}/package.json:test_script`);
      }
      if (!hasPackageTests(join(packageRoot, "tests"))) {
        violations.push(`packages/${name}/tests:no_test_files`);
      }
    }

    expect(violations).toEqual([]);
  });

  test("the root workspace exposes a package-test entrypoint", () => {
    const rootManifest = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      readonly scripts?: Record<string, unknown>;
    };

    expect(rootManifest.scripts?.["test:packages"]).toBe(
      "bash scripts/test-workspace-packages.sh",
    );
  });

  test("runtime CI runs the workspace package-test entrypoint", () => {
    const workflow = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "runtime-check.yml"),
      "utf8",
    );

    expect(workflow).toContain('- "packages/**"');
    expect(workflow).toContain("run: bun run test:packages");
  });
});
