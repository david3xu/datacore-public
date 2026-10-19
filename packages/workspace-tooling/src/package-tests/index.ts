import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export interface WorkspacePackageTestRunnerOptions {
  readonly rootDir?: string;
  readonly stdout?: (message: string) => void;
  readonly listPackageDirs?: (rootDir: string) => readonly string[];
  readonly runPackageTest?: (packageDir: string) => number;
}

export function listWorkspacePackageDirs(rootDir: string): string[] {
  const packagesDir = join(rootDir, "packages");
  return readdirSync(packagesDir)
    .map((name) => join(packagesDir, name))
    .filter((path) => statSync(path).isDirectory())
    .sort();
}

function runBunPackageTest(packageDir: string): number {
  const proc = Bun.spawnSync(["bun", "run", "test"], {
    cwd: packageDir,
    stdin: "inherit",
    stderr: "inherit",
    stdout: "inherit",
  });
  return proc.exitCode;
}

export function runWorkspacePackageTests(options: WorkspacePackageTestRunnerOptions = {}): number {
  const rootDir = resolve(options.rootDir ?? process.env.DATACORE_PLATFORM_ROOT ?? process.cwd());
  const stdout = options.stdout ?? console.log;
  const listPackageDirs = options.listPackageDirs ?? listWorkspacePackageDirs;
  const runPackageTest = options.runPackageTest ?? runBunPackageTest;

  for (const packageDir of listPackageDirs(rootDir)) {
    stdout(`package-test: ${packageDir.slice(join(rootDir, "packages").length + 1)}`);
    const exitCode = runPackageTest(packageDir);
    if (exitCode !== 0) {
      return exitCode;
    }
  }

  return 0;
}

export function formatWorkspacePackageTestsUsage(): string {
  return "Usage: bash scripts/test-workspace-packages.sh";
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(formatWorkspacePackageTestsUsage());
    return 0;
  }

  return runWorkspacePackageTests();
}
