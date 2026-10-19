import { randomUUID } from "node:crypto";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";

/**
 * One real HTTP round trip: POST a minimal note event and measure wall-clock
 * time from request start to response body fully read. Throws on any non-2xx
 * so a failed sample aborts the run rather than silently skewing the stats.
 */
export async function measureOneAppend(
  runtimeUrl: string,
  token: string,
  source: string,
  project: string,
): Promise<number> {
  const url = new URL(RUNTIME_EVENTS_PATH, runtimeUrl);
  const started = performance.now();
  const response = await fetch(url, {
    body: JSON.stringify({
      content: `g7 append-latency probe ${randomUUID()}`,
      project,
      source,
      type: "note",
    }),
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });
  await response.text();
  const elapsedMs = performance.now() - started;

  if (!response.ok) {
    throw new Error(`append probe failed: HTTP ${response.status} from ${url.pathname}`);
  }
  return elapsedMs;
}
