import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";
import { parsePositiveNumber } from "../shared/numeric.ts";
import { normalizeRuntimeUrl } from "../shared/runtime-url.ts";
import { readStrictStringList } from "../shared/string-list.ts";

export interface MemoryCompressionTaskContext extends JsonObject {
  readonly memory_compression: JsonObject;
}

export function stringList(value: unknown, name: string): string[] {
  return readStrictStringList(value, `${name} must be an array of strings.`) ?? [];
}

export function readTaskContext(env: Record<string, string>): MemoryCompressionTaskContext {
  const raw = env.DATACORE_TASK_CONTEXT_JSON;
  if (!raw) {
    throw new Error("DATACORE_TASK_CONTEXT_JSON is required.");
  }
  const parsed: unknown = JSON.parse(raw);
  if (!isJsonObject(parsed)) {
    throw new Error("DATACORE_TASK_CONTEXT_JSON must be a JSON object.");
  }
  const memoryCompression = parsed.memory_compression;
  if (!isJsonObject(memoryCompression)) {
    throw new Error('DATACORE_TASK_CONTEXT_JSON must include object "memory_compression".');
  }
  return { ...parsed, memory_compression: memoryCompression };
}

export function runtimeToken(env: Record<string, string>): string | undefined {
  return readOptionalString(env.WORKER_RUNTIME_TOKEN);
}

export function runtimeUrl(env: Record<string, string>): string {
  const value = readOptionalString(env.WORKER_RUNTIME_URL);
  if (!value) throw new Error("WORKER_RUNTIME_URL is not set; workers must receive their runtime URL explicitly.");
  return normalizeRuntimeUrl(value);
}

export function workerSource(env: Record<string, string>): string {
  const value = readOptionalString(env.DATACORE_MEMORY_COMPRESSION_WORKER_SOURCE);
  if (!value) throw new Error("DATACORE_MEMORY_COMPRESSION_WORKER_SOURCE is not set; workers must receive their source identity explicitly.");
  return value;
}

export function workerTimeout(env: Record<string, string>): number {
  const value = readOptionalString(env.DATACORE_MEMORY_COMPRESSION_TIMEOUT);
  if (!value) throw new Error("DATACORE_MEMORY_COMPRESSION_TIMEOUT is not set; workers must receive their timeout explicitly.");
  return parsePositiveNumber(value, "DATACORE_MEMORY_COMPRESSION_TIMEOUT");
}
