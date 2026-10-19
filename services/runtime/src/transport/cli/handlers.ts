import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { prettyJson } from "@datacore/workspace-tooling/json";

import { createDiagnosticBundle } from "../../admin/diagnostics/bundle.js";
import { createRuntimeContext } from "../../app/runtime.js";
import { getRuntimeStatusSnapshot } from "../../app/status.js";
import { STORAGE_SCHEMA_VERSION } from "../../platform/contracts/bounds.js";
import { loadConfig } from "../../platform/config/index.js";
import {
  normalizeAgentScopes,
} from "../../platform/identity/index.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import { parseOptionalIntegerQueryParameter } from "../../features/shared/query.js";
import {
  buildRelevanceProjectionManifest,
  listRelevanceProjectionEvents,
  projectionManifestStatus,
  readRelevanceProjectionManifest,
  writeRelevanceProjectionManifest,
} from "../../features/memory/relevance-projection.js";

export interface CliIo {
  stderr(text: string): void;
  stdout(text: string): void;
}

export interface CliOptions {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly io?: CliIo;
  readonly startedAtMs?: number;
}

export interface ParsedCliArgs {
  readonly options: Map<string, string>;
  readonly positionals: readonly string[];
}

export function writeJson(io: CliIo, value: unknown): void {
  io.stdout(`${prettyJson(value)}\n`);
}

export function requiredOption(
  args: ParsedCliArgs,
  key: string,
): string {
  const value = args.options.get(key)?.trim();
  if (!value) {
    throw new ConfigurationError(`"--${key}" is required.`, 422, {
      parameter: key,
    });
  }
  return value;
}

export function optionalOption(
  args: ParsedCliArgs,
  key: string,
): string | undefined {
  const value = args.options.get(key);
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function parseScopesOption(args: ParsedCliArgs): readonly string[] {
  const rawValue = requiredOption(args, "scopes");
  const scopes = rawValue
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return normalizeAgentScopes(scopes);
}

export function resolveProjectFilter(
  project: string | undefined,
): readonly string[] | null {
  if (!project) {
    throw new ConfigurationError('"--project" is required.', 422, {
      option: "project",
    });
  }

  const normalizedProject = project.trim();
  if (!normalizedProject) {
    throw new ConfigurationError('"--project" must be a non-empty string.', 422, {
      option: "project",
    });
  }

  if (normalizedProject === "*") {
    return null;
  }

  const projects = normalizedProject
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (projects.length === 0) {
    throw new ConfigurationError('"--project" must be a non-empty string.', 422, {
      parameter: "project",
    });
  }
  return projects;
}

export function projectionManifestOutputPath(
  args: ParsedCliArgs,
  options: Required<CliOptions>,
  defaultPath: string,
): string {
  return resolve(options.cwd, optionalOption(args, "output") ?? defaultPath);
}

export function toApiEnvelope(event: {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly eventId: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}): Record<string, unknown> {
  return {
    content: event.content,
    context: event.context,
    event_id: event.eventId,
    project: event.project,
    source: event.source,
    timestamp: event.timestamp,
    type: event.type,
  };
}

export function normalizeEnvFilePath(cwd: string, value: string | undefined): string {
  return resolve(cwd, value ?? ".env");
}

function replaceEnvLine(source: string, key: string, value: string): string {
  const lines = source.split("\n");
  const nextLine = `${key}=${value}`;
  const index = lines.findIndex((line) => line.startsWith(`${key}=`));
  if (index === -1) {
    if (lines.length > 0 && lines[lines.length - 1] !== "") {
      lines.push(nextLine);
      lines.push("");
    } else {
      lines.splice(lines.length - (lines.at(-1) === "" ? 1 : 0), 0, nextLine);
      if (lines.at(-1) !== "") lines.push("");
    }
    return lines.join("\n");
  }
  lines[index] = nextLine;
  return lines.join("\n");
}

export function rotateEnvFileKey(
  envPath: string,
  key: string,
): { readonly databaseUrlUpdated: boolean; readonly newValue: string } {
  const original = readFileSync(envPath, "utf8");
  const newValue = randomBytes(32).toString("hex");
  let next = replaceEnvLine(original, key, newValue);
  let databaseUrlUpdated = false;

  if (key === "POSTGRES_PASSWORD") {
    const lines = next.split("\n");
    const index = lines.findIndex((line) => line.startsWith("DATACORE_DATABASE_URL="));
    if (index === -1) {
      throw new ConfigurationError(
        "Cannot rotate POSTGRES_PASSWORD without DATACORE_DATABASE_URL in the env file.",
        422,
        { env_file: envPath },
      );
    }
    const rawLine = lines[index];
    if (typeof rawLine !== "string") {
      throw new ConfigurationError(
        "DATACORE_DATABASE_URL is missing from the env file.",
        422,
        { env_file: envPath },
      );
    }
    const rawValue = rawLine.slice("DATACORE_DATABASE_URL=".length);
    let parsed: URL;
    try {
      parsed = new URL(rawValue);
    } catch {
      throw new ConfigurationError(
        "DATACORE_DATABASE_URL is not a valid URL.",
        422,
        { env_file: envPath },
      );
    }
    parsed.password = newValue;
    lines[index] = `DATACORE_DATABASE_URL=${parsed.toString()}`;
    next = lines.join("\n");
    databaseUrlUpdated = true;
  }

  writeFileSync(envPath, next, "utf8");
  return { databaseUrlUpdated, newValue };
}

export async function runStatusCommand(options: Required<CliOptions>): Promise<number> {
  const config = loadConfig(options.env);
  const runtime = await createRuntimeContext(config);
  try {
    const snapshot = await getRuntimeStatusSnapshot(
      runtime.eventStore,
      runtime.searchAdapter,
      options.startedAtMs,
    );
    writeJson(options.io, {
      ...snapshot,
      search_backend: config.searchBackend,
      storage_backend: config.storageBackend,
    });
    return 0;
  } finally {
    await runtime.shutdown();
  }
}

export async function runMigrateCommand(options: Required<CliOptions>): Promise<number> {
  const config = loadConfig(options.env);
  const runtime = await createRuntimeContext(config);
  try {
    writeJson(options.io, {
      schema_version: STORAGE_SCHEMA_VERSION,
      search_backend: config.searchBackend,
      status: "ok",
      storage_backend: config.storageBackend,
    });
    return 0;
  } finally {
    await runtime.shutdown();
  }
}

export async function runExportEventsCommand(
  commandArgs: ParsedCliArgs,
  options: Required<CliOptions>,
): Promise<number> {
  const config = loadConfig(options.env);
  const runtime = await createRuntimeContext(config);
  try {
    const events = await runtime.memoryService.listEvents({
      limit: parseOptionalIntegerQueryParameter(
        commandArgs.options.get("limit") ?? null,
        "limit",
      ),
      project: optionalOption(commandArgs, "project") ?? "*",
      since: optionalOption(commandArgs, "since"),
      source: optionalOption(commandArgs, "source"),
      type: optionalOption(commandArgs, "type"),
      until: optionalOption(commandArgs, "until"),
    });
    const payload = {
      count: events.count,
      events: events.results.map(toApiEnvelope),
      project: events.project,
    };
    const outputPath = optionalOption(commandArgs, "output");
    if (outputPath) {
      const resolved = resolve(options.cwd, outputPath);
      writeFileSync(resolved, `${prettyJson(payload)}\n`, "utf8");
      writeJson(options.io, {
        count: events.count,
        output: resolved,
        project: events.project,
        status: "ok",
      });
    } else {
      writeJson(options.io, payload);
    }
    return 0;
  } finally {
    await runtime.shutdown();
  }
}
