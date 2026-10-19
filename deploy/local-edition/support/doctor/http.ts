import type { HttpFetch } from "./types";

export async function defaultHttpFetch(
  url: string,
  init: { method?: string; timeoutMs?: number; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; body: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), init.timeoutMs ?? 3000);
  try {
    const response = await fetch(url, {
      method: init.method ?? "GET",
      headers: init.headers,
      body: init.body,
      signal: controller.signal,
    });
    const body = await response.text();
    return { status: response.status, body };
  } finally {
    clearTimeout(timeoutId);
  }
}
