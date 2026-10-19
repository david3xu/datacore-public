import { describe, expect, test } from "bun:test";
import {
  MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR,
  MCP_TOOL_BUNDLE_FRONT_DOOR,
  MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
  MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
  MCP_TOOL_BUNDLE_REVIEW_WORKER,
} from "@datacore/runtime-contracts/runtime-mcp";

import { isDatacoreError } from "../../src/platform/errors/index.ts";
import { requiredMcpToolScopesForBundles } from "../../src/platform/contracts/mcp-tools.ts";

// Regression: install-bug #2 (2026-06-01). The install script in
// deploy/local-edition/support/install-datacore-local.ts hand-coded
// WORKER_TOKEN_SCOPES = "tasks:write,events:write". That string was a
// second source of truth for the same data as MCP_TOOL_BUNDLE_TABLE +
// MCP_TOOL_SCOPE_TABLE in services/runtime/src/platform/contracts/mcp-tools.ts.
//
// The two had drifted: the implementation_worker bundle requires
// {events:read, events:write, tasks:read, tasks:write, facts:read} via
// the canonical tool→scope mapping, but the install script only granted
// {events:write, tasks:write}. Local workers minted by install therefore
// could not call get_tasks, get_task_team_state, search, or warm_start.
//
// requiredMcpToolScopesForBundles() is the new single-source-of-truth
// helper. The install script must call this rather than hand-code the
// scope set. These tests pin the bundle scope contracts so a future
// addition to the bundle surfaces here, not in production.
describe("requiredMcpToolScopesForBundles", () => {
  test("implementation_worker bundle requires the full read+write surface", () => {
    const scopes = requiredMcpToolScopesForBundles([
      MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
    ]);
    expect(scopes).toEqual([
      "events:read",
      "events:write",
      "facts:read",
      "tasks:read",
      "tasks:write",
    ]);
  });

  test("review_worker bundle requires read+write surface for review handoff", () => {
    const scopes = requiredMcpToolScopesForBundles([
      MCP_TOOL_BUNDLE_REVIEW_WORKER,
    ]);
    expect(scopes).toEqual([
      "events:read",
      "facts:read",
      "tasks:read",
      "tasks:write",
    ]);
  });

  test("coordinator_operator bundle requires task read+write for the poller and claim path", () => {
    const scopes = requiredMcpToolScopesForBundles([
      MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR,
    ]);
    expect(scopes).toEqual([
      "events:read",
      "tasks:read",
      "tasks:write",
    ]);
  });

  test("front_door bundle covers planning ledger writes + task reads + search", () => {
    const scopes = requiredMcpToolScopesForBundles([
      MCP_TOOL_BUNDLE_FRONT_DOOR,
    ]);
    expect(scopes).toEqual([
      "events:read",
      "events:write",
      "facts:read",
      "tasks:read",
      "tasks:write",
    ]);
  });

  test("lifecycle_operator bundle covers recovery surface", () => {
    const scopes = requiredMcpToolScopesForBundles([
      MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
    ]);
    expect(scopes).toEqual([
      "events:read",
      "events:write",
      "tasks:read",
      "tasks:write",
    ]);
  });

  test("multiple bundles yield the union of their scope sets", () => {
    const single = requiredMcpToolScopesForBundles([
      MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
    ]);
    const both = requiredMcpToolScopesForBundles([
      MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
      MCP_TOOL_BUNDLE_REVIEW_WORKER,
    ]);
    // implementation_worker is a superset of review_worker's scopes
    // (implementation adds events:write that review doesn't have, but
    // every scope review has is also covered by implementation).
    expect(both).toEqual(single);
  });

  test("rejects an empty bundle list rather than returning an empty scope set", () => {
    // Privilege-relevant guard. An empty array almost always means
    // "the caller forgot to pass a bundle". Silently returning zero
    // scopes would mint zero-scope agent tokens that fail with
    // unauthenticated-looking errors at every tool call, hiding the
    // real bug.
    expect(() => requiredMcpToolScopesForBundles([])).toThrow();

    try {
      requiredMcpToolScopesForBundles([]);
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (isDatacoreError(error)) {
        expect(error.message).toContain("at least one bundle");
        expect(error.detail).toMatchObject({ parameter: "bundles" });
      }
    }
  });
});
