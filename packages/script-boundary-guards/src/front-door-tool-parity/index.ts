import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  FRONT_DOOR_BUNDLE_TOOL_NAMES,
  FRONT_DOOR_UNGRANTED_CALL_SITE_BASELINE,
} from "./baseline.ts";

/**
 * Front-door MCP tool-bundle parity ratchet. See `./baseline.ts` for the
 * full rationale. This module is pure static analysis over `run.sh`'s text:
 * no server, no database, no environment variables.
 */

const RUN_SH_RELATIVE_PATH = "proofs/front-door/run.sh";

/** Matches `mcp_tool_call <id> "<tool_name>"` exactly as run.sh spells it. */
const MCP_TOOL_CALL_PATTERN = /mcp_tool_call\s+(\d+)\s+"([a-z_]+)"/g;

interface FrontDoorToolParityResult {
  readonly newUngrantedCallSites: readonly string[];
  readonly observedUngrantedCallSites: readonly string[];
  readonly staleBaselineEntries: readonly string[];
}

function extractCallSites(source: string): readonly { readonly requestId: string; readonly toolName: string }[] {
  const sites: { requestId: string; toolName: string }[] = [];
  for (const match of source.matchAll(MCP_TOOL_CALL_PATTERN)) {
    const [, requestId, toolName] = match;
    if (requestId && toolName) {
      sites.push({ requestId, toolName });
    }
  }
  return sites;
}

export function checkFrontDoorToolParity(repoRoot: string): FrontDoorToolParityResult {
  const source = readFileSync(join(repoRoot, RUN_SH_RELATIVE_PATH), "utf8");
  const granted = new Set(FRONT_DOOR_BUNDLE_TOOL_NAMES);

  const observed: string[] = [];
  for (const site of extractCallSites(source)) {
    if (!granted.has(site.toolName)) observed.push(`${site.requestId}:${site.toolName}`);
  }
  observed.sort();

  const baseline = new Set(FRONT_DOOR_UNGRANTED_CALL_SITE_BASELINE);
  const observedSet = new Set(observed);

  return {
    newUngrantedCallSites: observed.filter((entry) => !baseline.has(entry)),
    observedUngrantedCallSites: observed,
    staleBaselineEntries: FRONT_DOOR_UNGRANTED_CALL_SITE_BASELINE.filter(
      (entry) => !observedSet.has(entry),
    ),
  };
}
