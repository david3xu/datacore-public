import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { booleanArg, integerArg, parseCliOptions } from "./arguments";
import { parseKeyValueArgs as parseArgs } from "../cli-args.ts";
import {
  defaultBasicLocalEntryArtifactDir,
  defaultGeneratedClaudeDesktopConfigPath,
  defaultProofSummaryPath,
  defaultStatusSummaryPath,
} from "./constants";
import { writeProofSummary } from "./proof-summary";
import { loadRootEnvValues, resolveRootEnvPath } from "./root-env";
import { resolveBasicLocalEntryEndpoints } from "./runtime-endpoints";
import { probeBasicLocalEntryStatus, probeOptionsFromValues } from "./status-probe";
import { writeStatusSummary } from "./status-summary";
import type { StatusProbeOptions } from "./status-types";

function usage(): string {
  return [
    "Usage:",
    "  status.ts run [--output-dir <path>] [--output <path>] [--check-live-config]",
    "  status.ts probe --root-dir <path> --output-dir <path> --output <path> --check-live-config <0|1>",
    "  status.ts status --output <path> --runtime-mcp-url <url> --runtime-ready-url <url> --runtime-ready <0|1> --coordinator-ready-url <url> --coordinator-ready <0|1> --gateway-ready-url <url> --gateway-ready <0|1> --token-env <path> --generated-config <path> --generated-verify-exit <code> --generated-verify-log <path> --live-config <path> --live-config-exists <0|1> --check-live-config <0|1> --live-verify-exit <code> --live-verify-log <path>",
    "  status.ts proof-summary --output <path> --runtime-url <url> --claude-desktop-config <path>",
    "  status.ts proof-summary-run [--root-dir <path>] [--output-dir <path>] [--output <path>]",
  ].join("\n");
}

interface RunPathArgs {
  readonly rootDir: string;
  readonly artifactDir?: string;
  readonly outputPath?: string;
  readonly checkLiveConfig: boolean;
}

function parseRunPathArgs(argv: readonly string[], defaultRootDir: string, allowLiveConfig: boolean): RunPathArgs {
  const { values, flags } = parseCliOptions(
    argv,
    ["--root-dir", "--output-dir", "--output"],
    allowLiveConfig ? ["--check-live-config"] : [],
  );
  return {
    rootDir: values["--root-dir"] ?? defaultRootDir,
    artifactDir: values["--output-dir"],
    outputPath: values["--output"],
    checkLiveConfig: flags.has("--check-live-config"),
  };
}

export function statusRunUsage(): string {
  return [
    "Usage: bash scripts/basic-local-entry/status.sh [options]",
    "",
    "Options:",
    "  --output-dir <path>      Override the basic local-entry artifact directory.",
    "  --output <path>          Write an explicit summary JSON path.",
    "  --check-live-config      Validate the live Claude Desktop config if it exists.",
    "  --help                   Show this help text.",
    "",
    "This is the supported LE0 status/readiness surface for the repo-backed",
    "basic local-entry path.",
  ].join("\n");
}

export function statusRunProbeOptionsFromArgs(
  argv: readonly string[],
  baseEnv: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): StatusProbeOptions {
  const args = parseRunPathArgs(argv, baseEnv.DATACORE_PLATFORM_ROOT || cwd, true);
  const resolvedRootDir = resolve(args.rootDir);
  const envPath = resolveRootEnvPath(resolvedRootDir);
  if (!existsSync(envPath)) throw new Error(`Missing ${envPath}. Run bash scripts/bootstrap-platform.sh first.`);

  const resolvedArtifactDir = resolve(resolvedRootDir, args.artifactDir ?? defaultBasicLocalEntryArtifactDir(resolvedRootDir));
  return {
    rootDir: resolvedRootDir,
    artifactDir: resolvedArtifactDir,
    outputPath: resolve(resolvedRootDir, args.outputPath ?? defaultStatusSummaryPath(resolvedArtifactDir)),
    checkLiveConfig: args.checkLiveConfig,
    env: loadRootEnvValues(resolvedRootDir, baseEnv),
  };
}

interface ProofSummaryRunOptions {
  readonly outputPath: string;
  readonly runtimeUrl: string;
  readonly claudeDesktopConfigPath: string;
}

export function proofSummaryRunOptionsFromArgs(
  argv: readonly string[],
  baseEnv: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): ProofSummaryRunOptions {
  const args = parseRunPathArgs(argv, baseEnv.DATACORE_PLATFORM_ROOT || cwd, false);
  const resolvedRootDir = resolve(args.rootDir);
  const env = loadRootEnvValues(resolvedRootDir, baseEnv);
  const resolvedArtifactDir = resolve(resolvedRootDir, args.artifactDir ?? defaultBasicLocalEntryArtifactDir(resolvedRootDir));
  return {
    outputPath: resolve(resolvedRootDir, args.outputPath ?? defaultProofSummaryPath(resolvedArtifactDir)),
    runtimeUrl: resolveBasicLocalEntryEndpoints(env).runtimeMcpUrl,
    claudeDesktopConfigPath: defaultGeneratedClaudeDesktopConfigPath(resolvedArtifactDir),
  };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "run") {
      if (rest.includes("--help")) {
        console.log(statusRunUsage());
        return 0;
      }
      return await probeBasicLocalEntryStatus(statusRunProbeOptionsFromArgs(rest));
    }
    if (command === "proof-summary-run") {
      if (rest.includes("--help")) {
        console.log(usage());
        return 0;
      }
      return writeProofSummary(proofSummaryRunOptionsFromArgs(rest));
    }
    const values = parseArgs(rest);
    if (command === "probe") {
      return await probeBasicLocalEntryStatus(probeOptionsFromValues(values));
    }
    if (command === "status") {
      return writeStatusSummary({
        outputPath: values["--output"],
        runtimeMcpUrl: values["--runtime-mcp-url"],
        runtimeReadyUrl: values["--runtime-ready-url"],
        runtimeReady: booleanArg(values["--runtime-ready"]),
        coordinatorReadyUrl: values["--coordinator-ready-url"],
        coordinatorReady: booleanArg(values["--coordinator-ready"]),
        gatewayReadyUrl: values["--gateway-ready-url"],
        gatewayReady: booleanArg(values["--gateway-ready"]),
        tokenEnv: values["--token-env"],
        generatedConfig: values["--generated-config"],
        generatedVerifyExit: integerArg(values["--generated-verify-exit"]),
        generatedVerifyLog: values["--generated-verify-log"],
        liveConfig: values["--live-config"],
        liveConfigExists: booleanArg(values["--live-config-exists"]),
        checkLiveConfig: booleanArg(values["--check-live-config"]),
        liveVerifyExit: integerArg(values["--live-verify-exit"]),
        liveVerifyLog: values["--live-verify-log"],
      });
    }
    if (command === "proof-summary") {
      return writeProofSummary({
        outputPath: values["--output"],
        runtimeUrl: values["--runtime-url"],
        claudeDesktopConfigPath: values["--claude-desktop-config"],
      });
    }
    console.error(usage());
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}
