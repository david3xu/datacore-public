import { readFileSync, statSync } from "node:fs";
import {
  PROJECTION_CONTRACT_V1,
  PROJECTION_FILE_RELATIVE,
} from "@datacore/runtime-contracts/executor-capability-projection";
import { asArray, asObject, asString } from "../shared/mcp.ts";
import type { ProofOptions, ProjectionAssertResult } from "./types";

const DEFAULT_FRESHNESS_THRESHOLD_SECONDS = 600;

export function assertProjectionFileExists(options: ProofOptions): ProjectionAssertResult {
  const path = `${options.datacoreHome.replace(/\/+$/, "")}/${PROJECTION_FILE_RELATIVE}`;
  let stats;
  try {
    stats = statSync(path);
  } catch (err) {
    throw new Error(`projection file not found at ${path}: ${(err as Error).message}`);
  }
  if (!stats.isFile()) throw new Error(`projection path is not a regular file: ${path}`);

  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(`projection file unreadable: ${(err as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`projection file is not valid JSON: ${(err as Error).message}`);
  }
  const obj = asObject(parsed, "projection root");
  const contract = asString(obj.contract, "projection.contract");
  if (contract !== PROJECTION_CONTRACT_V1) {
    throw new Error(`projection contract version mismatch: got ${contract}, expected ${PROJECTION_CONTRACT_V1}`);
  }
  const generatedAt = asString(obj.generated_at, "projection.generated_at");
  const generatedMs = Date.parse(generatedAt);
  if (!Number.isFinite(generatedMs)) {
    throw new Error(`projection.generated_at is not a parseable date: ${generatedAt}`);
  }
  const ageSeconds = Math.floor((Date.now() - generatedMs) / 1000);
  if (ageSeconds > DEFAULT_FRESHNESS_THRESHOLD_SECONDS) {
    throw new Error(
      `projection is older than ${DEFAULT_FRESHNESS_THRESHOLD_SECONDS}s (age=${ageSeconds}s); restart Coordinator`,
    );
  }
  const capabilities = asArray(obj.capabilities, "projection.capabilities");
  if (capabilities.length === 0) {
    throw new Error("projection has zero capabilities; Coordinator cannot dispatch any task");
  }
  return { age_seconds: ageSeconds, capability_count: capabilities.length, contract, path };
}
