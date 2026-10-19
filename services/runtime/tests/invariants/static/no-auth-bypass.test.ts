import { describe, expect, test } from "bun:test";

import { ROUTE_TABLE } from "../../../src/platform/contracts/endpoints.ts";

const UNAUTHENTICATED_ROUTES = new Set([
  "GET /health",
  "GET /ready",
  "GET /version",
  "GET /metrics",
]);

describe("invariant: no route bypasses auth without an explicit allowlist entry", () => {
  test("only the shipped health/readiness/metrics routes are unauthenticated", () => {
    const unauthenticated = ROUTE_TABLE
      .filter((entry) => entry.authenticated === false)
      .map((entry) => `${entry.method} ${entry.openApiPath}`)
      .sort();

    expect(unauthenticated).toEqual([...UNAUTHENTICATED_ROUTES].sort());
  });
});
