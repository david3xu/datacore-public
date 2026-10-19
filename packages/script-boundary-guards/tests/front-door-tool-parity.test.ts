import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { checkFrontDoorToolParity } from "../src/front-door-tool-parity/index.ts";
import { FRONT_DOOR_UNGRANTED_CALL_SITE_BASELINE } from "../src/front-door-tool-parity/baseline.ts";

// Oracles anchored here. The repo root is three levels up from this test file.
const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const EXPECTED_BASELINE_SIZE = 17;

describe("front-door MCP tool-bundle parity ratchet", () => {
  const result = checkFrontDoorToolParity(REPO_ROOT);

  test("no new ungranted MCP tool calls outside the baseline", () => {
    // A failure here means run.sh gained a call to a tool the front_door
    // bundle does not grant. Either use a tool the bundle already grants, or
    // migrate this call site to the composed lifecycle tool that replaces
    // it (see MCP_TOOL_BUNDLE.frontDoor in
    // services/runtime/src/platform/contracts/mcp-tools.ts).
    expect(result.newUngrantedCallSites).toEqual([]);
  });

  test("baseline contains no stale entries", () => {
    // A failure here means a call site was migrated off start_task/
    // update_task/record_review_verdict but its baseline entry remains.
    // Remove the entry so the baseline shrinks as the migration lands.
    expect(result.staleBaselineEntries).toEqual([]);
  });

  test("the ratchet only tightens", () => {
    // Pins the direction of travel. Raising this number requires deleting
    // the assertion, which is a visible act in review rather than a silent
    // regression.
    expect(FRONT_DOOR_UNGRANTED_CALL_SITE_BASELINE.length).toBeLessThanOrEqual(
      EXPECTED_BASELINE_SIZE,
    );
  });
});
