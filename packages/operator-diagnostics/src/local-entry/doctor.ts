#!/usr/bin/env bun
// Parse the Local Entry doctor CLI and compose its command and summary modules.
import { resolve } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { parseKeyValueArgs as parseArgs } from "../cli-args.ts";
import {
  defaultBasicLocalEntryArtifactDir,
  defaultProductDoctorDir,
} from "./constants";
import { parseCliOptions } from "./arguments";
import { resolvePlatformRoot } from "../paths.ts";
import {
  runBasicLocalEntryDoctor,
} from "./doctor-run";
import { writeDoctorSummary } from "./doctor-summary";

interface DoctorRunArguments {
  readonly outputDir?: string;
  readonly doctorDir?: string;
  readonly checkLiveConfig: boolean;
  readonly checkClaudeCode: boolean;
  readonly ci: boolean;
  readonly skipProductHealth: boolean;
  readonly help: boolean;
}

function parseDoctorRunArgs(argv: readonly string[]): DoctorRunArguments {
  const { values, flags } = parseCliOptions(
    argv,
    ["--output-dir", "--doctor-dir"],
    ["--check-live-config", "--check-claude-code", "--skip-product-health", "--ci", "--help"],
  );
  return {
    outputDir: values["--output-dir"],
    doctorDir: values["--doctor-dir"],
    checkLiveConfig: flags.has("--check-live-config"),
    checkClaudeCode: flags.has("--check-claude-code"),
    ci: flags.has("--ci"),
    skipProductHealth: flags.has("--skip-product-health"),
    help: flags.has("--help"),
  };
}

function usage(): string {
  return [
    "Usage:",
    "  doctor.ts summary --output <path> --status <path> --doctor-summary <path> --bundle-scan <path> --claude-code-audit-status <status> --claude-code-audit <path>",
    "  doctor.ts run [--output-dir <path>] [--doctor-dir <path>] [--check-live-config] [--check-claude-code] [--skip-product-health] [--ci]",
  ].join("\n");
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "run") {
      const values = parseDoctorRunArgs(rest);
      if (values.help) {
        console.log(usage());
        return 0;
      }
      const rootDir = resolvePlatformRoot(import.meta.dir);
      const artifactDir = resolve(values.outputDir || defaultBasicLocalEntryArtifactDir(rootDir));
      const doctorDir = resolve(values.doctorDir || defaultProductDoctorDir(artifactDir));
      return await runBasicLocalEntryDoctor({
        rootDir,
        artifactDir,
        doctorDir,
        checkLiveConfig: values.checkLiveConfig,
        checkClaudeCode: values.checkClaudeCode,
        ci: values.ci,
        skipProductHealth: values.skipProductHealth,
      });
    }
    if (command === "summary") {
      const values = parseArgs(rest);
      return writeDoctorSummary({
        outputPath: values["--output"],
        statusPath: values["--status"],
        doctorSummaryPath: values["--doctor-summary"],
        bundleScanPath: values["--bundle-scan"],
        claudeCodeAuditStatus: values["--claude-code-audit-status"],
        claudeCodeAuditPath: values["--claude-code-audit"],
      });
    }
    console.error(usage());
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
