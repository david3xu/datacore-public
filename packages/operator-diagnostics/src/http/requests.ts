// Sends operator-authenticated JSON HTTP requests and exposes response text.
import { abortSignalForTimeout } from "@datacore/workspace-tooling/time";

interface OperatorHttpJsonRequestOptions {
  readonly method: "GET" | "PATCH" | "POST" | "PUT";
  readonly headers?: Readonly<Record<string, string>>;
  readonly payload?: unknown;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export async function fetchOperatorHttpJson(
  url: string,
  options: OperatorHttpJsonRequestOptions,
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  return await fetchImpl(url, {
    method: options.method,
    headers: {
      "content-type": "application/json",
      ...(options.headers ?? {}),
    },
    body: options.payload === undefined ? undefined : JSON.stringify(options.payload),
    signal: options.signal ?? abortSignalForTimeout(options.timeoutMs),
  });
}
