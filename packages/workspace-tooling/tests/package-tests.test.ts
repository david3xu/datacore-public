import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  formatWorkspacePackageTestsUsage,
  listWorkspacePackageDirs,
  runWorkspacePackageTests,
} from "../src/package-tests/index.ts";

describe("workspace package tests", () => {
  test("lists package directories in stable order", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "datacore-workspace-package-tests-"));
    mkdirSync(join(rootDir, "packages", "runtime-client"), { recursive: true });
    mkdirSync(join(rootDir, "packages", "lifecycle-vocabulary"), { recursive: true });

    expect(listWorkspacePackageDirs(rootDir)).toEqual([
      join(rootDir, "packages", "lifecycle-vocabulary"),
      join(rootDir, "packages", "runtime-client"),
    ]);
  });

  test("runs package tests until the first failure", () => {
    const rootDir = "/repo";
    const packageDirs = [
      "/repo/packages/a",
      "/repo/packages/b",
      "/repo/packages/c",
    ];
    const tested: string[] = [];
    const output: string[] = [];

    const exitCode = runWorkspacePackageTests({
      rootDir,
      listPackageDirs: () => packageDirs,
      runPackageTest: (packageDir) => {
        tested.push(packageDir);
        return packageDir.endsWith("/b") ? 7 : 0;
      },
      stdout: (message) => output.push(message),
    });

    expect(exitCode).toBe(7);
    expect(tested).toEqual(["/repo/packages/a", "/repo/packages/b"]);
    expect(output).toEqual(["package-test: a", "package-test: b"]);
  });

  test("renders stable root wrapper usage", () => {
    expect(formatWorkspacePackageTestsUsage()).toBe("Usage: bash scripts/test-workspace-packages.sh");
  });
});
