import { basename } from "node:path";

export const SENSITIVE_NAME_PARTS = [
  ".env",
  "secret",
  "token",
  "key",
  "password",
  "credential",
  "client-tokens.env",
  "azure-worker-registry.json",
  "runtime-data",
  "generated/client-tokens.env",
  "generated/azure-worker-registry.json",
  "raw-transcript",
  "raw_transcript",
  "transcript",
  "tool-payload",
  "tool_payload",
  "model-payload",
  "model_payload",
  "memory-capture-output",
  "memory_capture_output",
  "memory-observation-output",
  "memory_observation_output",
  "relevance-projection",
  "relevance_projection",
] as const;

export const SENSITIVE_TEXT = /(?:api[_-]?key|token|password|secret|credential)\s*[:=]\s*(?!$|change-me|placeholder|example|YOUR_|your_|__)[^\s'"]{12,}/i;

export function isSensitivePath(pathValue: string): boolean {
  const normalized = pathValue.toLowerCase().replaceAll("\\", "/");
  const name = basename(normalized);
  if (name.endsWith(".example") || normalized.includes(".example/") || normalized.endsWith(".env.example")) {
    return false;
  }
  return SENSITIVE_NAME_PARTS.some((part) => normalized.includes(part));
}
