import { describe, expect, test } from "bun:test";
import { probe } from "../../src/platform-live-inventory/probe.ts";

describe("platform live inventory", () => {
  test("probe returns parsed JSON for healthy endpoints", async () => {
    const originalFetch = globalThis.fetch;
    const url = "http://runtime.test/health";
    globalThis.fetch = (async (input) => {
      expect(String(input)).toBe(url);
      return Response.json({ ok: true });
    }) as typeof fetch;
    try {
      const result = await probe(url);
      expect(result.ok).toBe(true);
      expect(result.status_code).toBe(200);
      expect(result.body).toEqual({ ok: true });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("probe reports connection errors without throwing", async () => {
    const result = await probe("http://127.0.0.1:1/health");
    expect(result.ok).toBe(false);
    expect(typeof result.error).toBe("string");
  });
});
