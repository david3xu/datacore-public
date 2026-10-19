import {
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_REQUEST_TASK_ACTION,
  MCP_TOOL_START_TASK,
  MCP_TOOL_UPDATE_TASK,
} from "@datacore/runtime-contracts/runtime-mcp";
import type { JsonObject } from "./common";
import { fail, jsonObject, jsonObjectOrEmpty, objectArray } from "./common";

const requiredTools = new Set([
  MCP_TOOL_START_TASK,
  MCP_TOOL_REQUEST_TASK_ACTION,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_UPDATE_TASK,
]);

export function assertMcpSuccess(payload: JsonObject, label: string): void {
  if (payload.error !== undefined) fail(`${label} failed: ${JSON.stringify(payload.error)}`);
  const result = jsonObject(payload.result, `${label} did not return a result payload.`);
  if (result.isError === true) {
    if (result.structuredContent !== undefined) fail(`${label} returned an MCP tool error: ${JSON.stringify(result.structuredContent)}`);
    fail(`${label} returned an MCP tool error without structured content.`);
  }
}

export function assertToolList(payload: JsonObject): void {
  const result = jsonObject(payload.result, "Missing tools/list result");
  const tools = objectArray(result.tools).map((tool) => tool.name);
  const missing = [...requiredTools].filter((tool) => !tools.includes(tool));
  if (missing.length > 0) fail(`Required MCP tools were missing from Runtime: ${JSON.stringify(missing)}`);
}

export function assertMcpToolErrorContains(payload: JsonObject, label: string, expectedMessage: string): void {
  const result = jsonObjectOrEmpty(payload.result);
  if (result.isError !== true) fail(`${label} was expected to return an MCP tool error.`);
  const structured = jsonObject(result.structuredContent, `${label} did not return structured error content.`);
  const error = jsonObjectOrEmpty(structured.error).message === undefined ? structured : jsonObjectOrEmpty(structured.error);
  if (!String(error.message ?? "").includes(expectedMessage)) fail(`${label} did not contain the expected error message.`);
}
