#!/usr/bin/env bun
import { arrayOrEmpty, prettyJson } from "@datacore/workspace-tooling/json";
import { formatIsoTimestampSeconds } from "@datacore/workspace-tooling/time";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  DEFAULT_PRESENCE_STALE_AFTER_SECONDS,
  PRESENCE_CONTRACT,
} from "./local-runtime-state";

export { PRESENCE_CONTRACT };
export const DEFAULT_STALE_AFTER_SECONDS = DEFAULT_PRESENCE_STALE_AFTER_SECONDS;

export interface WorkerPresenceEntry {
  readonly agent_id: string;
  readonly cli?: string;
  readonly launcher?: string;
  readonly last_heartbeat_at?: string;
  readonly live_session_started_at?: string;
  readonly model_alias?: string;
  readonly pid?: string;
  readonly stale_after_seconds?: number;
  readonly [key: string]: unknown;
}

export interface WorkerPresencePayload {
  contract: string;
  updated_at?: string;
  workers: WorkerPresenceEntry[];
  readonly [key: string]: unknown;
}

export function utcNow(): string {
  return formatIsoTimestampSeconds(new Date());
}

function defaultPayload(): WorkerPresencePayload {
  return { contract: PRESENCE_CONTRACT, workers: [] };
}

export function loadPayload(path: string): WorkerPresencePayload {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return defaultPayload();
    }

    const payload = parsed as Partial<WorkerPresencePayload> & Record<string, unknown>;
    const workers = arrayOrEmpty(payload.workers) as WorkerPresenceEntry[];
    return {
      ...payload,
      contract: PRESENCE_CONTRACT,
      workers: normalizeWorkers({ workers }),
    };
  } catch {
    return defaultPayload();
  }
}

let writeSequence = 0;

/**
 * Temp path for one write. It must be unique per writer: every worker heartbeats
 * through its own process and the bridge advertises launcher presence for the whole
 * fleet, so several updaters write this file at once. A shared `<path>.tmp` lets one
 * writer truncate and refill the file another is still writing, and the rename then
 * publishes whatever bytes happened to be there -- readers see a JSON string cut in
 * half. Unique names mean each writer only ever renames its own complete file.
 */
export function presenceTmpPath(path: string): string {
  writeSequence += 1;
  return `${path}.${process.pid}.${writeSequence}.tmp`;
}

export function writePayload(path: string, payload: WorkerPresencePayload): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmpPath = presenceTmpPath(path);
  try {
    writeFileSync(tmpPath, `${prettyJson(payload)}\n`, "utf8");
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, path);
  } catch (error) {
    rmSync(tmpPath, { force: true });
    throw error;
  }
}

export function normalizeWorkers(payload: Pick<WorkerPresencePayload, "workers">): WorkerPresenceEntry[] {
  const workers: WorkerPresenceEntry[] = [];
  for (const entry of payload.workers || []) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const agentId = String((entry as Record<string, unknown>).agent_id || "").trim();
    if (!agentId) {
      continue;
    }
    const worker = entry as Record<string, unknown>;
    workers.push({
      agent_id: agentId,
      ...(typeof worker.cli === "string" ? { cli: worker.cli } : {}),
      ...(typeof worker.last_heartbeat_at === "string" ? { last_heartbeat_at: worker.last_heartbeat_at } : {}),
      ...(typeof worker.launcher === "string" ? { launcher: worker.launcher } : {}),
      ...(typeof worker.live_session_started_at === "string" ? { live_session_started_at: worker.live_session_started_at } : {}),
      ...(typeof worker.model_alias === "string" ? { model_alias: worker.model_alias } : {}),
      ...(typeof worker.pid === "string" ? { pid: worker.pid } : {}),
      ...(typeof worker.stale_after_seconds === "number"
        && Number.isInteger(worker.stale_after_seconds)
        && worker.stale_after_seconds > 0
        ? { stale_after_seconds: worker.stale_after_seconds }
        : {}),
    });
  }
  return workers;
}

function pruneStaleWorkers(workers: readonly WorkerPresenceEntry[], now: string): WorkerPresenceEntry[] {
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) {
    return [...workers];
  }
  return workers.filter((worker) => {
    if (!worker.last_heartbeat_at || !worker.stale_after_seconds) {
      return true;
    }
    const heartbeatMs = Date.parse(worker.last_heartbeat_at);
    if (!Number.isFinite(heartbeatMs)) {
      return false;
    }
    const ageSeconds = Math.round((nowMs - heartbeatMs) / 1000);
    return ageSeconds >= 0 && ageSeconds < worker.stale_after_seconds;
  });
}

function sortWorkers(workers: readonly WorkerPresenceEntry[]): WorkerPresenceEntry[] {
  return [...workers].sort((left, right) => left.agent_id.localeCompare(right.agent_id));
}

export function normalizeStaleAfterSeconds(value: string | number | undefined): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_STALE_AFTER_SECONDS;
}

export function upsertWorker(path: string, agentId: string, launcher: string, cli: string, modelAlias: string, pid: string, now = utcNow(), staleAfterSeconds = DEFAULT_STALE_AFTER_SECONDS): void {
  const payload = loadPayload(path);
  const workers = normalizeWorkers(payload);
  const nextWorkers = pruneStaleWorkers(
    workers.filter((worker) => String(worker.agent_id || "").trim() !== agentId),
    now,
  );
  nextWorkers.push({
    agent_id: agentId,
    cli,
    last_heartbeat_at: now,
    launcher,
    live_session_started_at: now,
    model_alias: modelAlias,
    pid,
    stale_after_seconds: normalizeStaleAfterSeconds(staleAfterSeconds),
  });
  writePayload(path, {
    ...payload,
    contract: PRESENCE_CONTRACT,
    updated_at: now,
    workers: sortWorkers(nextWorkers),
  });
}

export function heartbeatWorker(path: string, agentId: string, pid: string, now = utcNow(), staleAfterSeconds = DEFAULT_STALE_AFTER_SECONDS): void {
  const payload = loadPayload(path);
  const workers = normalizeWorkers(payload);
  const nextWorkers = pruneStaleWorkers(workers.map((worker) => {
    if (String(worker.agent_id || "").trim() !== agentId) {
      return worker;
    }
    const workerPid = String(worker.pid || "").trim();
    if (pid && workerPid && workerPid !== pid) {
      return worker;
    }
    return {
      ...worker,
      last_heartbeat_at: now,
      stale_after_seconds: normalizeStaleAfterSeconds(worker.stale_after_seconds ?? staleAfterSeconds),
    };
  }), now);
  writePayload(path, {
    ...payload,
    contract: PRESENCE_CONTRACT,
    updated_at: now,
    workers: sortWorkers(nextWorkers),
  });
}

export function clearWorker(path: string, agentId: string, pid?: string, now = utcNow()): void {
  const payload = loadPayload(path);
  const workers = normalizeWorkers(payload);
  const nextWorkers = workers.filter((worker) => {
    if (String(worker.agent_id || "").trim() !== agentId) {
      return true;
    }
    const workerPid = String(worker.pid || "").trim();
    return Boolean(pid && workerPid && workerPid !== pid);
  });
  writePayload(path, {
    ...payload,
    contract: PRESENCE_CONTRACT,
    updated_at: now,
    workers: sortWorkers(nextWorkers),
  });
}

function usage(): string {
  return "Usage: update-worker-presence.ts <path> set <agent_id> <launcher> <cli> <model_alias> <pid> [stale_after_seconds] | update-worker-presence.ts <path> heartbeat <agent_id> <pid> [stale_after_seconds] | update-worker-presence.ts <path> clear <agent_id> [pid]";
}

export function main(args: readonly string[]): number {
  if (args.length < 3) {
    console.error(usage());
    return 2;
  }

  const [path, command, rawAgentId] = args;
  const agentId = rawAgentId.trim();
  if (!agentId) {
    console.error("agent_id must be non-empty");
    return 2;
  }

  if (command === "set") {
    if (args.length !== 7 && args.length !== 8) {
      console.error("set requires <agent_id> <launcher> <cli> <model_alias> <pid> [stale_after_seconds]");
      return 2;
    }
    const launcher = args[3].trim();
    const cli = args[4].trim();
    const modelAlias = args[5].trim();
    const pid = args[6].trim();
    if (!launcher || !cli || !modelAlias || !pid) {
      console.error("set requires non-empty <launcher> <cli> <model_alias> <pid>");
      return 2;
    }
    upsertWorker(path, agentId, launcher, cli, modelAlias, pid, undefined, normalizeStaleAfterSeconds(args[7]?.trim()));
    return 0;
  }

  if (command === "heartbeat") {
    if (args.length !== 4 && args.length !== 5) {
      console.error("heartbeat requires <agent_id> <pid> [stale_after_seconds]");
      return 2;
    }
    const pid = args[3].trim();
    if (!pid) {
      console.error("heartbeat requires non-empty <pid>");
      return 2;
    }
    heartbeatWorker(path, agentId, pid, undefined, normalizeStaleAfterSeconds(args[4]?.trim()));
    return 0;
  }

  if (command === "clear") {
    if (args.length !== 3 && args.length !== 4) {
      console.error("clear requires <agent_id> [pid]");
      return 2;
    }
    clearWorker(path, agentId, args[3]?.trim());
    return 0;
  }

  console.error(`Unsupported command: ${command}`);
  return 2;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
