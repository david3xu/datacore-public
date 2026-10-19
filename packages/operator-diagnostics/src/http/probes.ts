// Probes HTTP endpoints and provides bounded readiness polling.
import type { JsonObject } from "../json.ts";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { abortSignalForTimeout, sleep } from "@datacore/workspace-tooling/time";

interface OperatorHttpProbeOptions {
  readonly timeoutMs?: number;
  readonly acceptJson?: boolean;
  readonly strictJson?: boolean;
}

export interface OperatorHttpProbeResult extends JsonObject {
  readonly ok: boolean;
  readonly url: string;
  readonly status?: number;
  readonly status_code?: number;
  readonly latency_ms: number;
  readonly body?: unknown;
  readonly error?: string;
}

interface WaitForEndpointOptions extends OperatorHttpProbeOptions {
  readonly attempts: number;
  readonly intervalMs: number;
}

function parseResponseBody(bodyText: string, strictJson: boolean): unknown {
  if (strictJson) return JSON.parse(bodyText);
  try {
    return bodyText ? JSON.parse(bodyText) : null;
  } catch {
    return bodyText.slice(0, 500);
  }
}

export async function probeHttpEndpoint(url: string, options: OperatorHttpProbeOptions = {}): Promise<OperatorHttpProbeResult> {
  const started = performance.now();
  try {
    const response = await fetch(url, {
      headers: options.acceptJson ? { accept: "application/json" } : undefined,
      signal: abortSignalForTimeout(options.timeoutMs),
    });
    const bodyText = await response.text();
    const body = parseResponseBody(bodyText, options.strictJson === true);
    return {
      ok: response.status >= 200 && response.status < 300,
      url,
      status: response.status,
      status_code: response.status,
      latency_ms: Math.round(performance.now() - started),
      body,
    };
  } catch (error) {
    return {
      ok: false,
      url,
      latency_ms: Math.round(performance.now() - started),
      error: errorMessage(error),
    };
  }
}

export async function probeHttpEndpointWithRetries(
  url: string,
  options: OperatorHttpProbeOptions & { readonly attempts: number; readonly retryDelayMs: number },
): Promise<OperatorHttpProbeResult> {
  let result: OperatorHttpProbeResult | undefined;
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    result = await probeHttpEndpoint(url, options);
    if (result.ok || attempt === options.attempts) return result;
    await sleep(options.retryDelayMs * attempt);
  }
  return result ?? { ok: false, url, latency_ms: 0, error: "probe did not run" };
}

export async function endpointRespondsOk(url: string, options: OperatorHttpProbeOptions = {}): Promise<boolean> {
  return (await probeHttpEndpoint(url, options)).ok;
}

export async function waitForEndpointOk(url: string, options: WaitForEndpointOptions): Promise<void> {
  let last: OperatorHttpProbeResult | undefined;
  for (let attempt = 0; attempt < options.attempts; attempt += 1) {
    last = await probeHttpEndpoint(url, options);
    if (last.ok) return;
    await sleep(options.intervalMs);
  }
  // Preserve the last body so the timeout points to the failed service or dependency check.
  throw new Error(`Timed out waiting for endpoint readiness at ${url}; last response: ${describeProbe(last)}`);
}

function describeProbe(result: OperatorHttpProbeResult | undefined): string {
  if (!result) return "no probe ran";
  if (result.error) return `error ${result.error}`;
  const body = typeof result.body === "string" ? result.body : JSON.stringify(result.body);
  const clipped = body && body.length > 500 ? `${body.slice(0, 500)}…` : body;
  return `status ${result.status ?? "unknown"} body ${clipped ?? "(empty)"}`;
}
