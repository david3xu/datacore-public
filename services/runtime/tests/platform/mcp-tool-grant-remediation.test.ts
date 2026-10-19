import { describe, expect, test } from "bun:test";

import { assertMcpToolAllowedForBundles } from "../../src/platform/contracts/mcp-tools.ts";

/**
 * The remediation on a denied MCP tool call has to tell the caller something they
 * can act on. It used to say "switch to a write-capable lifecycle/operator
 * identity", which is circular when the caller already IS the lifecycle operator,
 * and untrue when no bundle grants the tool at all.
 *
 * Both were true of start_task on 2026-08-26: it is granted by no bundle, and the
 * message sent an operator to try the lifecycle-operator identity that had just
 * been refused. Two identities were tried before anyone read the grant tables.
 */
describe("MCP tool grant remediation names the bundles that actually grant the tool", () => {
  function denialFor(name: string, bundles: readonly string[]): Record<string, unknown> {
    try {
      assertMcpToolAllowedForBundles(name, bundles as never, "some-agent");
    } catch (error) {
      return (error as { readonly details?: Record<string, unknown> }).details
        ?? (error as unknown as { readonly detail?: Record<string, unknown> }).detail
        ?? {};
    }
    throw new Error(`expected ${name} to be denied for ${bundles.join(",")}`);
  }

  test("names the granting bundles when the tool is reachable from some bundle", () => {
    // get_tasks is granted by several bundles but not by graph_specialist, so the
    // denial should point at the ones that do grant it rather than at a role.
    const details = denialFor("get_tasks", ["graph_specialist"]);
    const remediation = details.remediation as Record<string, unknown>;
    const granting = remediation.granting_tool_bundles as readonly string[];

    expect(Array.isArray(granting)).toBe(true);
    expect(granting.length).toBeGreaterThan(0);
    for (const bundle of granting) {
      expect(String(remediation.action_required)).toContain(bundle);
    }
    // The old wording pointed at a role instead of a grant. It must not come back.
    expect(String(remediation.action_required)).not.toContain("write-capable lifecycle/operator identity");
  });

  test("says plainly that no bundle grants the tool, rather than suggesting another identity", () => {
    // start_task is the live case: granted by nothing, so switching identity is
    // not a remedy and telling someone to try one wastes their time.
    const details = denialFor("start_task", ["lifecycle_operator"]);
    const remediation = details.remediation as Record<string, unknown>;

    expect(remediation.granting_tool_bundles).toEqual([]);
    const action = String(remediation.action_required);
    expect(action).toContain("No MCP tool bundle grants");
    expect(action).toContain("switching identity will not help");
  });
});
