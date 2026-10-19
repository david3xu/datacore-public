import type { CliArgs, JsonObject } from "./common";
import { gatewayRequestPayload, logEventPayload } from "./audit-payloads";
import { mcpInitializePayload, mcpToolCallPayload, mcpToolsListPayload } from "./mcp-payloads";
import { resolvePayloadBuilder } from "./payload-builders";
import { requestActionPayload, reviewVerdictPayload, seedTaskPayload, startTaskPayload, teamStatePayload, updateTaskPayload } from "./task-payloads";

export { gatewayRequestPayload, logEventPayload } from "./audit-payloads";
export { mcpInitializePayload, mcpToolCallPayload, mcpToolsListPayload } from "./mcp-payloads";
export { requestActionPayload, reviewVerdictPayload, seedTaskPayload, startTaskPayload, teamStatePayload, updateTaskPayload } from "./task-payloads";

export function buildPayload(kind: string, values: CliArgs): JsonObject {
  return resolvePayloadBuilder(kind)(values);
}
