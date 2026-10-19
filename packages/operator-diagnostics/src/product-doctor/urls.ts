import { cutoverSummaryPaths, summarizeCutover } from "../client-cutover/cutover-summary.ts";
import { ROOT } from "./constants";
import { requireEnvValue } from "../env.ts";

export function deriveExpectedMcpUrl(cliValue?: string): string {
  if (cliValue) return cliValue;
  if (process.env.DATACORE_PRODUCT_DOCTOR_EXPECTED_MCP_URL) return process.env.DATACORE_PRODUCT_DOCTOR_EXPECTED_MCP_URL;
  const { clientReaudit, auditBundle } = cutoverSummaryPaths(ROOT);
  for (const path of [clientReaudit, auditBundle]) {
    const summary = summarizeCutover(path);
    if (typeof summary.expected_url === "string") return summary.expected_url;
  }
  return requireEnvValue("DATACORE_PRODUCT_DOCTOR_EXPECTED_MCP_URL");
}
