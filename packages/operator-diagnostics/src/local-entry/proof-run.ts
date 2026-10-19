import { join, resolve } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { main as claudeDesktopConfigMain } from "../client-config/claude-desktop/run";
import { defaultBasicLocalEntryArtifactDir } from "./constants";
import { parseCliOptions } from "./arguments";
import { runInheritedCommand } from "../process.ts";
import { main as setupMain } from "./setup";
import { main as statusMain } from "./status-main";

interface BasicLocalEntryProofOptions {
  readonly rootDir: string;
  readonly artifactDir: string;
  readonly skipBootstrap: boolean;
}

interface BasicLocalEntryProofDependencies {
  readonly setup?: (argv: readonly string[], env: NodeJS.ProcessEnv) => Promise<number> | number;
  readonly verifyClaudeDesktopConfig?: (argv: readonly string[], env: NodeJS.ProcessEnv) => Promise<number> | number;
  readonly runFrontDoorProof?: (rootDir: string, env: NodeJS.ProcessEnv) => Promise<number> | number;
  readonly writeProofSummary?: (argv: readonly string[], env: NodeJS.ProcessEnv) => Promise<number> | number;
}

export function basicLocalEntryProofUsage(): string {
  return [
    "Usage: bash scripts/prove-basic-local-entry.sh [options]",
    "",
    "Options:",
    "  --output-dir <path>   Override the basic local-entry artifact directory.",
    "  --skip-bootstrap      Assume the root stack is already bootstrapped.",
    "  --help                Show this help text.",
    "",
    "Proof shape:",
    "  bootstrap/setup -> generate Desktop config -> validate Desktop config -> front-door proof",
  ].join("\n");
}

export function parseBasicLocalEntryProofArgs(
  argv: readonly string[],
  baseEnv: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): BasicLocalEntryProofOptions | null {
  const { values, flags } = parseCliOptions(argv, ["--output-dir"], ["--skip-bootstrap", "--help"], "--help");
  if (flags.has("--help")) return null;

  const rootDir = baseEnv.DATACORE_PLATFORM_ROOT || cwd;
  const resolvedRootDir = resolve(rootDir);
  return {
    rootDir: resolvedRootDir,
    artifactDir: resolve(values["--output-dir"] || defaultBasicLocalEntryArtifactDir(resolvedRootDir)),
    skipBootstrap: flags.has("--skip-bootstrap"),
  };
}

async function withProcessEnv<T>(env: NodeJS.ProcessEnv, run: () => Promise<T> | T): Promise<T> {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  try {
    return await run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function defaultSetup(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  return await withProcessEnv(env, () => setupMain(argv));
}

async function defaultVerify(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  return await withProcessEnv(env, () => claudeDesktopConfigMain(argv));
}

async function defaultFrontDoor(rootDir: string, env: NodeJS.ProcessEnv): Promise<number> {
  return await runInheritedCommand(["bash", join(rootDir, "tests", "proofs", "front-door", "run.sh")], { cwd: rootDir, env });
}

async function defaultProofSummary(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  return await withProcessEnv(env, () => statusMain(argv));
}

export async function runBasicLocalEntryProof(
  options: BasicLocalEntryProofOptions,
  dependencies: BasicLocalEntryProofDependencies = {},
): Promise<number> {
  const env = {
    ...process.env,
    DATACORE_PLATFORM_ROOT: options.rootDir,
    BASIC_LOCAL_ENTRY_PACKAGE: "@datacore/operator-diagnostics/basic-local-entry",
    CLAUDE_DESKTOP_CONFIG_PACKAGE: "@datacore/operator-diagnostics/claude-desktop-config",
  };
  const setup = dependencies.setup ?? defaultSetup;
  const verify = dependencies.verifyClaudeDesktopConfig ?? defaultVerify;
  const frontDoor = dependencies.runFrontDoorProof ?? defaultFrontDoor;
  const proofSummary = dependencies.writeProofSummary ?? defaultProofSummary;

  const setupArgs = ["run", "--output-dir", options.artifactDir];
  if (options.skipBootstrap) setupArgs.push("--skip-bootstrap");

  const setupExit = await setup(setupArgs, env);
  if (setupExit !== 0) return setupExit;

  const verifyExit = await verify(["verify", "--output-dir", options.artifactDir], env);
  if (verifyExit !== 0) return verifyExit;

  const frontDoorExit = await frontDoor(options.rootDir, env);
  if (frontDoorExit !== 0) return frontDoorExit;

  return await proofSummary(["proof-summary-run", "--root-dir", options.rootDir, "--output-dir", options.artifactDir], env);
}

export async function proofRunMain(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  try {
    const options = parseBasicLocalEntryProofArgs(argv);
    if (!options) {
      console.log(basicLocalEntryProofUsage());
      return 0;
    }
    return await runBasicLocalEntryProof(options);
  } catch (error) {
    console.error(errorMessage(error));
    console.error(basicLocalEntryProofUsage());
    return 1;
  }
}
