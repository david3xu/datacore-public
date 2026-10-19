import { existsSync } from "node:fs";

import { isJsonObject } from "@datacore/runtime-contracts/json";
import { getServerMap, readJsonObject } from "./json-config";
import { expandHomePath as expandHome } from "@datacore/workspace-tooling/paths";
import { datacoreServerEntry } from "./server-entry";
import type { VerifyConfigOptions } from "./types";

export function verifyClaudeDesktopConfig(options: VerifyConfigOptions): void {
  const configPath = expandHome(options.configPath);
  if (!existsSync(configPath)) throw new Error(`Claude Desktop config not found: ${configPath}`);
  const payload = readJsonObject(configPath);
  const servers = getServerMap(payload);
  if (!servers) throw new Error("mcpServers is missing.");
  const server = servers[options.serverName];
  if (!isJsonObject(server)) {
    throw new Error(`mcpServers.${options.serverName} is missing.`);
  }
  const expectedCommand = datacoreServerEntry(options.bridgeScript).command;
  const command = server.command;
  if (command !== expectedCommand) {
    throw new Error(`mcpServers.${options.serverName}.command must point to ${expectedCommand}, got ${JSON.stringify(command)}.`);
  }
}
