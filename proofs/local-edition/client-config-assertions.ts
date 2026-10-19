import { existsSync } from "node:fs";
import { readJsonObject, type JsonObject } from "./common";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

export function assertClaudeDesktopConfig(configPath: string): void {
  const payload = readJsonObject(configPath);
  const servers = payload.mcpServers;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) throw new Error("Claude Desktop config missing mcpServers");
  const server = (servers as JsonObject).datacore;
  if (!server || typeof server !== "object" || Array.isArray(server)) throw new Error("Claude Desktop config missing datacore server");
  const command = (server as JsonObject).command;
  if (typeof command !== "string" || !command.endsWith("/support/claude-desktop-datacore-mcp.sh")) throw new Error("Claude Desktop command does not point to bundle bridge");
  if (!existsSync(command)) throw new Error(`Claude Desktop command does not exist: ${command}`);
}

export function assertClaudeCodeConfig(configPath: string, runtimePort: string, cwd: string): void {
  const config = readJsonObject(configPath);
  const projects = config.projects;
  if (!projects || typeof projects !== "object" || Array.isArray(projects)) throw new Error("Claude Code config missing projects");
  const project = (projects as JsonObject)[cwd];
  if (!project || typeof project !== "object" || Array.isArray(project)) throw new Error("Claude Code config missing current project");
  const servers = (project as JsonObject).mcpServers;
  const server = servers && typeof servers === "object" && !Array.isArray(servers) ? (servers as JsonObject).datacore : undefined;
  if (!server || typeof server !== "object" || Array.isArray(server)) throw new Error("Claude Code config missing datacore server");
  if ((server as JsonObject).type !== "http") throw new Error("Claude Code datacore server must be http");
  if ((server as JsonObject).url !== `http://${LOCAL_LOOPBACK_HOST}:${runtimePort}/mcp`) throw new Error("Claude Code datacore server URL mismatch");
  const headers = (server as JsonObject).headers;
  if (!headers || typeof headers !== "object" || Array.isArray(headers) || typeof (headers as JsonObject).Authorization !== "string" || !(headers as JsonObject).Authorization.toString().startsWith("Bearer ")) {
    throw new Error("Claude Code datacore server missing Authorization header");
  }
}
