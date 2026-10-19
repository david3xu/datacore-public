import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { parsePositiveIntegerValue } from "../cli-args.ts";
import { requireValue } from "@datacore/workspace-tooling/cli-args";
import { resolvePath } from "../paths.ts";
import { spawnCapturedCommand, writeCapturedCommandStreams } from "../process.ts";
import { writeCutoverSummary } from "./main";

interface ReportOptions {
  readonly project: string;
  readonly since: string;
  readonly until: string;
  readonly minDays: number;
  readonly fallbackLog: string;
  readonly runtimeUrl: string;
  readonly outputDir: string;
}

type RawReportOptions = Omit<ReportOptions, "minDays"> & { minDays: string };

const PLATFORM_ROOT = process.env.DATACORE_PLATFORM_ROOT ?? process.cwd();
const COORDINATOR_DIR = join(PLATFORM_ROOT, "services", "coordinator");

function usage(): string {
  return `Usage: bash scripts/coordinator-cutover-report.sh [options]

Options:
  --project <name>        Runtime project to audit. Required.
  --since <timestamp>     Inclusive ISO-8601 start timestamp.
  --until <timestamp>     Inclusive ISO-8601 end timestamp.
  --min-days <count>      Required consecutive dispatch days. Default: 7
  --fallback-log <path>   Optional NDJSON/JSON fallback log path.
  --runtime-url <url>     Runtime base URL. Defaults to DATACORE_RUNTIME_URL.
  --output-dir <path>     Artifact directory. Default: .tmp/coordinator-cutover-report
  --help                  Show this help text.

Required environment:
  DATACORE_RUNTIME_BEARER_TOKEN

Recommended environment:
  DATACORE_RUNTIME_URL`;
}

function parseReportOptions(argv: readonly string[]): ReportOptions | "help" {
  const options: RawReportOptions = {
    project: process.env.DATACORE_CUTOVER_PROJECT ?? "",
    since: process.env.DATACORE_CUTOVER_SINCE ?? "",
    until: process.env.DATACORE_CUTOVER_UNTIL ?? "",
    minDays: process.env.DATACORE_CUTOVER_MIN_DAYS ?? "7",
    fallbackLog: process.env.DATACORE_CUTOVER_FALLBACK_LOG ?? "",
    runtimeUrl: process.env.DATACORE_RUNTIME_URL ?? "",
    outputDir: process.env.DATACORE_COORDINATOR_CUTOVER_OUTPUT_DIR ?? join(PLATFORM_ROOT, ".tmp", "coordinator-cutover-report"),
  };
  const mutable = { ...options };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help") return "help";
    if (arg === "--project") mutable.project = requireValue(argv, index);
    else if (arg === "--since") mutable.since = requireValue(argv, index);
    else if (arg === "--until") mutable.until = requireValue(argv, index);
    else if (arg === "--min-days") mutable.minDays = requireValue(argv, index);
    else if (arg === "--fallback-log") mutable.fallbackLog = requireValue(argv, index);
    else if (arg === "--runtime-url") mutable.runtimeUrl = requireValue(argv, index);
    else if (arg === "--output-dir") mutable.outputDir = requireValue(argv, index);
    else throw new Error(`Unknown option: ${arg}`);
    index += 1;
  }
  if (!mutable.project.trim()) {
    throw new Error("--project is required.");
  }
  const minDays = parsePositiveIntegerValue(mutable.minDays, "--min-days");

  return {
    ...mutable,
    minDays,
    outputDir: resolvePath(mutable.outputDir),
    fallbackLog: mutable.fallbackLog ? resolvePath(mutable.fallbackLog) : "",
  };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  try {
    const options = parseReportOptions(argv);
    if (options === "help") {
      console.log(usage());
      return 0;
    }
    if (!process.env.DATACORE_RUNTIME_BEARER_TOKEN) throw new Error("DATACORE_RUNTIME_BEARER_TOKEN is required.");

    mkdirSync(options.outputDir, { recursive: true });
    const reportPath = join(options.outputDir, "coordinator-cutover-report.json");
    const stderrPath = join(options.outputDir, "coordinator-cutover-report.stderr.txt");
    const summaryPath = join(options.outputDir, "summary.json");
    const latestReportPath = join(options.outputDir, "latest.json");

    const command = ["bun", "run", "cutover:report", "--", "--project", options.project, "--min-days", String(options.minDays)];
    if (options.since) command.push("--since", options.since);
    if (options.until) command.push("--until", options.until);
    if (options.fallbackLog) command.push("--fallback-log", options.fallbackLog);

    const child = spawnCapturedCommand(command, {
      cwd: COORDINATOR_DIR,
      env: {
        ...process.env,
        ...(options.runtimeUrl ? { DATACORE_RUNTIME_URL: options.runtimeUrl } : {}),
        DATACORE_RUNTIME_BEARER_TOKEN: process.env.DATACORE_RUNTIME_BEARER_TOKEN,
        DATACORE_CUTOVER_FALLBACK_LOG: options.fallbackLog,
      },
    });
    writeCapturedCommandStreams(child, reportPath, stderrPath);
    copyFileSync(reportPath, latestReportPath);

    return writeCutoverSummary({
      reportPath,
      summaryPath,
      latestReportPath,
      stderrPath,
      reportExitCode: child.status ?? 1,
      project: options.project,
      minDays: options.minDays,
      fallbackLogPath: options.fallbackLog,
      runtimeUrl: options.runtimeUrl,
      command,
    });
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}
