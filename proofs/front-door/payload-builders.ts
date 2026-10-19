import type { CliArgs, JsonObject } from "./common";
import { required } from "./common";
import { gatewayRequestPayload, logEventPayload } from "./audit-payloads";
import { mcpInitializePayload, mcpToolCallPayload, mcpToolsListPayload } from "./mcp-payloads";
import { requestActionPayload, reviewVerdictPayload, seedTaskPayload, startTaskPayload, teamStatePayload, updateTaskPayload } from "./task-payloads";

type PayloadBuilder = (values: CliArgs) => JsonObject;

const builders: Record<string, PayloadBuilder> = {
  "mcp-initialize": () => mcpInitializePayload(),
  "mcp-tools-list": () => mcpToolsListPayload(),
  "mcp-tool-call": (values) => mcpToolCallPayload(required(values, "request-id"), required(values, "tool-name"), required(values, "arguments-json")),
  "seed-task": seedTaskPayload,
  "start-task": startTaskPayload,
  "request-task-action": requestActionPayload,
  "get-task-team-state": teamStatePayload,
  "update-task": updateTaskPayload,
  "record-review-verdict": reviewVerdictPayload,
  "log-event": logEventPayload,
  "gateway-request": gatewayRequestPayload,
};

export function resolvePayloadBuilder(kind: string): PayloadBuilder {
  const builder = builders[kind];
  if (!builder) throw new Error(`Unknown payload kind: ${kind}`);
  return builder;
}
