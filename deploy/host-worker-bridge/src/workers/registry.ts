// In-memory registry and process helpers for active host workers.
import type { DispatchPayload } from "../dispatch/types";

export interface WorkerRegistryEntry {
  readonly workerSessionId: string;
  readonly pid: number;
  readonly agentId: string;
  readonly taskId: string;
  readonly project: string;
  readonly spawnedAt: Date;
  readonly originalPayload?: DispatchPayload;
  readonly parentSessionId?: string;
}

const workerRegistry = new Map<string, WorkerRegistryEntry>();

function safeAgentSegment(agentId: string): string {
  return agentId.replaceAll("@", "_").replaceAll("/", "_");
}

function timestampSegment(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "").replace("T", "");
}

export function registerWorker(entry: WorkerRegistryEntry): void {
  workerRegistry.set(entry.workerSessionId, entry);
}

export function unregisterWorker(workerSessionId: string): void {
  workerRegistry.delete(workerSessionId);
}

export function getWorker(workerSessionId: string): WorkerRegistryEntry | undefined {
  return workerRegistry.get(workerSessionId);
}

export function getAllWorkers(): readonly WorkerRegistryEntry[] {
  return Array.from(workerRegistry.values());
}

export function generateWorkerSessionId(
  agentId: string,
  now: Date = new Date(),
  rand: () => string = (): string => Math.random().toString(16).slice(2, 8),
): string {
  return `ws-${safeAgentSegment(agentId)}-${timestampSegment(now)}-${rand()}`;
}

export function workerRunLogFileName(
  agentId: string,
  workerSessionId: string,
  startedAt: Date,
): string {
  const safeAgent = safeAgentSegment(agentId);
  const timestamp = timestampSegment(startedAt);
  const sessionParts = workerSessionId.split("-");
  const suffix = sessionParts[sessionParts.length - 1]?.replace(/[^a-zA-Z0-9]/g, "") || "session";
  return `${safeAgent}-${timestamp}-${suffix}.log`;
}

/**
 * P0-2: SIGTERMs a worker by session id. Returns true when the
 * signal was sent, false when the worker was not in the registry
 * or the kill() syscall threw (process already exited). Exported
 * for the orchestrator callback and unit tests.
 */
export function signalWorkerForHandoff(workerSessionId: string): boolean {
  const worker = getWorker(workerSessionId);
  if (!worker) return false;
  try {
    process.kill(worker.pid, "SIGTERM");
    return true;
  } catch {
    // Worker exited between lookup and kill — the registry entry
    // is stale. Clean it up so subsequent lookups don't keep finding it.
    workerRegistry.delete(workerSessionId);
    return false;
  }
}
