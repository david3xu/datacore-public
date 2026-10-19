import { describe, expect, test } from "bun:test";

import {
  BUN_MAX_IDLE_TIMEOUT_SECONDS,
  gatewayIdleTimeoutSeconds,
} from "../../src/http/server.ts";

// Bun's default idleTimeout (10 s) closed gateway requests that were still
// waiting on a provider allowed 30 s by DATACORE_GATEWAY_PROVIDER_TIMEOUT_MS.
describe("gateway idle timeout", () => {
  test("outlasts the provider wait, so a slow completion is not cut at the client", () => {
    for (const providerTimeoutMs of [5_000, 30_000, 120_000]) {
      expect(gatewayIdleTimeoutSeconds(providerTimeoutMs) * 1000).toBeGreaterThan(providerTimeoutMs);
    }
  });

  test("the 30 s default gets more than Bun's 10 s", () => {
    expect(gatewayIdleTimeoutSeconds(30_000)).toBeGreaterThan(10);
  });

  test("never exceeds what Bun accepts", () => {
    expect(gatewayIdleTimeoutSeconds(10_000_000)).toBe(BUN_MAX_IDLE_TIMEOUT_SECONDS);
  });
});
