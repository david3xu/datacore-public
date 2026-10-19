import { abortSignalForTimeout } from "@datacore/workspace-tooling/time";

export interface WorkerRuntimeHttpJsonReadOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
}

export interface WorkerRuntimeHttpJsonReadResult {
  readonly bodyText: string;
  readonly status: number;
}

export interface WorkerRuntimeHttpJsonWriteOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly method: "PATCH" | "POST";
  readonly payload?: unknown;
  readonly timeoutMs?: number;
}

export interface WorkerRuntimeHttpJsonWriteResult {
  readonly bodyText: string;
  readonly status: number;
}

export function runtimeTarget(runtimeUrl: string, path: string): URL {
  return new URL(path, `${runtimeUrl.replace(/\/+$/u, "")}/`);
}

export function runtimeTimeoutMs(timeoutSeconds: number): number {
  return Math.max(1, timeoutSeconds) * 1000;
}

export function runtimeBearerHeaders(runtimeToken: string): Readonly<Record<string, string>> {
  return { Authorization: `Bearer ${runtimeToken}` };
}

export function parseRuntimeHttpJsonBody(bodyText: string): unknown {
  if (bodyText.trim().length === 0) return null;
  try {
    return JSON.parse(bodyText);
  } catch {
    return null;
  }
}

async function requestRuntimeHttpJson(
  url: string,
  init: RequestInit,
  timeoutMs: number | undefined,
): Promise<WorkerRuntimeHttpJsonReadResult> {
  const signal = abortSignalForTimeout(timeoutMs);
  const response = await fetch(url, { ...init, signal });
  return { status: response.status, bodyText: await response.text() };
}

export async function readWorkerRuntimeHttpJson(
  url: string,
  options: WorkerRuntimeHttpJsonReadOptions = {},
): Promise<WorkerRuntimeHttpJsonReadResult> {
  return requestRuntimeHttpJson(url, { headers: options.headers }, options.timeoutMs);
}

export async function writeWorkerRuntimeHttpJson(
  url: string,
  options: WorkerRuntimeHttpJsonWriteOptions,
): Promise<WorkerRuntimeHttpJsonWriteResult> {
  return requestRuntimeHttpJson(
    url,
    {
      method: options.method,
      headers: {
        "content-type": "application/json",
        ...(options.headers ?? {}),
      },
      body: options.payload === undefined ? undefined : JSON.stringify(options.payload),
    },
    options.timeoutMs,
  );
}
