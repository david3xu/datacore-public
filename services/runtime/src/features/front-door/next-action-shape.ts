import { isJsonObject } from "@datacore/runtime-contracts/json";

interface FrontDoorNextActionShape {
  readonly blockers: readonly unknown[];
  readonly recommendedNextAction: Record<string, unknown> | null;
}

export function readNextActionShape(
  value: Record<string, unknown>,
): FrontDoorNextActionShape {
  const lifecycleReadiness = isJsonObject(value.lifecycle_readiness)
    ? value.lifecycle_readiness
    : undefined;

  return {
    blockers: Array.isArray(lifecycleReadiness?.blockers)
      ? lifecycleReadiness.blockers
      : [],
    recommendedNextAction: isJsonObject(value.recommended_next_action)
      ? value.recommended_next_action
      : null,
  };
}
