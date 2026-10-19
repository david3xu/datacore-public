import { REQUIRED_TOOLS } from "./constants";
import { readArtifact, stringField } from "./artifacts";
import type { JsonObject } from "./types";

export function taskIdFromPayload(payload: JsonObject): string | undefined {
  const taskId = payload.task_id;
  if (typeof taskId === "string" && taskId.trim().length > 0) return taskId;
  const context = payload.context;
  if (context && typeof context === "object" && !Array.isArray(context)) {
    const contextTaskId = (context as JsonObject).task_id;
    if (typeof contextTaskId === "string" && contextTaskId.trim().length > 0) return contextTaskId;
  }
  const event = payload.event;
  if (event && typeof event === "object" && !Array.isArray(event)) return taskIdFromPayload(event as JsonObject);
  return undefined;
}

export function expectTaskId(payload: JsonObject, expected: string, label: string): void {
  if (taskIdFromPayload(payload) !== expected) throw new Error(`${label} task_id does not match summary`);
}

export function assertMcpConfig(frontSummary: JsonObject, repoRoot: string): void {
  const mcpConfig = readArtifact(frontSummary, repoRoot, "front_door_mcp_config_path");
  const servers = mcpConfig.mcpServers;
  if (!servers || typeof servers !== "object" || Array.isArray(servers) || !("datacore" in servers)) {
    throw new Error("front-door MCP config does not contain mcpServers.datacore");
  }
}

export function assertRequiredTools(frontSummary: JsonObject, repoRoot: string): void {
  const toolsList = readArtifact(frontSummary, repoRoot, "mcp_tools_list_path");
  const toolsResult = toolsList.result && typeof toolsList.result === "object" && !Array.isArray(toolsList.result) ? (toolsList.result as JsonObject) : {};
  const tools = Array.isArray(toolsResult.tools) ? toolsResult.tools : [];
  const toolNames = new Set(tools.flatMap((tool) => (tool && typeof tool === "object" && !Array.isArray(tool) && typeof (tool as JsonObject).name === "string" ? [(tool as JsonObject).name as string] : [])));
  const missingTools = REQUIRED_TOOLS.filter((tool) => !toolNames.has(tool));
  if (missingTools.length > 0) throw new Error(`Runtime MCP tools/list is missing human-to-AI-team tools: ${missingTools.join(", ")}`);
}

export function assertBlockedLifecycleState(blockedState: JsonObject): void {
  const readiness = blockedState.lifecycle_readiness;
  const blockers = readiness && typeof readiness === "object" && !Array.isArray(readiness) && Array.isArray((readiness as JsonObject).blockers) ? ((readiness as JsonObject).blockers as unknown[]) : [];
  if (!blockers.some((blocker) => blocker && typeof blocker === "object" && !Array.isArray(blocker) && (blocker as JsonObject).category === "missing_decision_readiness")) {
    throw new Error("blocked implementation task did not prove missing_decision_readiness");
  }
}

export function assertGatewayResponse(frontSummary: JsonObject, gatewayResponse: JsonObject): void {
  if (gatewayResponse.request_id !== stringField(frontSummary, "gateway_request_id")) throw new Error("gateway response request_id does not match summary");
  if (gatewayResponse.provider !== "openai-compatible") throw new Error("gateway response did not use the openai-compatible provider");
  if (gatewayResponse.model !== "gpt-4o-mini") throw new Error("gateway response did not preserve the expected proof model");
  if (typeof gatewayResponse.output_text !== "string" || !gatewayResponse.output_text.startsWith("stub:gpt-4o-mini:")) {
    throw new Error("gateway response did not return the proof provider stub output");
  }
  const usage = gatewayResponse.usage;
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) throw new Error("gateway response did not include usage metrics");
  const usageObject = usage as JsonObject;
  for (const usageField of ["input_tokens", "output_tokens", "total_tokens"] as const) {
    const value = usageObject[usageField];
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) throw new Error(`gateway response usage.${usageField} must be a positive integer`);
  }
  if ((usageObject.total_tokens as number) < (usageObject.input_tokens as number) + (usageObject.output_tokens as number)) {
    throw new Error("gateway response total_tokens is lower than input plus output tokens");
  }
}
