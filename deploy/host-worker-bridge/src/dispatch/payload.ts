import { readWorkspaceIntent } from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import type { DispatchPayload, SessionDispatchMode, SessionScope, TaskComplexity } from "./types";

export function requiredPayloadString(payload: DispatchPayload, field: keyof DispatchPayload): string {
  const value = payload[field];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${String(field)} is required`);
  }
  return value.trim();
}

export function parseDispatchPayload(value: unknown): DispatchPayload {
  if (!isJsonObject(value)) {
    throw new Error("payload must be a JSON object");
  }
  const record = value;
  const read = (k: string): string | undefined => {
    const v = record[k];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "string") throw new Error(`${k} must be a string`);
    const t = v.trim();
    return t.length > 0 ? t : undefined;
  };

  const mode = read("session_dispatch_mode");
  let sessionDispatchMode: SessionDispatchMode | undefined;
  if (mode !== undefined) {
    if (mode !== "new_session" && mode !== "resumed") {
      throw new Error("session_dispatch_mode must be new_session or resumed");
    }
    sessionDispatchMode = mode;
  }

  const scope = read("session_scope");
  let sessionScope: SessionScope | undefined;
  if (scope !== undefined) {
    if (scope !== "task" && scope !== "feature" && scope !== "project") {
      throw new Error("session_scope must be task, feature, or project");
    }
    sessionScope = scope;
  }

  const complexity = read("task_complexity");
  let taskComplexity: TaskComplexity | undefined;
  if (complexity !== undefined) {
    if (complexity !== "routine" && complexity !== "complex") {
      throw new Error("task_complexity must be routine or complex");
    }
    taskComplexity = complexity;
  }

  return {
    ...record,
    agent_id: read("agent_id"),
    external_session_id: read("external_session_id"),
    project: read("project"),
    session_dispatch_mode: sessionDispatchMode,
    session_opened_at: read("session_opened_at"),
    session_scope: sessionScope,
    summary: read("summary"),
    task_brief_event_id: read("task_brief_event_id"),
    task_complexity: taskComplexity,
    task_id: read("task_id"),
    workspace: read("workspace"),
    workspace_intent: readWorkspaceIntent(record.workspace_intent),
    task_type: read("task_type"),
  };
}
