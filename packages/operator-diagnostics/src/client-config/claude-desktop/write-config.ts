import { getServerMap, readExistingConfig } from "./json-config";
import { expandHomePath as expandHome } from "@datacore/workspace-tooling/paths";
import { datacoreServerEntry } from "./server-entry";
import { writeJson } from "../../json.ts";
import type { WriteConfigOptions } from "./types";

export function writeClaudeDesktopConfig(options: WriteConfigOptions): void {
  const outputPath = expandHome(options.outputPath);
  const payload = readExistingConfig(outputPath, options.applyMode);
  payload.mcpServers = {
    ...(getServerMap(payload) ?? {}),
    [options.serverName]: datacoreServerEntry(options.bridgeScript),
  };
  writeJson(outputPath, payload);
}
