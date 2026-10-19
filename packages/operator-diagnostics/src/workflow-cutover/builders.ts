import { readJsonObjectOrThrow, type JsonObject } from "../json.ts";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import type { CutoverSummaryOptions, CutoverSummaryResult } from "./types";

function errorPayload(options: CutoverSummaryOptions, reason: string): JsonObject {
  return {
    status: "error",
    reason,
    report_path: options.reportPath,
    latest_report_path: options.latestReportPath,
    stderr_path: options.stderrPath,
    report_exit_code: options.reportExitCode,
    project: options.project,
    min_days: options.minDays,
    fallback_log_path: options.fallbackLogPath || null,
    runtime_url: options.runtimeUrl || null,
    command: [...options.command],
  };
}

function readyPayload(options: CutoverSummaryOptions, report: JsonObject, status: string): JsonObject {
  return {
    status,
    verdict: report.verdict,
    project: options.project,
    min_days: options.minDays,
    runtime_url: options.runtimeUrl || null,
    fallback_log_path: options.fallbackLogPath || null,
    report_path: options.reportPath,
    latest_report_path: options.latestReportPath,
    stderr_path: options.stderrPath,
    report_exit_code: options.reportExitCode,
    command: [...options.command],
    current_window: report.window,
    fallback_count: report.fallbackCount,
    recent_dispatch_streak: report.recentDispatchStreak,
    longest_dispatch_streak: report.longestDispatchStreak,
    latest_dispatch_date: report.latestDispatchDate,
    total_dispatches: report.totalDispatches,
    terminal_task_count: report.terminalTaskCount,
    total_tasks_seen: report.totalTasksSeen,
    daily: report.daily,
  };
}

export function createCutoverSummary(options: CutoverSummaryOptions): CutoverSummaryResult {
  let report: JsonObject;
  try {
    report = readJsonObjectOrThrow(options.reportPath, "report was not a JSON object");
  } catch (error) {
    return {
      exitCode: options.reportExitCode || 1,
      payload: errorPayload(options, `Coordinator cutover report did not produce valid JSON: ${errorMessage(error)}`),
    };
  }

  const status = options.reportExitCode === 0 && report.verdict === "ready" ? "ok" : "blocked";
  return {
    exitCode: status === "ok" ? 0 : 2,
    payload: readyPayload(options, report, status),
  };
}
