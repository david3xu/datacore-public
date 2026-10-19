import type { ChatRuntimeState } from "../chat/chat-state";
import type { DatacoreClientConfig } from "../shared/config";
import { deriveMemoryStatus } from "./memory-status";
import type { RuntimeConnection } from "./runtime-connection";

// There is no published chat-response contract in this product version, so the
// client never fabricates an assistant answer. When a real chat-response
// surface ships, flip this to true and wire the live path. Typed as boolean so
// neither branch that reads it becomes unreachable.
export const CHAT_RESPONSE_CONTRACT_AVAILABLE: boolean = false;

function runtimeHeadline(connection: RuntimeConnection | undefined): string {
  if (connection === undefined) {
    return "Checking…";
  }
  switch (connection.kind) {
    case "not-configured":
      return "Not configured";
    case "invalid-url":
      return "Invalid URL";
    case "unreachable":
      return "Disconnected";
    case "reachable":
      return connection.readiness === "ready" ? "Ready" : "Degraded";
  }
}

function identityHeadline(
  config: DatacoreClientConfig,
  connection: RuntimeConnection | undefined,
): string {
  if (!config.tokenSet) {
    return "No token configured";
  }
  if (connection === undefined || connection.kind !== "reachable") {
    return "Token configured";
  }
  switch (connection.auth.kind) {
    case "resolved":
      return `Authenticated as ${connection.auth.agentId}`;
    case "unauthorized":
      return "Unauthorized";
    case "error":
      return "Identity check failed";
    case "no-token":
      return "No token configured";
  }
}

// Pure projection of config plus the latest probe into the header headlines.
// The agent id is the Runtime effective agent id (not a secret). The memory
// headline is honest: not supported when reachable, unavailable otherwise.
export function buildRuntimeHeaderState(
  config: DatacoreClientConfig,
  connection: RuntimeConnection | undefined,
): ChatRuntimeState {
  return {
    runtimeHeadline: runtimeHeadline(connection),
    projectLabel: config.project.length > 0 ? config.project : "Not configured",
    identityHeadline: identityHeadline(config, connection),
    memoryHeadline: deriveMemoryStatus(connection).headline,
  };
}
