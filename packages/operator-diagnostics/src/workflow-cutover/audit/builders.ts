import { isJsonObject } from "@datacore/runtime-contracts/json";
import { arrayOrEmpty, readJsonObjectOrThrow, type JsonObject } from "../../json.ts";
import type { AuditSummaryOptions, MissingReportOptions } from "./types";

function objectArray(value: unknown): JsonObject[] {
  return arrayOrEmpty(value).filter(isJsonObject);
}

function clientName(client: JsonObject): string | undefined {
  return typeof client.client === "string" ? client.client : undefined;
}

export function createMissingReportSummary(options: MissingReportOptions): JsonObject {
  return {
    status: "error",
    reason: "Runtime cutover audit set did not produce a report artifact.",
    expected_url: options.expectedUrl,
    required_tools_path: options.requiredToolsPath,
    raw_report_path: options.rawReportPath,
    audit_stdout_path: options.auditStdoutPath,
    audit_stderr_path: options.auditStderrPath,
    audit_exit_code: options.auditExitCode,
  };
}

export function createAuditSummary(options: AuditSummaryOptions): JsonObject {
  const report = readJsonObjectOrThrow(options.rawReportPath);
  const clients = objectArray(report.clients);
  const byName = new Map<string, JsonObject>();
  for (const client of clients) {
    const name = clientName(client);
    if (name) byName.set(name, client);
  }
  const scopedClients = [...options.requestedClients];
  if (scopedClients.length === 0) {
    for (const client of clients) {
      const name = clientName(client);
      if (name) scopedClients.push(name);
    }
  }
  const missingClients: string[] = [];
  const selectedClients: JsonObject[] = [];
  const readyClients: string[] = [];
  const blockedClients: string[] = [];
  for (const requestedClient of scopedClients) {
    const client = byName.get(requestedClient);
    if (!client) {
      missingClients.push(requestedClient);
      continue;
    }

    selectedClients.push(client);
    const name = clientName(client);
    if (!name) continue;
    (client.status === "ok" ? readyClients : blockedClients).push(name);
  }
  const status = missingClients.length > 0 || blockedClients.length > 0 ? "blocked" : "ok";
  return {
    status,
    generated_at: report.generatedAt,
    expected_url: options.expectedUrl,
    required_tools_path: options.requiredToolsPath,
    source_report_status: report.overallStatus,
    raw_report_path: options.rawReportPath,
    audit_stdout_path: options.auditStdoutPath,
    audit_stderr_path: options.auditStderrPath,
    scoped_clients: scopedClients,
    missing_clients: missingClients,
    ready_clients: readyClients,
    blocked_clients: blockedClients,
    selected_clients: selectedClients,
  };
}
