import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import type { JsonObject } from "@datacore/runtime-contracts/json";
import { parsePositiveNumber } from "./numeric.ts";

export interface RuntimeArgs extends JsonObject {
  runtime_url: string;
  token?: string;
  timeout: number;
}

export function runtimeArgsFrom(
  parsed: JsonObject,
  env: Record<string, string | undefined>,
): RuntimeArgs {
  const runtime_url = readOptionalString(parsed.runtime_url)
    || readOptionalString(env.DATACORE_RUNTIME_URL);
  if (!runtime_url) {
    throw new Error("--runtime-url or DATACORE_RUNTIME_URL must be set explicitly.");
  }

  const timeoutValue = readOptionalString(parsed.timeout);
  if (!timeoutValue) {
    throw new Error("--timeout must be set explicitly.");
  }
  const timeout = parsePositiveNumber(timeoutValue, "--timeout");

  return {
    runtime_url,
    token: readOptionalString(parsed.token) || readOptionalString(env.DATACORE_RUNTIME_BEARER_TOKEN),
    timeout,
  };
}
