import type { CliArgs } from "./common";
import { parseHeader } from "./http-header";
import { buildPayload } from "./payloads";

export interface SeedTaskHttpOptions {
  readonly apiBase: string;
  readonly authHeader: string;
  readonly values: CliArgs;
}

export async function seedTaskViaHttp(options: SeedTaskHttpOptions, fetchImpl: FetchLike = fetch): Promise<void> {
  const [headerName, headerValue] = parseHeader(options.authHeader);
  const response = await fetchImpl(`${options.apiBase}/tasks`, {
    method: "POST",
    headers: {
      [headerName]: headerValue,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildPayload("seed-task", options.values)),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Runtime seed-task request failed with HTTP ${response.status}: ${body}`);
  }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
