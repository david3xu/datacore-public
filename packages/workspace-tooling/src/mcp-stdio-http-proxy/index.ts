// Forwards stdio MCP requests to authenticated Runtime HTTP sessions.
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { isObjectRecord } from "@datacore/lifecycle-vocabulary";
import { errorMessage } from "../error-message.ts";

const JSON_RPC_VERSION = "2.0";

type FetchLike = typeof fetch;

export interface ForwardMcpJsonRpcLineOptions {
  readonly bearerToken: string;
  readonly fetchImpl?: FetchLike;
  readonly forwardedAgentId?: string;
  readonly runtimeMcpUrl: string;
  readonly toolBundle?: string;
}

export interface RunStdioHttpMcpProxyOptions extends ForwardMcpJsonRpcLineOptions {
  readonly stderr?: Writable;
  readonly stdin?: Readable;
  readonly stdout?: Writable;
}

function readJsonRpcId(line: string): number | string | null {
  try {
    const parsed: unknown = JSON.parse(line);
    if (!isObjectRecord(parsed)) return null;
    if (!("id" in parsed)) return null;
    const id = parsed.id;
    return typeof id === "string" || typeof id === "number" || id === null ? id : null;
  } catch {
    return null;
  }
}

function jsonRpcError(line: string, message: string, detail?: Record<string, unknown>): string {
  return JSON.stringify({
    error: {
      code: -32603,
      data: detail,
      message,
    },
    id: readJsonRpcId(line),
    jsonrpc: JSON_RPC_VERSION,
  });
}

export async function forwardMcpJsonRpcLine(
  line: string,
  options: ForwardMcpJsonRpcLineOptions,
): Promise<string | undefined> {
  const trimmed = line.trim();
  if (!trimmed) return undefined;

  const fetchImpl = options.fetchImpl ?? fetch;
  const forwardedAgentId = options.forwardedAgentId?.trim();
  let response: Response;
  try {
    response = await fetchImpl(options.runtimeMcpUrl, {
      body: trimmed,
      headers: {
        Authorization: `Bearer ${options.bearerToken}`,
        "Content-Type": "application/json",
        ...(forwardedAgentId ? { "X-Datacore-Forwarded-Agent": forwardedAgentId } : {}),
        ...(options.toolBundle ? { "X-Datacore-MCP-Tool-Bundle": options.toolBundle } : {}),
      },
      method: "POST",
    });
  } catch (error) {
    return jsonRpcError(trimmed, "Failed to reach Datacore Runtime MCP endpoint.", {
      detail: errorMessage(error),
    });
  }

  if (response.status === 202) return undefined;

  const body = await response.text();
  if (!response.ok) {
    return jsonRpcError(trimmed, `Datacore Runtime MCP endpoint returned HTTP ${response.status}.`, {
      body,
      status: response.status,
    });
  }

  return body.trim().length > 0 ? body : undefined;
}

export async function runStdioHttpMcpProxy(
  options: RunStdioHttpMcpProxyOptions,
): Promise<number> {
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const input = createInterface({ crlfDelay: Infinity, input: stdin });
  let queue = Promise.resolve();
  let exitCode = 0;

  input.on("line", (line) => {
    queue = queue.then(async () => {
      const response = await forwardMcpJsonRpcLine(line, options);
      if (response) {
        stdout.write(`${response}\n`);
        const request: unknown = JSON.parse(line);
        const reply: unknown = JSON.parse(response);
        if (
          isObjectRecord(request) &&
          (request.method === "initialize" || request.method === "tools/list") &&
          isObjectRecord(reply) && isObjectRecord(reply.error)
        ) {
          exitCode = 1;
          const data = reply.error.data;
          const status = isObjectRecord(data) && typeof data.status === "number"
            ? ` (HTTP ${data.status})` : "";
          // Never log the upstream body: it can contain credentials or data.
          stderr.write(`Datacore MCP ${request.method} failed${status}.\n`);
        }
      }
    }).catch((error: unknown) => {
      exitCode = 1;
      stderr.write(`${errorMessage(error)}\n`);
    });
  });

  await once(input, "close");
  await queue;
  return exitCode;
}
