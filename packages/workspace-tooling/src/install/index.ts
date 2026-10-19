import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

export type WorkspaceInstallMode = "frozen" | "clean-only" | "update-lock";

export interface WorkspaceInstallArgs {
  readonly help: boolean;
  readonly mode: WorkspaceInstallMode;
}

export interface WorkspaceInstallOptions {
  readonly displayCommand?: string;
  readonly rootDir?: string;
  readonly stderr?: (message: string) => void;
  readonly stdout?: (message: string) => void;
  readonly exists?: (path: string) => boolean;
  readonly removePath?: (path: string) => void;
  readonly runInstall?: (args: readonly string[], cwd: string) => number;
}

export class WorkspaceInstallUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceInstallUsageError";
  }
}

export const workspaceNodeModulesRelativePaths = [
  "node_modules",
  "packages/lifecycle-vocabulary/node_modules",
  "packages/platform-test-support/node_modules",
  "packages/runtime-client/node_modules",
  "packages/runtime-contracts/node_modules",
  "services/coordinator/node_modules",
  "services/gateway/node_modules",
  "services/runtime/node_modules",
] as const;

export function formatWorkspaceInstallUsage(displayCommand = "bash scripts/sync-workspace-install.sh"): string {
  return `Usage: ${displayCommand} [--clean-only] [--update-lock]

Normal mode:
  - removes workspace node_modules trees that conflict with Bun workspace links
  - runs \`bun install --frozen-lockfile\` from the repo root

Options:
  --clean-only   remove workspace node_modules trees and exit
  --update-lock  run \`bun install\` instead of \`bun install --frozen-lockfile\``;
}

export function parseWorkspaceInstallArgs(argv: readonly string[]): WorkspaceInstallArgs {
  let mode: WorkspaceInstallMode = "frozen";

  for (const arg of argv) {
    if (arg === "--clean-only") {
      mode = "clean-only";
    } else if (arg === "--update-lock") {
      mode = "update-lock";
    } else if (arg === "-h" || arg === "--help") {
      return { help: true, mode };
    } else {
      throw new WorkspaceInstallUsageError(`Unknown option: ${arg}`);
    }
  }

  return { help: false, mode };
}

export function workspaceNodeModulesPaths(rootDir: string): string[] {
  const resolvedRoot = resolve(rootDir);
  return workspaceNodeModulesRelativePaths.map((relativePath) => join(resolvedRoot, relativePath));
}

function runBunInstall(args: readonly string[], cwd: string): number {
  const proc = Bun.spawnSync(["bun", "install", ...args], {
    cwd,
    stdin: "inherit",
    stderr: "inherit",
    stdout: "inherit",
  });
  return proc.exitCode;
}

export function runWorkspaceInstall(argv: readonly string[], options: WorkspaceInstallOptions = {}): number {
  const displayCommand = options.displayCommand ?? "bash scripts/sync-workspace-install.sh";
  const stderr = options.stderr ?? console.error;
  const stdout = options.stdout ?? console.log;
  const exists = options.exists ?? existsSync;
  const removePath = options.removePath ?? ((path: string) => rmSync(path, { force: true, recursive: true }));
  const runInstall = options.runInstall ?? runBunInstall;
  const rootDir = resolve(options.rootDir ?? process.env.DATACORE_PLATFORM_ROOT ?? process.cwd());

  let args: WorkspaceInstallArgs;
  try {
    args = parseWorkspaceInstallArgs(argv);
  } catch (error) {
    if (error instanceof WorkspaceInstallUsageError) {
      stderr(error.message);
      stderr(formatWorkspaceInstallUsage(displayCommand));
      return 1;
    }
    throw error;
  }

  if (args.help) {
    stdout(formatWorkspaceInstallUsage(displayCommand));
    return 0;
  }

  for (const path of workspaceNodeModulesPaths(rootDir)) {
    if (exists(path)) {
      removePath(path);
    }
  }

  if (args.mode === "clean-only") {
    stdout("Workspace node_modules trees removed.");
    return 0;
  }

  return runInstall(args.mode === "update-lock" ? [] : ["--frozen-lockfile"], rootDir);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  return runWorkspaceInstall(argv);
}
