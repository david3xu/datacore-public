import { buildPayload } from "./payloads";
import { writeMcpRequest } from "./mcp-transport";

export async function writeMcpInitialize(runtimeUrl: string, token: string, outputPath: string): Promise<void> {
  await writeMcpRequest({
    runtimeUrl,
    token,
    outputPath,
    payload: buildPayload("mcp-initialize", {}),
  });
}

export async function writeMcpToolsList(runtimeUrl: string, token: string, outputPath: string): Promise<void> {
  await writeMcpRequest({
    runtimeUrl,
    token,
    outputPath,
    payload: buildPayload("mcp-tools-list", {}),
  });
}

export async function writeMcpToolCall(
  runtimeUrl: string,
  token: string,
  requestId: string,
  toolName: string,
  argumentsJson: string,
  outputPath: string,
): Promise<void> {
  await writeMcpRequest({
    runtimeUrl,
    token,
    outputPath,
    payload: buildPayload("mcp-tool-call", {
      "request-id": requestId,
      "tool-name": toolName,
      "arguments-json": argumentsJson,
    }),
  });
}
