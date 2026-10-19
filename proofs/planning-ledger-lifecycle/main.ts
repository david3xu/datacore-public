import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { parseSummaryArgs } from "./args";
import { createPlanningLedgerLifecycleProofSummary } from "./summary";

export interface CommandResult {
  readonly exitCode: number;
}

export interface PlanningLedgerLifecycleRunOptions {
  readonly rootDir: string;
  readonly artifactDir: string;
}

export interface PlanningLedgerLifecycleRunDependencies {
  readonly runCommand?: (cmd: readonly string[], options?: { cwd?: string }) => CommandResult;
  readonly stdout?: (message: string) => void;
  readonly stderr?: (message: string) => void;
}

function defaultRootDir(): string {
  return resolve(import.meta.dir, "../../..");
}

function defaultArtifactDir(rootDir: string, env: NodeJS.ProcessEnv): string {
  return env.DATACORE_PLANNING_LEDGER_PROOF_ARTIFACT_DIR || join(rootDir, ".tmp", "planning-ledger-lifecycle-proof");
}

function defaultRunCommand(cmd: readonly string[], options: { cwd?: string } = {}): CommandResult {
  const proc = Bun.spawnSync([...cmd], {
    cwd: options.cwd,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  return { exitCode: proc.exitCode };
}

function usage(): string {
  return [
    "Usage:",
    "  proof.ts run",
    "  proof.ts summarize --summary <path>",
  ].join("\n");
}

export function createPlanningLedgerLifecycleRunOptions(env: NodeJS.ProcessEnv = process.env): PlanningLedgerLifecycleRunOptions {
  const rootDir = resolve(env.DATACORE_PLATFORM_ROOT || defaultRootDir());
  return {
    rootDir,
    artifactDir: resolve(defaultArtifactDir(rootDir, env)),
  };
}

export function writePlanningLedgerLifecycleSummary(summaryPath: string): number {
  const summary = createPlanningLedgerLifecycleProofSummary();
  mkdirSync(dirname(summaryPath), { recursive: true });
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(summary, null, 2));
  return 0;
}

export function runPlanningLedgerLifecycleProof(
  options: PlanningLedgerLifecycleRunOptions = createPlanningLedgerLifecycleRunOptions(),
  dependencies: PlanningLedgerLifecycleRunDependencies = {},
): number {
  const runCommand = dependencies.runCommand ?? defaultRunCommand;
  const stdout = dependencies.stdout ?? console.log;
  const stderr = dependencies.stderr ?? console.error;
  const runtimeDir = join(options.rootDir, "services", "runtime");

  stdout("proof: Runtime planning-ledger lifecycle projection tests");
  const testsExit = runCommand([
    "bun",
    "test",
    "tests/platform/planning-ledger-projection.test.ts",
    "tests/platform/tasks-lifecycle.test.ts",
  ], { cwd: runtimeDir }).exitCode;
  if (testsExit !== 0) return testsExit;

  try {
    return writePlanningLedgerLifecycleSummary(join(options.artifactDir, "summary.json"));
  } catch (error) {
    stderr(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const [command, ...rest] = argv;
  try {
    if (command === "run") {
      if (rest[0] === "--help" || rest[0] === "-h") {
        console.log(usage());
        return 0;
      }
      if (rest.length > 0) throw new Error(`Unexpected argument: ${rest[0]}`);
      return runPlanningLedgerLifecycleProof();
    }
    if (command === "summarize") {
      const options = parseSummaryArgs(rest);
      return writePlanningLedgerLifecycleSummary(options.summaryPath);
    }
    if (command === "--help" || command === "-h") {
      console.log(usage());
      return 0;
    }
    console.error(usage());
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
