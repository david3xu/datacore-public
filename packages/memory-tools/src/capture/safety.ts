import { isJsonObject } from "@datacore/runtime-contracts/json";
import type { JsonObject } from "@datacore/runtime-contracts/json";

const BLOCKED_RAW_CAPTURE_KEYS = new Set([
  "chat_messages",
  "completion",
  "completions",
  "input_messages",
  "messages",
  "model_payload",
  "model_payloads",
  "output_messages",
  "prompt",
  "prompts",
  "raw_messages",
  "raw_prompt",
  "raw_request",
  "raw_response",
  "raw_transcript",
  "request_payload",
  "response_payload",
  "tool_call",
  "tool_calls",
  "tool_payload",
  "tool_payloads",
  "tool_result",
  "tool_results",
  "transcript",
  "transcripts",
]);

const BLOCKED_SECRET_CAPTURE_KEYS = new Set([
  "api_key",
  "authorization",
  "bearer_token",
  "client_secret",
  "credential",
  "password",
  "secret",
  "token",
]);

const BLOCKED_CAPTURE_KEYS = new Set([...BLOCKED_RAW_CAPTURE_KEYS, ...BLOCKED_SECRET_CAPTURE_KEYS]);

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replaceAll("-", "_");
}

function isBlockedCaptureKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return BLOCKED_CAPTURE_KEYS.has(normalized)
    || normalized.endsWith("_api_key")
    || normalized.endsWith("_authorization")
    || normalized.endsWith("_credential")
    || normalized.endsWith("_password")
    || normalized.endsWith("_secret")
    || normalized.endsWith("_token");
}

function collectBlockedCapturePaths(value: unknown, path: string, blocked: string[]): void {
  if (isJsonObject(value)) {
    for (const [key, entry] of Object.entries(value)) {
      const keyPath = `${path}.${key}`;
      if (isBlockedCaptureKey(key)) {
        blocked.push(keyPath);
        continue;
      }
      collectBlockedCapturePaths(entry, keyPath, blocked);
    }
  } else if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      collectBlockedCapturePaths(entry, `${path}[${index}]`, blocked);
    }
  }
}

export function assertNoBlockedCaptureKeys(inputPayload: JsonObject): void {
  const blocked: string[] = [];
  collectBlockedCapturePaths(inputPayload, "payload", blocked);
  blocked.sort();
  if (blocked.length > 0) {
    throw new Error(`Blocked raw or secret capture keys: ${blocked.join(", ")}.`);
  }
}
