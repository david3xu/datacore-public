import { isJsonObject } from "@datacore/runtime-contracts/json";
import {
  PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
  PROJECTION_CONTRACT_V1,
  type ExecutorCapabilityProjection,
  type ExecutorCapabilityTuple,
} from "@datacore/runtime-contracts/executor-capability-projection";

export function validateProjectionShape(
  parsed: unknown,
):
  | { readonly kind: "ok"; readonly projection: ExecutorCapabilityProjection }
  | { readonly kind: "invalid"; readonly reason: string } {
  if (!isJsonObject(parsed)) {
    return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }

  const candidate = parsed;
  const contract = candidate.contract;
  const generatedAt = candidate.generated_at;
  const source = candidate.source;
  const capabilities = candidate.capabilities;

  if (typeof contract !== "string") {
    return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }
  if (typeof generatedAt !== "string") {
    return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }
  if (!isJsonObject(source)) {
    return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }
  if (!Array.isArray(capabilities)) {
    return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }
  const sourceObj = source;
  if (
    typeof sourceObj.coordinator_agent_id !== "string"
    || typeof sourceObj.executor_config_path !== "string"
  ) {
    return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
  }

  const tuples: ExecutorCapabilityTuple[] = [];
  for (const entry of capabilities) {
    if (!isJsonObject(entry)) {
      return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
    }
    const cap = entry;
    if (typeof cap.profile_id !== "string" || typeof cap.target_agent !== "string") {
      return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
    }
    const projects = normalizeAllowlistField(cap.projects);
    const phases = normalizeAllowlistField(cap.phases);
    const taskTypes = normalizeAllowlistField(cap.task_types);
    const mcpToolBundles = cap.mcp_tool_bundles === undefined
      ? null
      : normalizeAllowlistField(cap.mcp_tool_bundles);
    if (
      projects === undefined
      || phases === undefined
      || taskTypes === undefined
      || mcpToolBundles === undefined
    ) {
      return { kind: "invalid", reason: PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE };
    }
    tuples.push({
      phases,
      profile_id: cap.profile_id,
      ...(cap.mcp_tool_bundles === undefined ? {} : { mcp_tool_bundles: mcpToolBundles }),
      projects,
      target_agent: cap.target_agent,
      task_types: taskTypes,
    });
  }

  return {
    kind: "ok",
    projection: {
      capabilities: tuples,
      contract: contract as typeof PROJECTION_CONTRACT_V1,
      generated_at: generatedAt,
      source: {
        coordinator_agent_id: sourceObj.coordinator_agent_id as string,
        executor_config_path: sourceObj.executor_config_path as string,
      },
    },
  };
}

function normalizeAllowlistField(value: unknown): readonly string[] | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value)) return undefined;
  for (const entry of value) {
    if (typeof entry !== "string" || entry.length === 0) return undefined;
  }
  return value as readonly string[];
}
