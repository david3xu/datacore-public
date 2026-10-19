import { arrayOrEmpty, type JsonObject } from "../../json.ts";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { stringOrEmpty } from "../../strings.ts";

export function summaryMarkdown(summary: JsonObject): string {
  const checks = arrayOrEmpty(summary.checks).filter(isJsonObject);
  const lines = [
    "# DCP-READY1-5 Disablement Preflight",
    "",
    `Generated: ${summary.generated_at}`,
    `Verdict: \`${summary.verdict}\``,
    "",
    "This evidence is non-mutating. It did not stop, rename, archive, delete, or repoint any Datacore process or client configuration.",
    "",
    "## Checks",
    "",
    "| Check | Status | Message |",
    "| --- | --- | --- |",
  ];
  for (const check of checks) {
    const message = stringOrEmpty(check.message).replaceAll("|", "\\|");
    lines.push(`| ${check.name} | \`${check.status}\` | ${message} |`);
  }
  lines.push("", "## Evidence", "");
  for (const check of checks) {
    const evidence = arrayOrEmpty(check.evidence);
    if (!evidence.length) continue;
    lines.push(`### ${check.name}`);
    for (const item of evidence) lines.push(`- \`${item}\``);
    lines.push("");
  }
  if (summary.verdict !== "ready") {
    lines.push(
      "## Blocked Action",
      "",
      "Do not disable `datacore-live` or demote the old live/fallback surface until this preflight returns `ready` in the same operating window as the disablement action.",
      "",
    );
  }
  return lines.join("\n");
}
