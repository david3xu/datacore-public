import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { arrayOrEmpty } from "@datacore/workspace-tooling/json";
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COORDINATOR_EXECUTOR_CONFIG_ENV,
  PRESENCE_FILE_RELATIVE,
  type ExecutorProfile,
  type PresenceEntry,
  type ResolvedConfig,
} from './contracts';

interface JsonRpcResponse {
  readonly result?: { readonly structuredContent?: Record<string, unknown> };
  readonly error?: unknown;
}

export async function callMcpTool(
  config: ResolvedConfig,
  toolName: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.mcpTimeoutMs);
  try {
    const response = await fetch(config.runtimeMcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.bearerToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: toolName, arguments: args },
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`MCP ${toolName} HTTP ${response.status}`);
    }
    const payload = (await response.json()) as JsonRpcResponse;
    if (payload.error !== undefined) {
      throw new Error(`MCP ${toolName} error: ${JSON.stringify(payload.error)}`);
    }
    return payload.result?.structuredContent ?? {};
  } finally {
    clearTimeout(timeout);
  }
}

export function readPresenceFile(datacoreHome: string): readonly PresenceEntry[] {
  const path = join(datacoreHome, PRESENCE_FILE_RELATIVE);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { workers?: unknown };
    const workers = arrayOrEmpty(parsed.workers);
    return workers
      .map(readPresenceEntry)
      .filter((entry): entry is PresenceEntry => entry !== null);
  } catch {
    return [];
  }
}

function readPresenceEntry(entry: unknown): PresenceEntry | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return null;
  }
  const record = entry as Record<string, unknown>;
  const agentId = typeof record.agent_id === "string" ? record.agent_id.trim() : "";
  if (!agentId) {
    return null;
  }
  const lastHeartbeatAt = record.last_heartbeat_at;
  if (lastHeartbeatAt !== undefined && typeof lastHeartbeatAt !== "string") {
    return null;
  }
  const staleAfterSeconds = record.stale_after_seconds;
  if (
    staleAfterSeconds !== undefined &&
    (typeof staleAfterSeconds !== "number" ||
      !Number.isInteger(staleAfterSeconds) ||
      staleAfterSeconds <= 0)
  ) {
    return null;
  }
  const pid = record.pid;
  if (pid !== undefined && typeof pid !== "string") {
    return null;
  }
  return {
    agent_id: agentId,
    ...(lastHeartbeatAt !== undefined ? { last_heartbeat_at: lastHeartbeatAt } : {}),
    ...(pid !== undefined ? { pid } : {}),
    ...(staleAfterSeconds !== undefined ? { stale_after_seconds: staleAfterSeconds } : {}),
  };
}

export function readExecutorProfiles(coordinatorContainer: string): {
  readonly profiles: readonly ExecutorProfile[];
  readonly available: boolean;
  readonly detail: string;
} {
  const result = spawnSync(
    "docker",
    ["exec", coordinatorContainer, "sh", "-c", `cat "$${COORDINATOR_EXECUTOR_CONFIG_ENV}"`],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    return {
      profiles: [],
      available: false,
      detail: result.stderr.trim() || `docker exec into ${coordinatorContainer} failed`,
    };
  }
  try {
    const parsed = JSON.parse(result.stdout) as readonly ExecutorProfile[];
    if (!Array.isArray(parsed)) {
      return { profiles: [], available: false, detail: "executor config is not a JSON array" };
    }
    return { profiles: parsed, available: true, detail: "" };
  } catch (error) {
    return {
      profiles: [],
      available: false,
      detail: `failed to parse executor config: ${errorMessage(error)}`,
    };
  }
}
