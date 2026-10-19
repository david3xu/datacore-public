import { isJsonObject, stableJson, type JsonObject } from "@datacore/runtime-contracts/json";

export async function requestJson(
  method: "GET" | "PATCH" | "POST",
  url: string,
  token: string | undefined,
  body: JsonObject | undefined,
  timeoutSeconds: number,
): Promise<JsonObject> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(1, timeoutSeconds * 1000));
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { ...headers, "Content-Type": "application/json" } : headers,
      body: body ? stableJson(body) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const text = await response.text();
    if (!text.trim()) {
      return {};
    }
    const parsed = JSON.parse(text);
    return isJsonObject(parsed) ? parsed : { response: parsed };
  } finally {
    clearTimeout(timeout);
  }
}

export function postJson(
  url: string,
  token: string | undefined,
  body: JsonObject,
  timeoutSeconds: number,
): Promise<JsonObject> {
  return requestJson("POST", url, token, body, timeoutSeconds);
}
