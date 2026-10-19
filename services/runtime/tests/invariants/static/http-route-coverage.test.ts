/**
 * Invariant: every HTTP route the runtime answers is published in
 * `contracts/http/openapi.yaml`. Source of truth for the runtime side
 * is the route registry at `src/platform/contracts/endpoints.ts`; the
 * test reflects the registry rather than parsing the dispatcher source.
 *
 * Source: `docs/archive/reviews/issues/slices-1-6-issues.md` L5; the general
 * principle that the published contract equals the runtime surface (ADR
 * 0003).
 *
 * Status: ENFORCED. Adding a route to the registry without updating
 * OpenAPI fails CI. Adding a route to OpenAPI without registering it
 * also fails (covered by the parity test in `tests/platform/`).
 */

import { describe, expect, test } from "bun:test";

import {
  registeredOpenApiOperations,
  registeredOpenApiPaths,
} from "../../../src/platform/contracts/endpoints.ts";
import {
  openApiOperations as publishedOpenApiOperations,
  openApiRoutes as publishedOpenApiRoutes,
} from "../../_support/openapi.ts";

describe("invariant: HTTP runtime surface equals published OpenAPI surface", () => {
  test("every registered runtime route is in OpenAPI", () => {
    const runtimeRoutes = registeredOpenApiPaths();
    const openApiRoutes = publishedOpenApiRoutes();

    expect(runtimeRoutes.size).toBeGreaterThan(0);
    expect(openApiRoutes.size).toBeGreaterThan(0);

    const missing = [...runtimeRoutes].filter((r) => !openApiRoutes.has(r)).sort();
    expect(missing).toEqual([]);
  });

  test("every registered runtime operation is in OpenAPI", () => {
    const runtimeOperations = registeredOpenApiOperations();
    const openApiOperationsSet = publishedOpenApiOperations();

    expect(runtimeOperations.size).toBeGreaterThan(0);
    expect(openApiOperationsSet.size).toBeGreaterThan(0);

    const missing = [...runtimeOperations]
      .filter((r) => !openApiOperationsSet.has(r))
      .sort();
    expect(missing).toEqual([]);
  });
});
