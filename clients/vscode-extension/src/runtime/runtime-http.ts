import { messageFromError } from "../shared/errors";

// Every Runtime request is bounded so a hung or missing Runtime cannot freeze
// the chat view. One canonical timeout for all client HTTP calls.
const RUNTIME_REQUEST_TIMEOUT_MS = 5000;

// Error response bodies are surfaced in the transcript for diagnosis, so they
// are trimmed to a sane length first.
const HTTP_ERROR_BODY_MAX_LENGTH = 500;

type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

// A single non-throwing result type for every Runtime call. Control flow is
// driven by inspecting `kind`, never by catching exceptions higher up.
export type HttpOutcome =
  | { readonly kind: "ok"; readonly status: number; readonly json: unknown }
  | { readonly kind: "http-error"; readonly status: number; readonly body: string }
  | { readonly kind: "non-json"; readonly status: number }
  | { readonly kind: "timeout" }
  | { readonly kind: "network-error"; readonly detail: string };

function authHeaders(token: string | undefined): Record<string, string> {
  return token === undefined ? {} : { authorization: `Bearer ${token}` };
}

function truncateBody(body: string): string {
  const trimmed = body.trim();
  if (trimmed.length <= HTTP_ERROR_BODY_MAX_LENGTH) {
    return trimmed;
  }
  return `${trimmed.slice(0, HTTP_ERROR_BODY_MAX_LENGTH)}…`;
}

async function requestJson(url: URL, init: FetchInit): Promise<HttpOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, RUNTIME_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();

    if (!response.ok) {
      return { kind: "http-error", status: response.status, body: truncateBody(text) };
    }
    if (text.length === 0) {
      return { kind: "ok", status: response.status, json: {} };
    }
    try {
      const json: unknown = JSON.parse(text);
      return { kind: "ok", status: response.status, json };
    } catch {
      return { kind: "non-json", status: response.status };
    }
  } catch (error) {
    if (controller.signal.aborted) {
      return { kind: "timeout" };
    }
    return { kind: "network-error", detail: messageFromError(error) };
  } finally {
    clearTimeout(timer);
  }
}

export function getJson(url: URL, token?: string): Promise<HttpOutcome> {
  return requestJson(url, { method: "GET", headers: authHeaders(token) });
}

export function postJson(url: URL, body: unknown, token?: string): Promise<HttpOutcome> {
  return requestJson(url, {
    method: "POST",
    headers: { ...authHeaders(token), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
