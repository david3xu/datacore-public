/**
 * First-line record written into every host-worker-bridge run log.
 *
 * The log filename is an operator convenience, not an attribution key. Exact
 * project/task identity has to travel with the bytes or an exporter can only
 * guess from agent names and timestamps.
 */
export const WORKER_RUN_METADATA_TYPE = "worker_run_metadata";
export const WORKER_RUN_METADATA_VERSION = 1;

export interface WorkerRunMetadataV1 {
  readonly agent_id: string;
  readonly attempt?: number;
  readonly executor_id?: string;
  readonly lease_id?: string;
  readonly project: string;
  readonly schema_version: typeof WORKER_RUN_METADATA_VERSION;
  readonly started_at: string;
  readonly task_id: string;
  readonly type: typeof WORKER_RUN_METADATA_TYPE;
  readonly worker_session_id: string;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Fail-closed parser shared by the bridge writer and evidence exporter. */
export function parseWorkerRunMetadata(value: unknown): WorkerRunMetadataV1 | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (
    record.type !== WORKER_RUN_METADATA_TYPE
    || record.schema_version !== WORKER_RUN_METADATA_VERSION
  ) return undefined;

  const agentId = nonEmptyString(record.agent_id);
  const project = nonEmptyString(record.project);
  const startedAt = nonEmptyString(record.started_at);
  const taskId = nonEmptyString(record.task_id);
  const workerSessionId = nonEmptyString(record.worker_session_id);
  if (
    !agentId
    || !project
    || !startedAt
    || !taskId
    || !workerSessionId
    || !Number.isFinite(Date.parse(startedAt))
  ) return undefined;

  const attempt = record.attempt;
  if (
    attempt !== undefined &&
    (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1)
  ) return undefined;
  const executorId = record.executor_id === undefined ? undefined : nonEmptyString(record.executor_id);
  const leaseId = record.lease_id === undefined ? undefined : nonEmptyString(record.lease_id);
  if (record.executor_id !== undefined && executorId === undefined) return undefined;
  if (record.lease_id !== undefined && leaseId === undefined) return undefined;

  return {
    agent_id: agentId,
    ...(typeof attempt === "number" ? { attempt } : {}),
    ...(executorId ? { executor_id: executorId } : {}),
    ...(leaseId ? { lease_id: leaseId } : {}),
    project,
    schema_version: WORKER_RUN_METADATA_VERSION,
    started_at: startedAt,
    task_id: taskId,
    type: WORKER_RUN_METADATA_TYPE,
    worker_session_id: workerSessionId,
  };
}
