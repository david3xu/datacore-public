#!/usr/bin/env bun

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { RUNTIME_HEALTH_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import { RUNTIME_MCP_PATH } from "@datacore/runtime-contracts/runtime-mcp";
import {
  allocateLoopbackPort,
  LOCAL_LOOPBACK_HOST,
} from "@datacore/workspace-tooling/loopback";

interface EnvFile {
  readonly values: ReadonlyMap<string, string>;
}

interface AgentRecord {
  readonly agent_id: string;
  readonly created_at: string;
  readonly revoked_at?: string;
  readonly scopes: readonly string[];
  readonly status: "ok";
  readonly token?: string;
}

interface BootstrapOutput {
  readonly runtime_url: string;
  readonly server_name: string;
  readonly scope: string;
  readonly project_root: string;
  readonly artifacts_dir: string;
  readonly mcp_config_path: string;
  readonly claude_code_agent: AgentRecord;
  readonly review_agent: AgentRecord;
}

interface Options {
  readonly outputPath: string;
  readonly projectRoot: string;
  readonly replaceExisting: boolean;
  readonly reviewAgentId: string;
  readonly runtimeUrl: string;
  readonly scope: "local" | "project" | "user";
  readonly serverName: string;
}

function parseArgs(argv: readonly string[]): Options {
  const values = new Map<string, string>();

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token?.startsWith("--")) {
      continue;
    }

    const normalized = token.slice(2);
    const [key, inline] = normalized.split("=", 2);
    if (inline !== undefined) {
      values.set(key, inline);
      continue;
    }

    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      values.set(key, next);
      index += 1;
      continue;
    }

    values.set(key, "true");
  }

  const scope = (values.get("scope") ?? "local").trim();
  if (scope !== "local" && scope !== "project" && scope !== "user") {
    throw new Error(`Unsupported --scope value "${scope}". Use local, project, or user.`);
  }

  return {
    outputPath: (values.get("output") ?? ".tmp/claude-code-bootstrap.json").trim(),
    projectRoot: process.cwd(),
    replaceExisting: values.get("replace-existing") === "true",
    reviewAgentId: (values.get("review-agent-id") ?? "review-agent").trim(),
    runtimeUrl: (values.get("runtime-url") ?? `http://${LOCAL_LOOPBACK_HOST}:43123${RUNTIME_MCP_PATH}`).trim(),
    scope,
    serverName: (values.get("server-name") ?? "datacore-runtime").trim(),
  };
}

function readEnvFile(path: string): EnvFile {
  const values = new Map<string, string>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line || line.startsWith("#")) {
      continue;
    }
    const delimiter = line.indexOf("=");
    if (delimiter === -1) {
      continue;
    }
    values.set(line.slice(0, delimiter), line.slice(delimiter + 1));
  }
  return { values };
}

function requiredEnv(env: EnvFile, key: string): string {
  const value = env.values.get(key)?.trim();
  if (!value) {
    throw new Error(`Missing required ${key} in .env.`);
  }
  return value;
}

function run(command: string[], options: {
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  readonly tolerateFailure?: boolean;
} = {}): string {
  const proc = Bun.spawnSync(command, {
    cwd: options.cwd,
    env: options.env,
    stderr: "pipe",
    stdout: "pipe",
  });
  const stdout = proc.stdout.toString("utf8");
  const stderr = proc.stderr.toString("utf8");

  if (proc.exitCode !== 0 && options.tolerateFailure !== true) {
    throw new Error(
      [
        `Command failed: ${command.join(" ")}`,
        stdout.trim(),
        stderr.trim(),
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  return stdout.trim() || stderr.trim();
}

function parseJson<T>(raw: string): T {
  return JSON.parse(raw) as T;
}

function createProxy(network: string, hostPort: number): void {
  run(["docker", "rm", "-f", "datacore-bootstrap-pg-proxy"], { tolerateFailure: true });
  run([
    "docker",
    "run",
    "-d",
    "--rm",
    "--name",
    "datacore-bootstrap-pg-proxy",
    "--network",
    network,
    "-p",
    `${LOCAL_LOOPBACK_HOST}:${hostPort}:5432`,
    "alpine/socat",
    "-d",
    "TCP-LISTEN:5432,fork,reuseaddr",
    "TCP:datacore-postgres:5432",
  ]);
}

function removeProxy(): void {
  run(["docker", "rm", "-f", "datacore-bootstrap-pg-proxy"], { tolerateFailure: true });
}

function bootstrapHealthCheck(runtimeUrl: string): void {
  const healthUrl = runtimeUrl.endsWith(RUNTIME_MCP_PATH)
    ? runtimeUrl.slice(0, -RUNTIME_MCP_PATH.length) + RUNTIME_HEALTH_PATH
    : runtimeUrl;
  run(["curl", "-fsS", healthUrl]);
}

function listAgents(env: Record<string, string>, cwd: string): readonly AgentRecord[] {
  const result = parseJson<{ readonly agents: readonly AgentRecord[] }>(
    run(["bun", "run", "src/index.ts", "agent-list"], { cwd, env }),
  );
  return result.agents;
}

function revokeAgentIfPresent(agentId: string, env: Record<string, string>, cwd: string): void {
  const agents = listAgents(env, cwd);
  const active = agents.find((agent) => agent.agent_id === agentId && !agent.revoked_at);
  if (!active) {
    return;
  }
  run(["bun", "run", "src/index.ts", "agent-revoke", `--agent-id=${agentId}`], { cwd, env });
}

function createAgent(agentId: string, scopes: readonly string[], env: Record<string, string>, cwd: string): AgentRecord {
  return parseJson<AgentRecord>(
    run(
      [
        "bun",
        "run",
        "src/index.ts",
        "agent-create",
        `--agent-id=${agentId}`,
        `--scopes=${scopes.join(",")}`,
      ],
      { cwd, env },
    ),
  );
}

function ensureClaudeServer(serverName: string, scope: Options["scope"], runtimeUrl: string, token: string): void {
  run(["claude", "mcp", "remove", serverName, "-s", scope], { tolerateFailure: true });
  run([
    "claude",
    "mcp",
    "add",
    "--scope",
    scope,
    "--transport",
    "http",
    serverName,
    runtimeUrl,
    "--header",
    `Authorization: Bearer ${token}`,
  ]);
}

function writeBootstrapArtifacts(
  options: Options,
  claudeCodeAgent: AgentRecord,
  reviewAgent: AgentRecord,
): BootstrapOutput {
  const artifactRoot = mkdtempSync(join(tmpdir(), "datacore-claude-bootstrap-"));
  const mcpConfigPath = join(artifactRoot, "claude-code-runtime-mcp.json");
  const payload = {
    mcpServers: {
      [options.serverName]: {
        type: "http",
        url: options.runtimeUrl,
        headers: {
          Authorization: `Bearer ${claudeCodeAgent.token}`,
        },
      },
    },
  };
  writeFileSync(mcpConfigPath, `${prettyJson(payload)}\n`, "utf8");

  const output: BootstrapOutput = {
    runtime_url: options.runtimeUrl,
    server_name: options.serverName,
    scope: options.scope,
    project_root: options.projectRoot,
    artifacts_dir: artifactRoot,
    mcp_config_path: mcpConfigPath,
    claude_code_agent: claudeCodeAgent,
    review_agent: reviewAgent,
  };

  mkdirSync(dirname(options.outputPath), { recursive: true });
  writeFileSync(options.outputPath, `${prettyJson(output)}\n`, "utf8");
  return output;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const envPath = join(options.projectRoot, ".env");
  const envFile = readEnvFile(envPath);
  const network = run([
    "docker",
    "inspect",
    "datacore-postgres",
    "--format",
    "{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{end}}",
  ]);

  bootstrapHealthCheck(options.runtimeUrl);

  const hostPort = await allocateLoopbackPort();
  createProxy(network, hostPort);

  try {
    const postgresPassword = requiredEnv(envFile, "POSTGRES_PASSWORD");
    const cliEnv = {
      ...process.env,
      DATACORE_DATABASE_URL: `postgres://datacore:${postgresPassword}@${LOCAL_LOOPBACK_HOST}:${hostPort}/datacore`,
    } as Record<string, string>;

    if (options.replaceExisting) {
      revokeAgentIfPresent("claude-code", cliEnv, options.projectRoot);
      revokeAgentIfPresent(options.reviewAgentId, cliEnv, options.projectRoot);
    }

    const claudeCodeAgent = createAgent(
      "claude-code",
      ["events:read", "events:write", "tasks:read", "tasks:write"],
      cliEnv,
      options.projectRoot,
    );
    const reviewAgent = createAgent(
      options.reviewAgentId,
      ["events:read", "tasks:read", "tasks:write"],
      cliEnv,
      options.projectRoot,
    );

    ensureClaudeServer(
      options.serverName,
      options.scope,
      options.runtimeUrl,
      claudeCodeAgent.token ?? "",
    );

    const output = writeBootstrapArtifacts(options, claudeCodeAgent, reviewAgent);
    process.stdout.write(`${prettyJson(output)}\n`);
  } finally {
    removeProxy();
  }
}

try {
  await main();
} catch (error) {
  const message = errorMessage(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
