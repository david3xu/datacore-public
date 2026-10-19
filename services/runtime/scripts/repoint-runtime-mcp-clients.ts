#!/usr/bin/env bun

import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { RUNTIME_MCP_PATH } from "@datacore/runtime-contracts/runtime-mcp";

import {
  defaultClientSpecs,
  parseJsonConfigObject,
  stripJsonComments,
  type ClientSpec,
} from "../src/admin/migration/client-config.js";
import { optionalSingle, parseArgs } from "./shared/args.js";

interface Options {
  readonly apply: boolean;
  readonly backupDir: string;
  readonly claudeProjectPath: string;
  readonly clients: readonly string[];
  readonly outputPath?: string;
  readonly runtimeUrl: string;
  readonly serverName: string;
  readonly token: string;
  readonly tokenEnvVar: string;
  readonly workspaceRoot: string;
}

interface ClientWriteResult {
  readonly backupPath?: string;
  readonly changed: boolean;
  readonly client: string;
  readonly existsBefore: boolean;
  readonly path: string;
  readonly status: "ok" | "skipped";
}

function usage(): string {
  return [
    "Usage: bun run scripts/repoint-runtime-mcp-clients.ts -- [--apply] [--client=<name> ...] [--runtime-url=<runtime-mcp-url>]",
    "  [--token=<bearer-token> | --token-env-var=<env-var>] [--workspace-root=<path>] [--claude-project-path=<path>]",
    "  [--server-name=datacore] [--backup-dir=<path>] [--output=<report.json>]",
    "",
    "Dry-run by default. Pass --apply to update the selected local AI-client configs in place.",
    "",
  ].join("\n");
}

function requiredToken(options: Map<string, string[]>, envVar: string): string {
  const direct = optionalSingle(options, "token");
  if (direct) {
    return direct;
  }

  const fromEnv = process.env[envVar]?.trim();
  if (fromEnv) {
    return fromEnv;
  }

  throw new Error(`Missing bearer token. Provide --token or set ${envVar}.`);
}

function parseOptions(argv: readonly string[]): Options {
  const options = parseArgs(argv);
  if (options.has("help")) {
    process.stdout.write(`${usage()}\n`);
    process.exit(0);
  }

  const workspaceRoot =
    optionalSingle(options, "workspace-root") ??
    process.env.DATACORE_WORKSPACE_ROOT ??
    resolve(process.cwd(), "../..");
  const claudeProjectPath =
    optionalSingle(options, "claude-project-path") ??
    process.env.DATACORE_CLAUDE_PROJECT_PATH ??
    workspaceRoot;
  const tokenEnvVar =
    optionalSingle(options, "token-env-var") ?? process.env.DATACORE_MCP_TOKEN_ENV_VAR ?? "DATACORE_MCP_BEARER_TOKEN";
  const token = requiredToken(options, tokenEnvVar);

  return {
    apply: options.has("apply"),
    backupDir:
      optionalSingle(options, "backup-dir") ??
      resolve(process.cwd(), "../../.tmp/repoint-runtime-mcp-clients"),
    claudeProjectPath,
    clients: options.get("client") ?? [],
    outputPath: optionalSingle(options, "output"),
    runtimeUrl:
      optionalSingle(options, "runtime-url") ??
      process.env.DATACORE_CUTOVER_EXPECTED_URL ??
      `http://${LOCAL_LOOPBACK_HOST}:43123${RUNTIME_MCP_PATH}`,
    serverName: optionalSingle(options, "server-name") ?? "datacore",
    token,
    tokenEnvVar,
    workspaceRoot,
  };
}

function ensureParent(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
}

function backupFile(path: string, backupRoot: string): string | undefined {
  if (!existsSync(path)) {
    return undefined;
  }

  const relativePath = path.replace(/^\/+/, "");
  const backupPath = join(backupRoot, relativePath);
  ensureParent(backupPath);
  copyFileSync(path, backupPath);
  return backupPath;
}

function writeJson(path: string, payload: unknown): void {
  ensureParent(path);
  writeFileSync(path, `${prettyJson(payload)}\n`, "utf8");
}

function readJsonObjectOrDefault(
  path: string,
  format: "json" | "jsonc" = "json",
): Record<string, unknown> {
  if (!existsSync(path)) {
    return {};
  }
  const content = readFileSync(path, "utf8");
  return parseJsonConfigObject(format === "jsonc" ? stripJsonComments(content) : content);
}

function runtimeServerEntry(runtimeUrl: string, token: string): Record<string, unknown> {
  return {
    type: "http",
    url: runtimeUrl,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  };
}

function upsertJsonMcpServer(
  path: string,
  serverName: string,
  runtimeUrl: string,
  token: string,
  reader: (path: string) => Record<string, unknown>,
): void {
  const payload = reader(path);
  const servers = isJsonObject(payload.mcpServers) ? { ...payload.mcpServers } : {};
  servers[serverName] = runtimeServerEntry(runtimeUrl, token);
  payload.mcpServers = servers;
  writeJson(path, payload);
}

function upsertClaudeProjectConfig(
  path: string,
  projectPath: string,
  serverName: string,
  runtimeUrl: string,
  token: string,
): void {
  const payload = readJsonObjectOrDefault(path);
  const projects = isJsonObject(payload.projects) ? { ...payload.projects } : {};
  const project = projects[projectPath];
  const currentProject = isJsonObject(project) ? { ...project } : {};
  const mcpServers = isJsonObject(currentProject.mcpServers)
    ? { ...currentProject.mcpServers }
    : {};
  mcpServers[serverName] = runtimeServerEntry(runtimeUrl, token);
  currentProject.mcpServers = mcpServers;
  projects[projectPath] = currentProject;
  payload.projects = projects;
  writeJson(path, payload);
}

function upsertVsCodeWorkspaceConfig(
  path: string,
  serverName: string,
  runtimeUrl: string,
  token: string,
): void {
  const payload = readJsonObjectOrDefault(path, "jsonc");
  const servers = isJsonObject(payload.servers) ? { ...payload.servers } : {};
  servers[serverName] = runtimeServerEntry(runtimeUrl, token);
  payload.servers = servers;
  writeJson(path, payload);
}

function replaceCodexBaseTable(
  content: string,
  serverName: string,
  runtimeUrl: string,
  token: string,
): string {
  const lines = content.split("\n");
  const kept: string[] = [];
  let skipping = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === `[mcp_servers.${serverName}]`) {
      skipping = true;
      continue;
    }

    if (skipping && trimmed.startsWith("[") && trimmed.endsWith("]")) {
      skipping = false;
    }

    if (!skipping) {
      kept.push(line);
    }
  }

  const block = [
    `[mcp_servers.${serverName}]`,
    `url = ${JSON.stringify(runtimeUrl)}`,
    `http_headers = { Authorization = ${JSON.stringify(`Bearer ${token}`)} }`,
  ].join("\n");
  const markerPatterns = [
    new RegExp(`^\\[mcp_servers\\.${serverName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.tools\\.`),
    /^\[notice(\.|\])/,
  ];

  const insertionIndex = kept.findIndex((line) =>
    markerPatterns.some((pattern) => pattern.test(line.trim())),
  );
  if (insertionIndex === -1) {
    const prefix = kept.join("\n").trimEnd();
    return `${prefix}${prefix.length > 0 ? "\n\n" : ""}${block}\n`;
  }

  const before = kept.slice(0, insertionIndex).join("\n").trimEnd();
  const after = kept.slice(insertionIndex).join("\n").trimStart();
  return `${before}${before.length > 0 ? "\n\n" : ""}${block}\n\n${after}\n`;
}

function upsertCodexConfig(
  path: string,
  serverName: string,
  runtimeUrl: string,
  token: string,
): void {
  const content = existsSync(path) ? readFileSync(path, "utf8") : "";
  ensureParent(path);
  writeFileSync(path, replaceCodexBaseTable(content, serverName, runtimeUrl, token), "utf8");
}

function writeClientConfig(spec: ClientSpec, options: Options): void {
  switch (spec.client) {
    case "claude_code":
    case "cursor":
    case "gemini":
      upsertJsonMcpServer(
        spec.path,
        spec.serverName,
        options.runtimeUrl,
        options.token,
        readJsonObjectOrDefault,
      );
      return;
    case "copilot":
      upsertJsonMcpServer(
        spec.path,
        spec.serverName,
        options.runtimeUrl,
        options.token,
        (path) => readJsonObjectOrDefault(path, "jsonc"),
      );
      return;
    case "claude_project":
      upsertClaudeProjectConfig(
        spec.path,
        spec.projectPath ?? options.claudeProjectPath,
        spec.serverName,
        options.runtimeUrl,
        options.token,
      );
      return;
    case "vscode_workspace":
      upsertVsCodeWorkspaceConfig(spec.path, spec.serverName, options.runtimeUrl, options.token);
      return;
    case "codex":
    case "codex_project":
      upsertCodexConfig(spec.path, spec.serverName, options.runtimeUrl, options.token);
      return;
    default:
      throw new Error(`Unsupported client "${spec.client}".`);
  }
}

function selectedSpecs(options: Options): readonly ClientSpec[] {
  const defaults = defaultClientSpecs(options.workspaceRoot, options.claudeProjectPath);
  const supported = new Map(defaults.map((spec) => [spec.client, spec]));

  if (options.clients.length === 0) {
    return defaults;
  }

  return options.clients.map((client) => {
    const spec = supported.get(client);
    if (!spec) {
      throw new Error(`Unknown --client value "${client}".`);
    }
    return spec;
  });
}

function maybeWriteOutput(path: string | undefined, payload: unknown): void {
  if (!path) {
    return;
  }

  ensureParent(path);
  writeFileSync(path, `${prettyJson(payload)}\n`, "utf8");
}

function main(): number {
  const options = parseOptions(process.argv.slice(2));
  const clients = selectedSpecs(options);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupRoot = resolve(options.backupDir, timestamp);
  const results: ClientWriteResult[] = [];

  for (const spec of clients) {
    const existsBefore = existsSync(spec.path);
    const backupPath = options.apply ? backupFile(spec.path, backupRoot) : undefined;

    if (options.apply) {
      writeClientConfig(spec, options);
    }

    results.push({
      ...(backupPath ? { backupPath } : {}),
      changed: options.apply,
      client: spec.client,
      existsBefore,
      path: spec.path,
      status: "ok",
    });
  }

  const payload = {
    apply: options.apply,
    backupRoot: options.apply ? backupRoot : undefined,
    claudeProjectPath: options.claudeProjectPath,
    generatedAt: new Date().toISOString(),
    homeDir: homedir(),
    results,
    runtimeUrl: options.runtimeUrl,
    serverName: options.serverName,
    tokenEnvVar: options.tokenEnvVar,
    workspaceRoot: options.workspaceRoot,
  };

  maybeWriteOutput(options.outputPath, payload);
  process.stdout.write(`${prettyJson(payload)}\n`);
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  const message = errorMessage(error);
  process.stderr.write(`${message}\n${usage()}\n`);
  process.exitCode = 1;
}
