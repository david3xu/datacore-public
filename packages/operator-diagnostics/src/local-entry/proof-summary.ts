import { writeJsonAndLog } from "../json.ts";
import type { JsonObject } from "../json.ts";
import type { ProofSummaryOptions } from "./status-types";

export function createProofSummary(options: ProofSummaryOptions): JsonObject {
  return {
    status: "ok",
    runtime_url: options.runtimeUrl,
    claude_desktop_config_path: options.claudeDesktopConfigPath,
    front_door_proof: "passed",
  };
}

export function writeProofSummary(options: ProofSummaryOptions): number {
  writeJsonAndLog(options.outputPath, createProofSummary(options));
  return 0;
}
