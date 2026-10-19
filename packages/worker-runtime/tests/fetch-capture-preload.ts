import { appendFileSync } from "node:fs";

const captureFile = process.env.WORKER_RUNTIME_TEST_CAPTURE_FILE;
if (!captureFile) throw new Error("WORKER_RUNTIME_TEST_CAPTURE_FILE is required");

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  const bodyText = typeof init?.body === "string" ? init.body : "{}";
  appendFileSync(captureFile, `${JSON.stringify({
    authorization: new Headers(init?.headers).get("authorization"),
    body: JSON.parse(bodyText) as Record<string, unknown>,
    method,
    pathname: url.pathname,
  })}\n`);
  return new Response("{}", { status: method === "POST" ? 201 : 200 });
}) as typeof fetch;
