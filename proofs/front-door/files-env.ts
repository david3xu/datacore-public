import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import type { CliArgs } from "./common";
import { required } from "./common";

export function updateEnvContent(content: string, replacements: Record<string, string>): string {
  const lines = content.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const seen = new Set<string>();
  const updated = lines.map((line) => {
    for (const [key, value] of Object.entries(replacements)) {
      if (line.startsWith(`${key}=`)) {
        seen.add(key);
        return `${key}=${value}`;
      }
    }
    return line;
  });
  for (const [key, value] of Object.entries(replacements)) {
    if (!seen.has(key)) updated.push(`${key}=${value}`);
  }
  return `${updated.join("\n")}\n`;
}

export function prepareEnvFile(path: string, values: CliArgs, proofProject = ""): void {
  const replacements: Record<string, string> = {
    DATACORE_HTTP_PORT: required(values, "runtime-port"),
    COORDINATOR_HTTP_PORT: required(values, "coordinator-port"),
    GATEWAY_HTTP_PORT: required(values, "gateway-port"),
    PROVIDER_STUB_PORT: required(values, "provider-port"),
    DATACORE_WORKER_BRIDGE_PORT: required(values, "worker-bridge-port"),
    DATACORE_RUNTIME_IMAGE: "",
    DATACORE_RUNTIME_SOURCE_DIR: "services/runtime",
    DATACORE_COORDINATOR_BUILD_CONTEXT: ".",
    DATACORE_GATEWAY_BUILD_CONTEXT: ".",
  };
  if (proofProject.trim()) replacements.DATACORE_COORDINATOR_PROJECT_SCOPE = proofProject.trim();
  writeFileSync(path, updateEnvContent(readFileSync(path, "utf8"), replacements), "utf8");
}

export interface PrepareProofEnvironmentOptions {
  readonly artifactDir: string;
  readonly envPath: string;
  readonly envTemplatePath: string;
  readonly ports: readonly number[];
  readonly proofProject?: string;
}

export function prepareProofEnvironment(options: PrepareProofEnvironmentOptions): void {
  if (options.ports.length !== 5) throw new Error("prepareProofEnvironment requires exactly 5 ports");
  mkdirSync(options.artifactDir, { recursive: true });
  if (!existsSync(options.envPath)) copyFileSync(options.envTemplatePath, options.envPath);

  const [runtimePort, coordinatorPort, gatewayPort, providerPort, workerBridgePort] = options.ports;
  prepareEnvFile(options.envPath, {
    "runtime-port": String(runtimePort),
    "coordinator-port": String(coordinatorPort),
    "gateway-port": String(gatewayPort),
    "provider-port": String(providerPort),
    "worker-bridge-port": String(workerBridgePort),
  }, options.proofProject ?? "");
}
