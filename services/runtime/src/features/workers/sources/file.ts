// Decode file-backed worker registry and presence snapshots.
import { readFileSync } from "node:fs";

import { readOptionalString, readOptionalStringArray } from "@datacore/lifecycle-vocabulary";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";

import type { PresenceWorker, RegistryWorker, WorkerSourceStatus } from "../types.js";

export const DEFAULT_PRESENCE_CONTRACT = "launcher_session_heartbeat_v1";

interface RawRegistryWorker {
  readonly agent_id?: unknown;
  readonly cli?: unknown;
  readonly model_alias?: unknown;
  readonly phases?: unknown;
}

interface RawPresenceWorker {
  readonly agent_id?: unknown;
  readonly cli?: unknown;
  readonly last_heartbeat_at?: unknown;
  readonly launcher?: unknown;
  readonly live_session_started_at?: unknown;
  readonly model_alias?: unknown;
  readonly stale_after_seconds?: unknown;
}

interface LoadedSource<T> {
  readonly error?: string;
  readonly items: readonly T[];
  readonly path: string;
  readonly status: WorkerSourceStatus;
}

function normalizeIsoTimestamp(value: string): string | undefined {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? undefined : new Date(timestamp).toISOString();
}

function readHeartbeatDates(
  value: unknown,
): Pick<PresenceWorker, "invalidHeartbeatAt" | "lastHeartbeatAt"> {
  const normalized = readOptionalString(value);
  if (!normalized) {
    return { invalidHeartbeatAt: undefined, lastHeartbeatAt: undefined };
  }

  const lastHeartbeatAt = normalizeIsoTimestamp(normalized);
  if (lastHeartbeatAt === undefined) {
    return { invalidHeartbeatAt: normalized, lastHeartbeatAt: undefined };
  }

  return {
    invalidHeartbeatAt: undefined,
    lastHeartbeatAt,
  };
}

function readIsoDate(value: unknown): string | undefined {
  const normalized = readOptionalString(value);
  return normalized ? normalizeIsoTimestamp(normalized) : undefined;
}

export function readOptionalPositiveInteger(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

export function normalizeRegistryWorker(value: unknown): RegistryWorker | undefined {
  if (!isPlainObject(value)) {
    return undefined;
  }

  const rawValue = value as RawRegistryWorker;
  const agentId = readOptionalString(rawValue.agent_id);
  if (!agentId) {
    return undefined;
  }

  return {
    agentId,
    cli: readOptionalString(rawValue.cli),
    modelAlias: readOptionalString(rawValue.model_alias),
    phases: readOptionalStringArray(rawValue.phases),
  };
}

export function normalizePresenceWorker(value: unknown): PresenceWorker | undefined {
  if (!isPlainObject(value)) {
    return undefined;
  }

  const rawValue = value as RawPresenceWorker;
  const agentId = readOptionalString(rawValue.agent_id);
  if (!agentId) {
    return undefined;
  }

  return {
    agentId,
    cli: readOptionalString(rawValue.cli),
    ...readHeartbeatDates(rawValue.last_heartbeat_at),
    launcher: readOptionalString(rawValue.launcher),
    liveSessionStartedAt: readIsoDate(rawValue.live_session_started_at),
    modelAlias: readOptionalString(rawValue.model_alias),
    staleAfterSeconds: readOptionalPositiveInteger(rawValue.stale_after_seconds),
  };
}

export function readWorkersArray<T>(
  value: unknown,
  normalizer: (entry: unknown) => T | undefined,
): readonly T[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const items: T[] = [];
  for (const entry of value) {
    const normalized = normalizer(entry);
    if (normalized) {
      items.push(normalized);
    }
  }

  return items;
}

function loadJsonFile(
  path: string,
): {
  readonly error?: string;
  readonly payload?: Record<string, unknown>;
  readonly path: string;
  readonly status: WorkerSourceStatus;
} {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!isPlainObject(parsed)) {
      return {
        error: "Root payload must be a JSON object.",
        path,
        status: "invalid",
      };
    }

    return {
      path,
      payload: parsed,
      status: "loaded",
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        path,
        status: "missing",
      };
    }

    const message = errorMessageOrFallback(error, "Unknown JSON read failure.");
    return {
      error: message,
      path,
      status: "invalid",
    };
  }
}

export function loadRegistry(path: string): {
  readonly error?: string;
  readonly items: readonly RegistryWorker[];
  readonly path: string;
  readonly status: WorkerSourceStatus;
} {
  const file = loadJsonFile(path);
  if (file.status !== "loaded") {
    return {
      error: file.error,
      items: [],
      path: file.path,
      status: file.status,
    } satisfies LoadedSource<RegistryWorker>;
  }

  return {
    items: readWorkersArray(file.payload?.workers, normalizeRegistryWorker),
    path: file.path,
    status: "loaded",
  } satisfies LoadedSource<RegistryWorker>;
}

export function loadPresence(path: string): {
  readonly contract: string;
  readonly error?: string;
  readonly items: readonly PresenceWorker[];
  readonly path: string;
  readonly status: WorkerSourceStatus;
} {
  const file = loadJsonFile(path);
  if (file.status !== "loaded") {
    return {
      contract: DEFAULT_PRESENCE_CONTRACT,
      error: file.error,
      items: [],
      path: file.path,
      status: file.status,
    } satisfies LoadedSource<PresenceWorker> & { readonly contract: string };
  }

  return {
    contract: readOptionalString(file.payload?.contract) ?? DEFAULT_PRESENCE_CONTRACT,
    items: readWorkersArray(file.payload?.workers, normalizePresenceWorker),
    path: file.path,
    status: "loaded",
  } satisfies LoadedSource<PresenceWorker> & { readonly contract: string };
}
