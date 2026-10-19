import type { JsonObject } from "../../json.ts";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { RUNTIME_MCP_PATH } from "@datacore/runtime-contracts/runtime-mcp";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { walkJsonValues } from "./json-walk";

const REDACT_KEY = /(token|key|secret|password|authorization|bearer)/i;
const REDACT_VALUE = /(Bearer\s+)[A-Za-z0-9._~+\-/]+=*/gi;
export const URL_RE = /https?:\/\/[^\s"']+/g;

export function isMcpOrLoopbackUrl(url: string): boolean {
  return url.includes(RUNTIME_MCP_PATH) || url.includes(LOCAL_LOOPBACK_HOST);
}

export function isDatacoreConfigUrl(url: string): boolean {
  return url.toLowerCase().includes("datacore") || isMcpOrLoopbackUrl(url);
}

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((child) => redact(child));
  if (isJsonObject(value)) {
    const out: JsonObject = {};
    for (const [key, child] of Object.entries(value)) {
      out[key] = REDACT_KEY.test(key) ? "<redacted>" : redact(child);
    }
    return out;
  }
  if (typeof value === "string") {
    const redacted = value.replace(REDACT_VALUE, "$1<redacted>");
    return redacted.length > 160 ? `${redacted.slice(0, 157)}...` : redacted;
  }
  return value;
}

export function collectUrls(value: unknown): string[] {
  const urls = new Set<string>();
  walkJsonValues(value, (node) => {
    if (typeof node === "string") {
      for (const url of node.match(URL_RE) ?? []) urls.add(url);
    }
  });
  return [...urls].sort();
}
