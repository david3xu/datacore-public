import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { prettyJson } from "@datacore/workspace-tooling/json";
import type { RuntimeContext } from "../../app/runtime.js";
import { getRuntimeStatusSnapshot } from "../../app/status.js";
import { LIMIT_MAX, STORAGE_SCHEMA_VERSION } from "../../platform/contracts/bounds.js";
import {
  RUNTIME_VERSION,
  SERVICE_NAME,
} from "../../platform/contracts/runtime-identity.js";
import { TransientError } from "../../platform/errors/index.js";
import { normalizeBoundedInteger } from "../../features/shared/query.js";

interface DiagnoseOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly eventLimit?: number;
  readonly logFile?: string;
  readonly logLines?: number;
  readonly outputPath?: string;
  readonly startedAtMs: number;
}

interface RedactedFieldDescriptor {
  readonly length: number;
  readonly redacted: true;
  readonly sha256: string;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function descriptor(value: string): RedactedFieldDescriptor {
  return {
    length: value.length,
    redacted: true,
    sha256: sha256(value),
  };
}

function maskEnvValue(value: string | undefined): string {
  if (!value) {
    return "<empty>";
  }
  return `<masked len=${value.length} sha256=${sha256(value)}>`;
}

function relevantEnvEntries(env: NodeJS.ProcessEnv): Array<[string, string]> {
  const entries = Object.entries(env)
    .filter(([key]) =>
      key.startsWith("DATACORE_") ||
      key === "POSTGRES_PASSWORD" ||
      key === "ANTHROPIC_API_KEY" ||
      key === "OPENAI_API_KEY" ||
      key === "AZURE_OPENAI_ENDPOINT" ||
      key === "AZURE_OPENAI_KEY" ||
      key === "AZURE_OPENAI_API_VERSION",
    )
    .sort(([left], [right]) => left.localeCompare(right));
  return entries.map(([key, value]) => [key, value ?? ""]);
}

function readLogFile(
  path: string | undefined,
  lines: number,
  forbiddenStrings: readonly string[],
): unknown {
  if (!path) {
    return {
      available: false,
      reason: "DATACORE_LOG_FILE is not configured.",
    };
  }

  const resolved = resolve(path);
  if (!existsSync(resolved)) {
    return {
      available: false,
      path: resolved,
      reason: "Configured log file does not exist.",
    };
  }

  const raw = readFileSync(resolved, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .slice(-lines);

  return {
    available: true,
    path: resolved,
    lines: raw.map((line) => redactLogLine(line, forbiddenStrings)),
  };
}

function redactLogLine(line: string, forbiddenStrings: readonly string[]): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return {
      line: descriptor(line),
      parsed: false,
    };
  }

  return redactUnknown(parsed, forbiddenStrings);
}

function redactUnknown(value: unknown, forbiddenStrings: readonly string[]): unknown {
  if (typeof value === "string") {
    if (forbiddenStrings.some((secret) => secret.length > 0 && value.includes(secret))) {
      return descriptor(value);
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => redactUnknown(entry, forbiddenStrings));
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    return Object.fromEntries(
      entries.map(([key, entryValue]) => {
        const normalizedKey = key.toLowerCase().replaceAll("-", "_");
        if (
          normalizedKey === "authorization" ||
          normalizedKey === "client_secret" ||
          normalizedKey === "completion" ||
          normalizedKey === "content" ||
          normalizedKey === "credential" ||
          normalizedKey === "messages" ||
          normalizedKey === "model_payload" ||
          normalizedKey === "password" ||
          normalizedKey === "prompt" ||
          normalizedKey === "raw_request" ||
          normalizedKey === "raw_response" ||
          normalizedKey === "raw_transcript" ||
          normalizedKey === "request_payload" ||
          normalizedKey === "response_payload" ||
          normalizedKey === "secret" ||
          normalizedKey === "summary" ||
          normalizedKey === "token" ||
          normalizedKey === "tool_call" ||
          normalizedKey === "tool_payload" ||
          normalizedKey === "tool_result" ||
          normalizedKey === "transcript" ||
          normalizedKey.endsWith("_key") ||
          normalizedKey.endsWith("_password") ||
          normalizedKey.endsWith("_secret") ||
          normalizedKey.endsWith("_token")
        ) {
          if (typeof entryValue === "string") {
            return [key, descriptor(entryValue)];
          }
          return [key, "<redacted>"];
        }
        return [key, redactUnknown(entryValue, forbiddenStrings)];
      }),
    );
  }

  return value;
}

type EventSampleResponse = Awaited<
  ReturnType<RuntimeContext["memoryService"]["listEvents"]>
>;

function renderEventSample(events: EventSampleResponse): unknown {
  return {
    count: events.count,
    project: events.project,
    sample: events.results.map((event) => ({
      content: descriptor(event.content),
      context:
        event.context === undefined
          ? undefined
          : {
              keys: Object.keys(event.context).sort(),
              serialized: descriptor(JSON.stringify(event.context)),
            },
      event_id: event.eventId,
      project: event.project,
      source: event.source,
      timestamp: event.timestamp,
      type: event.type,
    })),
  };
}

async function writeBundle(
  bundleDir: string,
  outputPath: string,
): Promise<void> {
  const parent = resolve(bundleDir, "..");
  const name = basename(bundleDir);
  if (!name) {
    throw new TransientError("Failed to determine diagnostic bundle directory name.");
  }

  const proc = Bun.spawn(["tar", "-czf", outputPath, "-C", parent, name], {
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new TransientError("Failed to archive diagnostic bundle.", {
      stderr,
      stdout,
    });
  }
}

export async function createDiagnosticBundle(
  runtime: RuntimeContext,
  options: DiagnoseOptions,
): Promise<string> {
  const eventLimit = normalizeBoundedInteger(options.eventLimit, {
    defaultValue: 10,
    maxValue: LIMIT_MAX,
    parameter: "event_limit",
  });
  const logLines = normalizeBoundedInteger(options.logLines, {
    defaultValue: 50,
    maxValue: 200,
    parameter: "log_lines",
  });

  const eventSample = await runtime.memoryService.listEvents({
    limit: eventLimit,
    project: "*",
  });
  const ready = await getRuntimeStatusSnapshot(
    runtime.eventStore,
    runtime.searchAdapter,
    options.startedAtMs,
  );
  const health = {
    service: SERVICE_NAME,
    status: "ok",
    version: RUNTIME_VERSION,
  };

  const envEntries = relevantEnvEntries(options.env);
  const forbiddenStrings = [
    ...envEntries.map(([, value]) => value),
    ...eventSample.results.map((event) => event.content),
  ].filter((value) => value.length > 0);

  const createdAt = new Date().toISOString();
  const bundleName = `datacore-diagnose-${createdAt.replace(/[:.]/g, "-")}`;
  const tempRoot = mkdtempSync(join(tmpdir(), "datacore-diagnose-"));
  const bundleDir = join(tempRoot, bundleName);
  const outputPath = resolve(
    options.cwd,
    options.outputPath ?? `${bundleName}.tar.gz`,
  );

  try {
    mkdirSync(bundleDir, { recursive: true });
    mkdirSync(dirname(outputPath), { recursive: true });
    Bun.write(join(bundleDir, ".keep"), "");
    await Bun.write(
      join(bundleDir, "manifest.json"),
      `${prettyJson({
        bundle: bundleName,
        created_at: createdAt,
        files: [
          "runtime-identity.json",
          "health.json",
          "ready.json",
          "env.masked.json",
          "events.sample.redacted.json",
          "log-tail.redacted.json",
        ],
        redaction: {
          env_values: "masked with length + sha256 only",
          event_content: "replaced with length + sha256 only",
          event_context: "values removed; keys + serialized hash retained",
          log_lines: "parsed JSON with secret-bearing values redacted",
        },
      })}\n`,
    );
    await Bun.write(
      join(bundleDir, "runtime-identity.json"),
      `${prettyJson({
        http_port: runtime.config.httpPort,
        schema_version: STORAGE_SCHEMA_VERSION,
        search_backend: runtime.config.searchBackend,
        service: SERVICE_NAME,
        storage_backend: runtime.config.storageBackend,
        version: RUNTIME_VERSION,
      })}\n`,
    );
    await Bun.write(join(bundleDir, "health.json"), `${prettyJson(health)}\n`);
    await Bun.write(join(bundleDir, "ready.json"), `${prettyJson(ready)}\n`);
    await Bun.write(
      join(bundleDir, "env.masked.json"),
      `${prettyJson(
        Object.fromEntries(
          envEntries.map(([key, value]) => [key, maskEnvValue(value)]),
        ),
      )}\n`,
    );
    await Bun.write(
      join(bundleDir, "events.sample.redacted.json"),
      `${prettyJson(renderEventSample(eventSample))}\n`,
    );
    await Bun.write(
      join(bundleDir, "log-tail.redacted.json"),
      `${prettyJson(
        readLogFile(options.logFile ?? options.env.DATACORE_LOG_FILE, logLines, forbiddenStrings),
      )}\n`,
    );

    await writeBundle(bundleDir, outputPath);
    return outputPath;
  } finally {
    rmSync(tempRoot, { force: true, recursive: true });
  }
}
