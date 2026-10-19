import { parseHeader } from "./http-header";

type Matcher = (payload: Record<string, unknown>) => boolean;
type FetchJson = (url: string, authHeader: string) => Promise<Record<string, unknown>>;

export interface WaitForMatchOptions {
  readonly attempts: number;
  readonly authHeader: string;
  readonly intervalMs: number;
  readonly label: string;
  readonly matches: Matcher;
  readonly url: string;
}

export interface WaitForMatchDependencies {
  readonly fetchJson?: FetchJson;
  readonly sleep?: (ms: number) => Promise<void>;
}

export async function fetchRuntimeJson(url: string, authHeader: string): Promise<Record<string, unknown>> {
  const [headerName, headerValue] = parseHeader(authHeader);
  const response = await fetch(url, { headers: { [headerName]: headerValue } });
  const body = await response.text();
  if (!response.ok) throw new Error(`Runtime fetch failed with HTTP ${response.status}: ${body}`);
  const payload = JSON.parse(body);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Expected JSON object");
  return payload as Record<string, unknown>;
}

export async function waitForRuntimeMatch(
  options: WaitForMatchOptions,
  dependencies: WaitForMatchDependencies = {},
): Promise<Record<string, unknown>> {
  const fetchJson = dependencies.fetchJson ?? fetchRuntimeJson;
  const sleep = dependencies.sleep ?? ((ms) => Bun.sleep(ms));

  for (let attempt = 0; attempt < options.attempts; attempt += 1) {
    let payload: Record<string, unknown> | undefined;
    try {
      payload = await fetchJson(options.url, options.authHeader);
    } catch {
      // Proof polling tolerates transient Runtime unavailability until attempts are exhausted.
    }
    if (payload && options.matches(payload)) return payload;
    await sleep(options.intervalMs);
  }

  throw new Error(`Timed out waiting for ${options.label}`);
}
