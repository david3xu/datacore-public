// Typed view of the generated Local Edition bundle environment.
import { join } from "node:path";

import { parseEnvFile, stripSurroundingShellQuotes } from "@datacore/workspace-tooling/env-file";

function requireEnv(values: Record<string, string>, key: keyof InstallEnv): string {
  const value = values[key]?.trim();
  if (!value) throw new Error(`Missing ${key} in bundle .env.`);
  return value;
}

export interface InstallEnv {
  readonly DATACORE_HOME: string;
  readonly DATACORE_HTTP_PORT: string;
  readonly COORDINATOR_HTTP_PORT: string;
  readonly GATEWAY_HTTP_PORT: string;
  readonly PROVIDER_STUB_PORT: string;
  readonly DATACORE_WORKER_BRIDGE_PORT: string;
  readonly DATACORE_WORKER_BRIDGE_TOKEN: string;
  readonly DATACORE_COORDINATOR_AGENT_ID: string;
  readonly DATACORE_LOCAL_WORKER_AGENT_ID: string;
  readonly DATACORE_GATEWAY_AGENT_ID: string;
  readonly DATACORE_GATEWAY_CALLER_AGENT_ID: string;
  readonly DATACORE_CLAUDE_DESKTOP_AGENT_ID: string;
  readonly DATACORE_CLAUDE_CODE_AGENT_ID: string;
  /** "1" opts into the optional Azure-backed LiteLLM profile. */
  readonly DATACORE_LOCAL_ENABLE_LITELLM: string;
  readonly PROVIDER_STUB_API_KEY: string;
  readonly DATACORE_WORKER_PROJECT_WORKSPACES: string;
}

export function readInstallEnv(bundleDir: string): InstallEnv {
  const values = parseEnvFile(join(bundleDir, ".env"));
  return {
    DATACORE_HOME: requireEnv(values, "DATACORE_HOME"),
    DATACORE_HTTP_PORT: requireEnv(values, "DATACORE_HTTP_PORT"),
    COORDINATOR_HTTP_PORT: requireEnv(values, "COORDINATOR_HTTP_PORT"),
    GATEWAY_HTTP_PORT: requireEnv(values, "GATEWAY_HTTP_PORT"),
    PROVIDER_STUB_PORT: requireEnv(values, "PROVIDER_STUB_PORT"),
    DATACORE_WORKER_BRIDGE_PORT: requireEnv(values, "DATACORE_WORKER_BRIDGE_PORT"),
    DATACORE_WORKER_BRIDGE_TOKEN: requireEnv(values, "DATACORE_WORKER_BRIDGE_TOKEN"),
    DATACORE_COORDINATOR_AGENT_ID: requireEnv(values, "DATACORE_COORDINATOR_AGENT_ID"),
    DATACORE_LOCAL_WORKER_AGENT_ID: requireEnv(values, "DATACORE_LOCAL_WORKER_AGENT_ID"),
    DATACORE_GATEWAY_AGENT_ID: requireEnv(values, "DATACORE_GATEWAY_AGENT_ID"),
    DATACORE_GATEWAY_CALLER_AGENT_ID: requireEnv(values, "DATACORE_GATEWAY_CALLER_AGENT_ID"),
    DATACORE_CLAUDE_DESKTOP_AGENT_ID: requireEnv(values, "DATACORE_CLAUDE_DESKTOP_AGENT_ID"),
    DATACORE_CLAUDE_CODE_AGENT_ID: requireEnv(values, "DATACORE_CLAUDE_CODE_AGENT_ID"),
    DATACORE_LOCAL_ENABLE_LITELLM: (values.DATACORE_LOCAL_ENABLE_LITELLM ?? "").trim(),
    PROVIDER_STUB_API_KEY: requireEnv(values, "PROVIDER_STUB_API_KEY"),
    DATACORE_WORKER_PROJECT_WORKSPACES: stripSurroundingShellQuotes((values.DATACORE_WORKER_PROJECT_WORKSPACES ?? "").trim()),
  };
}
