import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-client/coordinator-contracts";
import type { CoordinatorTask } from "../executor/contract.js";

/**
 * Resolves an explicit workspace path from task context when the front door
 * or lifecycle workflow pinned one. Mirrors host-worker-bridge precedence:
 * context.workspace / workspace_path, then metadata.workspace.
 */
export function taskWorkspaceFromContext(task: CoordinatorTask): string | undefined {
  const context = task.context ?? {};
  const direct = readOptionalString(context.workspace) ?? readOptionalString(context.workspace_path);
  if (direct) {
    return direct;
  }
  const metadata = context.metadata;
  if (isJsonObject(metadata)) {
    return (
      readOptionalString(metadata.workspace)
      ?? readOptionalString(metadata.workspace_path)
    );
  }
  return undefined;
}
