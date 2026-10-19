import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  formatWorkspaceInstallUsage,
  parseWorkspaceInstallArgs,
  runWorkspaceInstall,
  workspaceNodeModulesPaths,
} from "../src/install/index.ts";

describe("workspace install", () => {
  test("parses install modes and help", () => {
    expect(parseWorkspaceInstallArgs([])).toEqual({ help: false, mode: "frozen" });
    expect(parseWorkspaceInstallArgs(["--clean-only"])).toEqual({ help: false, mode: "clean-only" });
    expect(parseWorkspaceInstallArgs(["--update-lock"])).toEqual({ help: false, mode: "update-lock" });
    expect(parseWorkspaceInstallArgs(["--help"])).toEqual({ help: true, mode: "frozen" });
  });

  test("renders the stable root wrapper command in usage", () => {
    expect(formatWorkspaceInstallUsage("bash scripts/sync-workspace-install.sh")).toContain(
      "Usage: bash scripts/sync-workspace-install.sh [--clean-only] [--update-lock]",
    );
  });

  test("removes only allowlisted workspace node_modules paths", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "datacore-workspace-install-"));
    const removed: string[] = [];
    const existing = new Set(workspaceNodeModulesPaths(rootDir));
    for (const path of existing) {
      mkdirSync(path, { recursive: true });
    }
    const unrelatedPath = join(rootDir, "packages", "unlisted", "node_modules");
    mkdirSync(unrelatedPath, { recursive: true });

    const exitCode = runWorkspaceInstall(["--clean-only"], {
      rootDir,
      exists: (path) => existsSync(path),
      removePath: (path) => {
        removed.push(path);
      },
      stdout: () => undefined,
    });

    expect(exitCode).toBe(0);
    expect(new Set(removed)).toEqual(existing);
    expect(removed).not.toContain(unrelatedPath);
  });

  test("runs frozen or lockfile-updating Bun install from the workspace root", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "datacore-workspace-install-"));
    const installs: Array<{ args: readonly string[]; cwd: string }> = [];
    const runInstall = (args: readonly string[], cwd: string) => {
      installs.push({ args, cwd });
      return 0;
    };

    expect(runWorkspaceInstall([], { rootDir, runInstall })).toBe(0);
    expect(runWorkspaceInstall(["--update-lock"], { rootDir, runInstall })).toBe(0);

    expect(installs).toEqual([
      { args: ["--frozen-lockfile"], cwd: rootDir },
      { args: [], cwd: rootDir },
    ]);
  });

  test("rejects unknown options with usage", () => {
    const stderr: string[] = [];
    const exitCode = runWorkspaceInstall(["--bad"], {
      stderr: (message) => stderr.push(message),
      stdout: () => undefined,
    });

    expect(exitCode).toBe(1);
    expect(stderr[0]).toBe("Unknown option: --bad");
    expect(stderr.join("\n")).toContain("Usage: bash scripts/sync-workspace-install.sh");
  });
});
