import type { JsonObject } from "../json.ts";

export interface CutoverSummaryOptions {
  readonly reportPath: string;
  readonly summaryPath: string;
  readonly latestReportPath: string;
  readonly stderrPath: string;
  readonly reportExitCode: number;
  readonly project: string;
  readonly minDays: number;
  readonly fallbackLogPath?: string;
  readonly runtimeUrl?: string;
  readonly command: readonly string[];
}

export interface CutoverSummaryResult {
  readonly exitCode: number;
  readonly payload: JsonObject;
}
