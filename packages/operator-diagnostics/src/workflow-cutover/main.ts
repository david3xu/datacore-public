import {
  parseIntegerValue,
  parseKeyValueArgsWithRest,
  parsePositiveIntegerValue,
} from "../cli-args";
import { createCutoverSummary } from "./builders";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { writeJsonAndLog } from "../json.ts";
import type { CutoverSummaryOptions } from "./types";

function optionsFromValues(values: Record<string, string>, commandArgs: readonly string[]): CutoverSummaryOptions {
  const reportExitCode = parseIntegerValue(values["--report-exit"]);
  if (reportExitCode === undefined) throw new Error("--report-exit must be an integer.");
  const minDays = parsePositiveIntegerValue(values["--min-days"], "--min-days");

  return {
    reportPath: values["--report"],
    summaryPath: values["--summary"],
    latestReportPath: values["--latest"],
    stderrPath: values["--stderr"],
    reportExitCode,
    project: values["--project"],
    minDays,
    fallbackLogPath: values["--fallback-log"],
    runtimeUrl: values["--runtime-url"],
    command: commandArgs,
  };
}

export function writeCutoverSummary(options: CutoverSummaryOptions): number {
  const result = createCutoverSummary(options);
  writeJsonAndLog(options.summaryPath, result.payload);
  return result.exitCode;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const [command, ...rest] = argv;
  try {
    if (command === "summary") {
      const { values, rest: commandArgs } = parseKeyValueArgsWithRest(rest);
      return writeCutoverSummary(optionsFromValues(values, commandArgs));
    }
    console.error("Usage: summary.ts summary --report <path> --summary <path> --latest <path> --stderr <path> --report-exit <code> --project <name> --min-days <n> --fallback-log <path> --runtime-url <url> -- <command...>");
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}
