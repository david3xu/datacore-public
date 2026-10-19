import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { JsonObject } from "./common";

export interface McpRequestOptions {
  readonly runtimeUrl: string;
  readonly token: string;
  readonly payload: JsonObject;
  readonly outputPath: string;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function writeMcpRequest(options: McpRequestOptions, fetchImpl: FetchLike = fetch): Promise<void> {
  const response = await fetchImpl(options.runtimeUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(options.payload),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`MCP request failed with HTTP ${response.status}: ${body}`);
  }
  mkdirSync(dirname(options.outputPath), { recursive: true });
  writeFileSync(options.outputPath, body, "utf8");
}
