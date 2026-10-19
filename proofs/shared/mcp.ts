import type { JsonObject } from "@datacore/runtime-contracts/json";

export interface McpConnectionOptions {
  readonly runtimeUrl: string;
  readonly token: string;
}

export function asObject(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object; got ${JSON.stringify(value)}`);
  }
  return value as JsonObject;
}

export function asString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string; got ${JSON.stringify(value)}`);
  }
  return value;
}

export function asArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array; got ${JSON.stringify(value)}`);
  }
  return value;
}

export function unwrapMcpStructuredContent(payload: unknown): JsonObject {
  const root = asObject(payload, "MCP response");
  if (root.error) {
    throw new Error(`MCP call failed: ${JSON.stringify(root.error)}`);
  }
  const result = asObject(root.result, "MCP result");
  return asObject(result.structuredContent, "MCP structuredContent");
}

export async function callTool(
  options: McpConnectionOptions,
  id: number,
  name: string,
  args: JsonObject,
): Promise<JsonObject> {
  const response = await fetch(options.runtimeUrl, {
    body: JSON.stringify({
      id,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: args, name },
    }),
    headers: {
      Authorization: `Bearer ${options.token}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${name} returned HTTP ${response.status}: ${text}`);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${name} returned invalid JSON: ${message}`);
  }

  const content = unwrapMcpStructuredContent(payload);
  if (content.error) {
    throw new Error(`${name} returned tool error: ${JSON.stringify(content.error)}`);
  }
  return content;
}
