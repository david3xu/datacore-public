import {
  RUNTIME_MCP_PATH,
  isRuntimeMcpJsonRpcMessage,
} from "@datacore/runtime-contracts/runtime-mcp";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { parseToolsListShape } from "../mcp/tools-list.ts";
import { buildToolsListRequest, postMcpJson } from "../mcp/requests.ts";

/**
 * Result shape for {@link assertMcpToolsAvailable}. Discriminated by `status`
 * so consumers can branch type-safely on each failure mode (rather than
 * checking for `undefined` or parsing error strings).
 */
export type AssertMcpToolsAvailableResult =
  /** All required tools are present in the runtime's tools/list response. */
  | {
      readonly status: "ok";
      readonly availableTools: readonly string[];
    }
  /** The runtime responded with a valid tools/list, but at least one
   * required tool is missing. The most common cause is talking to a
   * runtime image that pre-dates the contract the caller was compiled
   * against. */
  | {
      readonly status: "missing-tools";
      readonly availableTools: readonly string[];
      readonly missing: readonly string[];
      readonly remediation: string;
    }
  /** The HTTP request itself failed: network unreachable, non-2xx status,
   * or auth rejected. */
  | {
      readonly status: "request-failed";
      readonly httpStatus: number | null;
      readonly diagnostic: string;
    }
  /** The HTTP request succeeded but the response body was not a
   * recognizable JSON-RPC tools/list envelope. Surfaced separately from
   * `request-failed` so callers can distinguish "the runtime spoke a
   * different protocol" from "the runtime wasn't reachable". */
  | {
      readonly status: "malformed-response";
      readonly diagnostic: string;
      readonly raw: string;
    };

interface AssertMcpToolsAvailableOptions {
  /** Full MCP endpoint URL, e.g. `http://127.0.0.1:53123/mcp`. The
   * `/mcp` suffix is required by JSON-RPC routing; constants are
   * available from `@datacore/runtime-contracts/runtime-mcp`. */
  readonly runtimeMcpUrl: string;
  /** Bearer token (front-door role-issued). The runtime returns 401
   * if absent or wrong; that surfaces as `request-failed` with
   * `httpStatus=401`. */
  readonly token: string;
  /** Tool names the caller depends on. Source these from
   * `@datacore/runtime-contracts/runtime-mcp` MCP_TOOL_* constants
   * \u2014 NOT inline literals. The helper does not provide a default
   * "required" set because the meaning of "required" depends on the
   * caller's intended workflow (auto-workflow proof, dispatch-preflight,
   * etc.). */
  readonly requiredTools: readonly string[];
  /** Optional fetch-implementation override for tests. Defaults to the
   * global `fetch` in Bun / browsers / Node 18+. */
  readonly fetchImpl?: typeof fetch;
  /** Optional request timeout in milliseconds. Defaults to 5000. */
  readonly timeoutMs?: number;
}

const JSON_RPC_TOOLS_LIST_REQUEST_ID = 1;

/**
 * Parse a JSON-RPC tools/list response body into a flat tool-name array.
 * Returns `null` if the body doesn't have the expected shape; the helper
 * surfaces that as `malformed-response`.
 *
 * MCP spec shape (paraphrased): `{ jsonrpc, id, result: { tools: [{name, ...}, ...] } }`.
 */
function parseToolsListBody(body: unknown): readonly string[] | null {
  if (!isRuntimeMcpJsonRpcMessage(body) || body.id !== JSON_RPC_TOOLS_LIST_REQUEST_ID) return null;
  const shape = parseToolsListShape(body);
  if (shape.status !== "ok") return null;
  const names: string[] = [];
  for (const entry of shape.entries) {
    if (!isJsonObject(entry) || typeof entry.name !== "string") return null;
    names.push(entry.name);
  }
  return names;
}

function buildRemediation(opts: { runtimeMcpUrl: string; missing: readonly string[] }): string {
  return [
    `The runtime at ${opts.runtimeMcpUrl} is missing ${opts.missing.length} tool(s):`,
    `  ${opts.missing.join(", ")}`,
    "",
    "This typically means the runtime image is older than the contract the caller was compiled against.",
    `Resolve by upgrading the runtime image (or pointing the caller at a newer runtime), then re-running.`,
    `Compare the active workspace's runtime image against the current source of truth in `,
    "packages/runtime-contracts/src/runtime-mcp.ts (RUNTIME_MCP_TOOLS_ALL).",
  ].join("\n");
}

/**
 * Assert that the runtime at `runtimeMcpUrl` exposes every tool in
 * `requiredTools` via JSON-RPC `tools/list`. The function never throws on
 * failure modes \u2014 it returns a discriminated-union result so callers can
 * branch on each case explicitly.
 *
 * Why call this BEFORE any lifecycle MCP call: it fails fast and clearly
 * with a "runtime is behind the contract" diagnostic instead of midway
 * through a workflow with `Unsupported MCP tool` against the second tool
 * call (which is what plan revision 6 caught and what this helper exists
 * to prevent).
 *
 * Edge cases handled:
 *  1. Network unreachable / connection-refused \u2192 `request-failed` with
 *     `httpStatus: null` and the underlying error message.
 *  2. Non-2xx HTTP response (401, 403, 404, 5xx) \u2192 `request-failed` with
 *     `httpStatus` set and the response body included in the diagnostic.
 *  3. 2xx with non-JSON body \u2192 `malformed-response` with the parse error
 *     and the first 400 chars of the raw body.
 *  4. 2xx with JSON that doesn't match the JSON-RPC tools/list envelope
 *     \u2192 `malformed-response`.
 *  5. 2xx with valid envelope but missing required tools \u2192 `missing-tools`
 *     with the explicit list and an actionable remediation message.
 *  6. Request timeout (default 5s) \u2192 `request-failed` with the abort
 *     message, `httpStatus: null`.
 */
export async function assertMcpToolsAvailable(
  opts: AssertMcpToolsAvailableOptions,
): Promise<AssertMcpToolsAvailableResult> {
  if (!opts.runtimeMcpUrl.endsWith(RUNTIME_MCP_PATH)) {
    return {
      status: "request-failed",
      httpStatus: null,
      diagnostic: `runtimeMcpUrl must end with ${RUNTIME_MCP_PATH} (got ${opts.runtimeMcpUrl}); the JSON-RPC route is mounted there.`,
    };
  }

  let response: Response;
  try {
    response = await postMcpJson(opts.runtimeMcpUrl, opts.token, buildToolsListRequest(JSON_RPC_TOOLS_LIST_REQUEST_ID), {
      fetchImpl: opts.fetchImpl,
      timeoutMs: opts.timeoutMs,
    });
  } catch (error) {
    const message = errorMessage(error);
    return {
      status: "request-failed",
      httpStatus: null,
      diagnostic: `Network/transport error talking to ${opts.runtimeMcpUrl}: ${message}`,
    };
  }

  let rawBody = "";
  try {
    rawBody = await response.text();
  } catch (error) {
    const message = errorMessage(error);
    return {
      status: "request-failed",
      httpStatus: response.status,
      diagnostic: `Failed to read response body from ${opts.runtimeMcpUrl}: ${message}`,
    };
  }

  if (!response.ok) {
    return {
      status: "request-failed",
      httpStatus: response.status,
      diagnostic: `${opts.runtimeMcpUrl} returned HTTP ${response.status}. Body (truncated): ${rawBody.slice(0, 400)}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch (error) {
    const message = errorMessage(error);
    return {
      status: "malformed-response",
      diagnostic: `Response body is not valid JSON: ${message}`,
      raw: rawBody.slice(0, 400),
    };
  }

  const parsedTools = parseToolsListBody(parsed);
  if (!parsedTools) {
    return {
      status: "malformed-response",
      diagnostic: `Response is JSON but does not match the JSON-RPC tools/list envelope (expected result.tools[].name).`,
      raw: rawBody.slice(0, 400),
    };
  }

  const availableSet = new Set(parsedTools);
  const missing = opts.requiredTools.filter((tool) => !availableSet.has(tool));

  if (missing.length > 0) {
    return {
      status: "missing-tools",
      availableTools: parsedTools,
      missing,
      remediation: buildRemediation({ runtimeMcpUrl: opts.runtimeMcpUrl, missing }),
    };
  }

  return {
    status: "ok",
    availableTools: parsedTools,
  };
}
