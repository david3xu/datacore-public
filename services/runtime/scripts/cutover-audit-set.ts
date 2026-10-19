#!/usr/bin/env bun

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { RUNTIME_MCP_PATH } from "@datacore/runtime-contracts/runtime-mcp";

import {
  assessCutoverReadiness,
  readRequiredToolList,
} from "../src/admin/migration/cutover-readiness.js";
import {
  defaultClientSpecs,
  readClientConfigForSpec,
} from "../src/admin/migration/client-config.js";
import { optionalSingle, parseArgs } from "./shared/args.js";

interface NormalizedServerEntry {
  readonly bearerTokenEnvVar?: string;
  readonly command?: string;
  readonly envHeaders?: Record<string, unknown>;
  readonly headers?: Record<string, unknown>;
  readonly type?: string;
  readonly url?: string;
}

interface ClientAuditResult {
  readonly availableServers: readonly string[];
  readonly client: string;
  readonly entry?: {
    readonly authorizationSource:
      | "azure_key_vault_stdio_bridge"
      | "bearer_token_env_var"
      | "env_header"
      | "header"
      | "none";
    readonly bearerTokenEnvVar?: string;
      readonly command?: string;
      readonly hasAuthorizationHeader: boolean;
      readonly type?: string;
      readonly url?: string;
  };
  readonly error?: string;
  readonly exists: boolean;
  readonly path: string;
  readonly serverName: string;
  readonly status: "blocked" | "error" | "ok";
  readonly readiness?: ReturnType<typeof assessCutoverReadiness>;
}

interface AuditSetReport {
  readonly blockedClients: readonly string[];
  readonly clients: readonly ClientAuditResult[];
  readonly expectedUrl: string;
  readonly generatedAt: string;
  readonly overallStatus: "blocked" | "ok";
  readonly readyClients: readonly string[];
  readonly requiredTools: readonly string[];
}

function usage(): string {
  return [
    "Usage: bun run cutover:audit-set -- [--expected-url=<runtime-mcp-url>] [--required-tools=<tools.json>] [--workspace-root=<path>] [--claude-project-path=<path>] [--output=<report.json>]",
    "",
    "Audit the current local AI-client config set against Runtime-primary MCP readiness.",
    "The report normalizes Claude project state, JSON/JSONC, TOML, workspace .mcp.json, and VS Code mcp.json shapes.",
    "",
  ].join("\n");
}

function defaultRequiredToolsPath(): string {
  return resolve(import.meta.dir, "../docs/operations/examples/runtime-public-tools.json");
}

function auditClient(
  spec: ReturnType<typeof defaultClientSpecs>[number],
  expectedUrl: string,
  requiredTools: readonly string[],
): ClientAuditResult {
  try {
    const exists = existsSync(spec.path);
    if (!exists) {
      return {
        availableServers: [],
        client: spec.client,
        exists: false,
        path: spec.path,
        serverName: spec.serverName,
        status: "blocked",
      };
    }

    const normalized = readClientConfigForSpec(spec);
    const readiness = assessCutoverReadiness({
      config: normalized.config,
      expectedUrl,
      requiredTools,
      serverName: spec.serverName,
    });
    const selectedEntry = normalized.config.mcpServers?.[spec.serverName];

    const authorizationSource = readiness.config.authorizationSource;

    return {
      availableServers: normalized.availableServers,
      client: spec.client,
      ...(selectedEntry
        ? {
            entry: {
              authorizationSource,
              ...(selectedEntry.bearerTokenEnvVar
                ? { bearerTokenEnvVar: selectedEntry.bearerTokenEnvVar }
                : {}),
              ...(selectedEntry.command ? { command: selectedEntry.command } : {}),
              hasAuthorizationHeader:
                authorizationSource !== "none",
              ...(selectedEntry.type ? { type: selectedEntry.type } : {}),
              ...(readiness.config.url ? { url: readiness.config.url } : {}),
            },
          }
        : {}),
      exists: true,
      path: spec.path,
      readiness,
      serverName: spec.serverName,
      status: readiness.status,
    };
  } catch (error) {
    return {
      availableServers: [],
      client: spec.client,
      error: errorMessage(error),
      exists: true,
      path: spec.path,
      serverName: spec.serverName,
      status: "error",
    };
  }
}

function main(): number {
  const options = parseArgs(process.argv.slice(2));
  if (options.has("help")) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  const expectedUrl = optionalSingle(options, "expected-url") ?? `http://${LOCAL_LOOPBACK_HOST}:43123${RUNTIME_MCP_PATH}`;
  const workspaceRoot =
    optionalSingle(options, "workspace-root") ??
    process.env.DATACORE_WORKSPACE_ROOT ??
    resolve(process.cwd(), "../..");
  const claudeProjectPath =
    optionalSingle(options, "claude-project-path") ??
    process.env.DATACORE_CLAUDE_PROJECT_PATH ??
    workspaceRoot;
  const requiredTools = readRequiredToolList(
    optionalSingle(options, "required-tools") ?? defaultRequiredToolsPath(),
  );
  const clients = defaultClientSpecs(workspaceRoot, claudeProjectPath).map((spec) =>
    auditClient(spec, expectedUrl, requiredTools),
  );

  const readyClients = clients.filter((client) => client.status === "ok").map((client) => client.client);
  const blockedClients = clients
    .filter((client) => client.status !== "ok")
    .map((client) => client.client);

  const report: AuditSetReport = {
    blockedClients,
    clients,
    expectedUrl,
    generatedAt: new Date().toISOString(),
    overallStatus: blockedClients.length === 0 ? "ok" : "blocked",
    readyClients,
    requiredTools,
  };

  const outputPath = optionalSingle(options, "output");
  if (outputPath) {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${prettyJson(report)}\n`, "utf8");
  }

  process.stdout.write(`${prettyJson(report)}\n`);
  return report.overallStatus === "ok" ? 0 : 2;
}

try {
  process.exitCode = main();
} catch (error) {
  const message = errorMessage(error);
  process.stderr.write(`${message}\n${usage()}\n`);
  process.exitCode = 1;
}
