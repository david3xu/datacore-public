import { readFileSync } from "node:fs";

import { prettyJson } from "@datacore/workspace-tooling/json";
import { readOptionalString as readTrimmedOptionalString } from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-client/coordinator-contracts";
import {
  parsePositiveInteger,
  parseRuntimeUrl,
  readRequiredConfigString,
} from "@datacore/runtime-client/config";
import { RuntimeClient, type RuntimeEventEnvelope } from "../../runtime/client.js";
import { ConfigurationError } from "@datacore/runtime-client";
import {
  buildLegacyCutoverReport,
  type LegacyFallbackRecord,
} from "./legacy-cutover.js";

const CUTOVER_EVENT_TYPES = [
  "coordination_claimed",
  "coordination_dispatched",
  "coordination_failed",
  "coordination_escalated",
  "task_complete",
  "task_fail",
  "task_block",
] as const;
export const DEFAULT_EVENT_LIST_LIMIT = 100;

interface CutoverReportOptions {
  readonly fallbackLogPath?: string;
  readonly limit: number;
  readonly minDays: number;
  readonly project?: string;
  readonly runtimeBearerToken: string;
  readonly runtimeCaCertPath?: string;
  readonly runtimeUrl: string;
  readonly since?: string;
  readonly until?: string;
}

interface ParsedCutoverReportArgs {
  fallbackLogPath?: string;
  limit?: number;
  minDays?: number;
  project?: string;
  since?: string;
  until?: string;
}

function readOptionalString(key: string): string | undefined {
  return readTrimmedOptionalString(process.env[key]);
}

function readPositiveInteger(raw: string | undefined, fallback: number, key: string): number {
  if (!raw) {
    return fallback;
  }
  return parsePositiveInteger(raw, key);
}

function parseTimestamp(name: string, value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new ConfigurationError(`${name} must be an ISO-8601 timestamp.`);
  }
  return parsed.toISOString();
}

function defaultSince(): string {
  const now = Date.now();
  return new Date(now - 13 * 86_400_000).toISOString();
}

function parseArgs(argv: readonly string[]): ParsedCutoverReportArgs {
  const parsed: ParsedCutoverReportArgs = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const value = argv[index + 1];
    switch (token) {
      case "--project":
        parsed.project = value;
        index += 1;
        break;
      case "--since":
        parsed.since = value;
        index += 1;
        break;
      case "--until":
        parsed.until = value;
        index += 1;
        break;
      case "--limit":
        parsed.limit = readPositiveInteger(value, DEFAULT_EVENT_LIST_LIMIT, "--limit");
        index += 1;
        break;
      case "--min-days":
        parsed.minDays = readPositiveInteger(value, 7, "--min-days");
        index += 1;
        break;
      case "--fallback-log":
        parsed.fallbackLogPath = value;
        index += 1;
        break;
      default:
        throw new ConfigurationError(`Unknown argument "${token}".`);
    }
  }

  return parsed;
}

function readFallbackRecords(path: string): readonly LegacyFallbackRecord[] {
  const content = readFileSync(path, "utf8").trim();
  if (!content) {
    return [];
  }

  if (content.startsWith("[")) {
    const parsed: unknown = JSON.parse(content);
    if (!Array.isArray(parsed)) {
      throw new ConfigurationError(`Fallback log "${path}" must contain a JSON array.`);
    }
    return parsed.map((record) => readFallbackRecord(record, path));
  }

  return content.split("\n").map((line) => readFallbackRecord(JSON.parse(line), path));
}

function readFallbackRecord(value: unknown, path: string): LegacyFallbackRecord {
  if (!isJsonObject(value)) {
    throw new ConfigurationError(`Fallback log "${path}" contains a non-object record.`);
  }
  const occurredAt = value.occurred_at;
  if (typeof occurredAt !== "string" || !occurredAt.trim()) {
    throw new ConfigurationError(
      `Fallback log "${path}" contains a record without occurred_at.`,
    );
  }
  return {
    detail: typeof value.detail === "string" ? value.detail : undefined,
    occurredAt,
    source: typeof value.source === "string" ? value.source : undefined,
  };
}

export function loadOptions(argv: readonly string[]): CutoverReportOptions {
  const args = parseArgs(argv);
  return {
    fallbackLogPath:
      args.fallbackLogPath ?? readOptionalString("DATACORE_CUTOVER_FALLBACK_LOG"),
    limit:
      args.limit ??
      readPositiveInteger(
        process.env.DATACORE_CUTOVER_LIMIT,
        DEFAULT_EVENT_LIST_LIMIT,
        "DATACORE_CUTOVER_LIMIT",
      ),
    minDays:
      args.minDays ??
      readPositiveInteger(process.env.DATACORE_CUTOVER_MIN_DAYS, 7, "DATACORE_CUTOVER_MIN_DAYS"),
    project: args.project ?? readOptionalString("DATACORE_CUTOVER_PROJECT"),
    runtimeBearerToken: readRequiredConfigString(process.env, "DATACORE_RUNTIME_BEARER_TOKEN"),
    runtimeCaCertPath: readOptionalString("DATACORE_RUNTIME_CA_CERT_PATH"),
    runtimeUrl: parseRuntimeUrl(readRequiredConfigString(process.env, "DATACORE_RUNTIME_URL")),
    since: parseTimestamp(
      "DATACORE_CUTOVER_SINCE",
      args.since ?? process.env.DATACORE_CUTOVER_SINCE ?? defaultSince(),
    ),
    until: parseTimestamp(
      "DATACORE_CUTOVER_UNTIL",
      args.until ?? process.env.DATACORE_CUTOVER_UNTIL,
    ),
  };
}

async function collectEvents(
  client: RuntimeClient,
  options: Pick<CutoverReportOptions, "limit" | "project" | "since" | "until">,
): Promise<readonly RuntimeEventEnvelope[]> {
  const responses = await Promise.all(
    CUTOVER_EVENT_TYPES.map((type) =>
      client.listEvents({
        limit: options.limit,
        ...(options.project ? { project: options.project } : {}),
        ...(options.since ? { since: options.since } : {}),
        type,
        ...(options.until ? { until: options.until } : {}),
      }),
    ),
  );

  return responses.flat().sort((left, right) => left.timestamp.localeCompare(right.timestamp));
}

async function main(): Promise<void> {
  const options = loadOptions(Bun.argv.slice(2));
  const client = new RuntimeClient({
    bearerToken: options.runtimeBearerToken,
    caCertPath: options.runtimeCaCertPath,
    taskScanLimit: 1,
    url: options.runtimeUrl,
  });

  const [events, fallbackRecords] = await Promise.all([
    collectEvents(client, options),
    Promise.resolve(
      options.fallbackLogPath ? readFallbackRecords(options.fallbackLogPath) : [],
    ),
  ]);

  const report = buildLegacyCutoverReport({
    events,
    fallbackRecords,
    minConsecutiveDays: options.minDays,
    ...(options.since ? { since: options.since } : {}),
    ...(options.until ? { until: options.until } : {}),
  });

  process.stdout.write(`${prettyJson(report)}\n`);
  if (report.verdict !== "ready") {
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  await main();
}
