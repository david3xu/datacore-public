import { COMPONENT_NAMES, type InventorySummary } from "./types";

export function renderText(summary: InventorySummary, summaryPath: string): string {
  const lines = ["Live platform inventory (no restarts):"];
  for (const name of COMPONENT_NAMES) {
    const component = summary.components[name];
    if (!component) {
      lines.push(`- ${name}: not configured`);
      continue;
    }
    const displayAttempt = component.attempts.find((attempt) => attempt.ok) ?? component.attempts[0];
    const detail = displayAttempt.status_code ?? displayAttempt.error ?? "unknown";
    const displayUrl = component.healthy_url ?? component.base_url;
    lines.push(`- ${name}: ${component.ok ? "ok" : "down"} (${displayUrl}) [${detail}]`);
  }
  lines.push(`summary: ${summaryPath}`);
  return lines.join("\n");
}
