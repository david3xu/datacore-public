import { checkEndpointLiterals } from "./index.ts";
import { rootDir } from "../shared/paths.ts";

const IMPORT_HINT = "import LOCAL_LOOPBACK_HOST from @datacore/workspace-tooling instead of writing the host inline";
const STALE_HINT = "remove the entry so the baseline shrinks as work lands rather than rotting";

/**
 * G1 endpoint-literal ratchet entry point (ADR 0025 Phase 0).
 *
 * Exists so the ratchet is reachable from a gate rather than only from its own
 * test file. Reusing a local proof as a hosted gate requires endpoint and
 * credential resolution to come from configuration; a proof still holding a
 * loopback literal produces a false pass or a misleading failure when pointed
 * at a hosted target, which is why this is a precondition and not housekeeping.
 */
export function endpointLiteralsMain(argv: readonly string[] = []): number {
  const result = checkEndpointLiterals(rootDir);

  if (argv.includes("--report")) {
    console.log("Endpoint-literal ratchet report");
    console.log(`Baselined files still holding a loopback literal: ${result.observed.length}`);
    for (const path of result.observed) {
      console.log(` - ${path}`);
    }
    return 0;
  }

  const failed = result.newLeaks.length > 0 || result.staleEntries.length > 0;
  if (failed) {
    console.error("Endpoint-literal ratchet drift detected.");
    for (const path of result.newLeaks) {
      console.error(` - ${path}: new loopback literal outside the baseline; ${IMPORT_HINT}`);
    }
    for (const path of result.staleEntries) {
      console.error(` - ${path}: baseline entry no longer holds a loopback literal; ${STALE_HINT}`);
    }
    return 1;
  }

  console.log(
    `Endpoint-literal ratchet: ok (${result.observed.length} baselined files hold a loopback literal, no new leaks, no stale entries).`,
  );
  return 0;
}

export const main = endpointLiteralsMain;
