import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";

import { createDiagnosticBundle } from "../../admin/diagnostics/bundle.js";
import { createRuntimeContext } from "../../app/runtime.js";
import { getRuntimeStatusSnapshot } from "../../app/status.js";
import { STORAGE_SCHEMA_VERSION } from "../../platform/contracts/bounds.js";
import { CLI_COMMAND_TABLE } from "../../platform/contracts/cli.js";
import { loadConfig } from "../../platform/config/index.js";
import {
  normalizeAgentScopes,
} from "../../platform/identity/index.js";
import { ConfigurationError, isDatacoreError } from "../../platform/errors/index.js";
import { parseOptionalIntegerQueryParameter } from "../../features/shared/query.js";
import {
  buildRelevanceProjectionManifest,
  listRelevanceProjectionEvents,
  projectionManifestStatus,
  readRelevanceProjectionManifest,
  writeRelevanceProjectionManifest,
} from "../../features/memory/relevance-projection.js";
import {
  normalizeEnvFilePath,
  optionalOption,
  parseScopesOption,
  projectionManifestOutputPath,
  requiredOption,
  resolveProjectFilter,
  rotateEnvFileKey,
  runExportEventsCommand,
  runMigrateCommand,
  runStatusCommand,
  toApiEnvelope,
  writeJson,
  type CliIo,
  type CliOptions,
  type ParsedCliArgs,
} from "./handlers.js";

const DEFAULT_IO: CliIo = {
  stderr: (text: string): void => {
    process.stderr.write(text);
  },
  stdout: (text: string): void => {
    process.stdout.write(text);
  },
};

function renderHelp(): string {
  const lines = [
    "Usage: datacore [serve|<command>] [options]",
    "",
    "Commands:",
    ...CLI_COMMAND_TABLE.map((entry) => {
      const command = entry.flags
        ? `${entry.command} ${entry.flags}`
        : entry.command;
      return `  ${command}\n    ${entry.purpose}`;
    }),
    "",
    "Run with no command, or with `serve`, to start the HTTP/MCP runtime.",
  ];
  return `${lines.join("\n")}\n`;
}

function parseCliArgs(args: readonly string[]): ParsedCliArgs {
  const options = new Map<string, string>();
  const positionals: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (typeof token !== "string") {
      continue;
    }
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const normalized = token.slice(2);
    const [key, inlineValue] = normalized.split("=", 2);
    if (!key) {
      throw new ConfigurationError("Invalid empty CLI option.", 422, {
        token,
      });
    }

    if (typeof inlineValue === "string") {
      options.set(key, inlineValue);
      continue;
    }

    const next = args[index + 1];
    if (typeof next === "string" && !next.startsWith("--")) {
      options.set(key, next);
      index += 1;
      continue;
    }

    options.set(key, "true");
  }

  return { options, positionals };
}

async function dispatchByHandler(
  handler: string,
  commandArgs: ParsedCliArgs,
  options: Required<CliOptions>,
): Promise<number> {
  let runtime:
    | Awaited<ReturnType<typeof createRuntimeContext>>
    | undefined;

  try {
    switch (handler) {
      case "status": {
        return await runStatusCommand(options);
      }
      case "migrate": {
        const config = loadConfig(options.env);
        runtime = await createRuntimeContext(config);
        writeJson(options.io, {
          schema_version: STORAGE_SCHEMA_VERSION,
          search_backend: config.searchBackend,
          status: "ok",
          storage_backend: config.storageBackend,
        });
        return 0;
      }
      case "exportEvents": {
        const config = loadConfig(options.env);
        runtime = await createRuntimeContext(config);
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
      }
      case "relevanceProjectionRebuild": {
        const config = loadConfig(options.env);
        runtime = await createRuntimeContext(config);
        const project = optionalOption(commandArgs, "project");
        const projectFilter = resolveProjectFilter(project);
        const limit = parseOptionalIntegerQueryParameter(
          commandArgs.options.get("limit") ?? null,
          "limit",
        );
        const events = await listRelevanceProjectionEvents(runtime.eventStore, {
          limit,
          projects: projectFilter,
        });
        const manifest = buildRelevanceProjectionManifest(events);
        const output = projectionManifestOutputPath(
          commandArgs,
          options,
          config.relevanceProjectionManifestPath,
        );
        await writeRelevanceProjectionManifest(output, manifest);
        writeJson(options.io, {
          event_count: manifest.event_count,
          output,
          project: projectFilter === null ? "*" : project?.trim(),
          status: "ready",
        });
        return 0;
      }
      case "relevanceProjectionStatus": {
        const config = loadConfig(options.env);
        runtime = await createRuntimeContext(config);
        const project = optionalOption(commandArgs, "project");
        const projectFilter = resolveProjectFilter(project);
        const limit = parseOptionalIntegerQueryParameter(
          commandArgs.options.get("limit") ?? null,
          "limit",
        );
        const output = projectionManifestOutputPath(
          commandArgs,
          options,
          config.relevanceProjectionManifestPath,
        );
        const [events, manifest] = await Promise.all([
          listRelevanceProjectionEvents(runtime.eventStore, {
            limit,
            projects: projectFilter,
          }),
          readRelevanceProjectionManifest(output),
        ]);
        writeJson(options.io, {
          event_count: events.length,
          output,
          project: projectFilter === null ? "*" : project?.trim(),
          status: manifest
            ? projectionManifestStatus(manifest, events)
            : "rebuild_required",
        });
        return 0;
      }
      case "agentCreate": {
        const config = loadConfig(options.env);
        runtime = await createRuntimeContext(config);
        const agent = await runtime.identityService.createAgent({
          agentId: requiredOption(commandArgs, "agent-id"),
          scopes: parseScopesOption(commandArgs),
        });
        writeJson(options.io, {
          agent_id: agent.agentId,
          created_at: agent.createdAt,
          scopes: agent.scopes,
          status: "ok",
          token: agent.token,
        });
        return 0;
      }
      case "agentRevoke": {
        const config = loadConfig(options.env);
        runtime = await createRuntimeContext(config);
        const agent = await runtime.identityService.revokeAgent(
          requiredOption(commandArgs, "agent-id"),
        );
        writeJson(options.io, {
          agent_id: agent.agentId,
          revoked_at: agent.revokedAt,
          scopes: agent.scopes,
          status: "ok",
        });
        return 0;
      }
      case "agentList": {
        const config = loadConfig(options.env);
        runtime = await createRuntimeContext(config);
        const agents = await runtime.identityService.listAgents({
          includeRevoked: optionalOption(commandArgs, "include-revoked") === "true",
        });
        writeJson(options.io, {
          agents: agents.map((agent) => ({
            agent_id: agent.agentId,
            created_at: agent.createdAt,
            revoked_at: agent.revokedAt,
            scopes: agent.scopes,
          })),
          count: agents.length,
          status: "ok",
        });
        return 0;
      }
      case "rotateKey": {
        const key = requiredOption(commandArgs, "key");
        const supportedKeys = new Set([
          "DATACORE_HTTP_API_KEY",
          "DATACORE_ENCRYPTION_KEY",
          "POSTGRES_PASSWORD",
        ]);
        if (!supportedKeys.has(key)) {
          throw new ConfigurationError(
            '"--key" must be one of DATACORE_HTTP_API_KEY, DATACORE_ENCRYPTION_KEY, POSTGRES_PASSWORD.',
            422,
            {
              parameter: "key",
              value: key,
            },
          );
        }

        const envFile = normalizeEnvFilePath(
          options.cwd,
          optionalOption(commandArgs, "env-file"),
        );
        const result = rotateEnvFileKey(envFile, key);
        writeJson(options.io, {
          database_url_updated: result.databaseUrlUpdated,
          env_file: envFile,
          key,
          restart_required: true,
          status: "ok",
        });
        return 0;
      }
      case "diagnose": {
        const config = loadConfig(options.env);
        runtime = await createRuntimeContext(config);
        const output = await createDiagnosticBundle(runtime, {
          cwd: options.cwd,
          env: options.env,
          eventLimit: parseOptionalIntegerQueryParameter(
            commandArgs.options.get("event-limit") ?? null,
            "event_limit",
          ),
          logFile: optionalOption(commandArgs, "log-file"),
          logLines: parseOptionalIntegerQueryParameter(
            commandArgs.options.get("log-lines") ?? null,
            "log_lines",
          ),
          outputPath: optionalOption(commandArgs, "output"),
          startedAtMs: options.startedAtMs,
        });
        writeJson(options.io, {
          output,
          status: "ok",
        });
        return 0;
      }
      default:
        throw new ConfigurationError("Unknown CLI handler.", 500, {
          handler,
        });
    }
  } finally {
    await runtime?.shutdown();
  }
}

export async function runCli(
  argv: readonly string[],
  options: CliOptions = {},
): Promise<number | null> {
  const [command, ...rest] = argv;
  const io = options.io ?? DEFAULT_IO;
  const cwd = options.cwd ?? process.cwd();
  const startedAtMs = options.startedAtMs ?? Date.now();
  const resolvedOptions: Required<CliOptions> = {
    cwd,
    env: options.env ?? process.env,
    io,
    startedAtMs,
  };

  if (!command || command === "serve") {
    return null;
  }

  if (command === "help" || command === "--help" || command === "-h") {
    io.stdout(renderHelp());
    return 0;
  }

  const entry = CLI_COMMAND_TABLE.find((candidate) => candidate.command === command);
  if (!entry) {
    throw new ConfigurationError(`Unknown CLI command "${command}".`, 422, {
      command,
    });
  }

  return dispatchByHandler(entry.handler, parseCliArgs(rest), resolvedOptions);
}

export function writeCliError(io: CliIo, error: unknown): void {
  if (isDatacoreError(error)) {
    io.stderr(
      `${prettyJson({
        error: {
          class: error.errorClass,
          detail: error.detail,
          message: error.message,
        },
      })}\n`,
    );
    return;
  }

  const message = errorMessage(error);
  io.stderr(`${prettyJson({ error: { message } })}\n`);
}
