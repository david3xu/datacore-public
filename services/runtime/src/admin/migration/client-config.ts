import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isJsonObject } from "@datacore/runtime-contracts/json";

type ConfigFormat =
  | "json"
  | "jsonc"
  | "toml"
  | "vscode-mcp-json"
  | "claude-project-json";

export interface ClientSpec {
  readonly client: string;
  readonly format: ConfigFormat;
  readonly path: string;
  readonly projectPath?: string;
  readonly serverName: string;
}

export interface NormalizedServerEntry {
  readonly args?: readonly string[];
  readonly bearerTokenEnvVar?: string;
  readonly command?: string;
  readonly envHeaders?: Record<string, string>;
  readonly headers?: Record<string, string>;
  readonly type?: string;
  readonly url?: string;
}

interface NormalizedConfig {
  readonly mcpServers?: Record<string, NormalizedServerEntry>;
}

interface ReadClientConfigResult {
  readonly availableServers: readonly string[];
  readonly config: NormalizedConfig;
}

function normalizeStringMap(value: unknown): Record<string, string> | undefined {
  if (!isJsonObject(value)) {
    return undefined;
  }

  const normalized = Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

export function stripJsonComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function normalizeServerEntry(value: unknown): NormalizedServerEntry | undefined {
  if (!isJsonObject(value)) return undefined;
  const entry = value;
  const args = Array.isArray(entry.args)
    ? entry.args.filter((argument): argument is string => typeof argument === "string")
    : undefined;
  const command = typeof entry.command === "string" ? entry.command : undefined;
  const url = typeof entry.url === "string" ? entry.url : undefined;
  const type =
    typeof entry.type === "string" ? entry.type : command ? "stdio" : url ? "http" : undefined;
  const headers = normalizeStringMap(entry.headers ?? entry.http_headers ?? entry.httpHeaders);
  const envHeaders = normalizeStringMap(
    entry.env_http_headers ?? entry.envHeaders ?? entry.envHttpHeaders,
  );
  const bearerTokenEnvVar =
    typeof entry.bearer_token_env_var === "string"
      ? entry.bearer_token_env_var
      : typeof entry.bearerTokenEnvVar === "string"
        ? entry.bearerTokenEnvVar
        : undefined;

  return {
    ...(args ? { args } : {}),
    ...(bearerTokenEnvVar ? { bearerTokenEnvVar } : {}),
    ...(command ? { command } : {}),
    ...(envHeaders ? { envHeaders } : {}),
    ...(headers ? { headers } : {}),
    ...(type ? { type } : {}),
    ...(url ? { url } : {}),
  };
}

function normalizeServerMap(value: unknown): Record<string, NormalizedServerEntry> {
  if (!isJsonObject(value)) return {};

  const normalized: Record<string, NormalizedServerEntry> = {};
  for (const [serverName, entry] of Object.entries(value)) {
    const normalizedEntry = normalizeServerEntry(entry);
    if (normalizedEntry) {
      normalized[serverName] = normalizedEntry;
    }
  }
  return normalized;
}

function asConfigObject(value: unknown): Record<string, unknown> {
  return isJsonObject(value) ? value : {};
}

export function parseJsonConfigObject(text: string): Record<string, unknown> {
  return asConfigObject(JSON.parse(text));
}

export function readClientConfigForSpec(spec: ClientSpec): ReadClientConfigResult {
  const raw = readFileSync(spec.path, "utf8");

  switch (spec.format) {
    case "json": {
      const parsed = parseJsonConfigObject(raw);
      const servers = normalizeServerMap(parsed.mcpServers);
      return {
        availableServers: Object.keys(servers),
        config: {
          mcpServers: servers,
        },
      };
    }
    case "jsonc": {
      const parsed = parseJsonConfigObject(stripJsonComments(raw));
      const servers = normalizeServerMap(parsed.mcpServers);
      return {
        availableServers: Object.keys(servers),
        config: {
          mcpServers: servers,
        },
      };
    }
    case "toml": {
      const parsed = asConfigObject(Bun.TOML.parse(raw));
      const servers = normalizeServerMap(parsed.mcp_servers ?? parsed.mcpServers);
      return {
        availableServers: Object.keys(servers),
        config: {
          mcpServers: servers,
        },
      };
    }
    case "vscode-mcp-json": {
      const parsed = parseJsonConfigObject(stripJsonComments(raw));
      const servers = normalizeServerMap(parsed.mcpServers ?? parsed.servers);
      return {
        availableServers: Object.keys(servers),
        config: {
          mcpServers: servers,
        },
      };
    }
    case "claude-project-json": {
      const parsed = parseJsonConfigObject(raw);
      const projects = isJsonObject(parsed.projects) ? parsed.projects : {};
      const project = spec.projectPath ? asConfigObject(projects[spec.projectPath]) : {};
      const servers = normalizeServerMap(project.mcpServers);
      return {
        availableServers: Object.keys(servers),
        config: {
          mcpServers: servers,
        },
      };
    }
  }
}

export function defaultClientSpecs(
  workspaceRoot: string,
  claudeProjectPath: string = workspaceRoot,
): readonly ClientSpec[] {
  const home = homedir();
  return [
    {
      client: "claude_code",
      format: "json",
      path: join(workspaceRoot, ".mcp.json"),
      serverName: "datacore",
    },
    {
      client: "claude_project",
      format: "claude-project-json",
      path: join(home, ".claude.json"),
      projectPath: claudeProjectPath,
      serverName: "datacore",
    },
    {
      client: "codex",
      format: "toml",
      path: join(home, ".codex/config.toml"),
      serverName: "datacore",
    },
    {
      client: "codex_project",
      format: "toml",
      path: join(workspaceRoot, ".codex/config.toml"),
      serverName: "datacore",
    },
    {
      client: "copilot",
      format: "jsonc",
      path: join(home, ".copilot/mcp-config.json"),
      serverName: "datacore",
    },
    {
      client: "gemini",
      format: "json",
      path: join(home, ".gemini/settings.json"),
      serverName: "datacore",
    },
    {
      client: "cursor",
      format: "json",
      path: join(home, ".cursor/mcp.json"),
      serverName: "datacore",
    },
    {
      client: "vscode_workspace",
      format: "vscode-mcp-json",
      path: join(workspaceRoot, ".vscode/mcp.json"),
      serverName: "datacore",
    },
  ];
}
