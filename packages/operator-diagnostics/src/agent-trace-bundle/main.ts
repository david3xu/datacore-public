/** CLI entry: bundle Datacore's workflow record plus each agent's run log. */

import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expandHomePath } from "@datacore/workspace-tooling/paths";
import { requireValue } from "@datacore/workspace-tooling/cli-args";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

import { buildAgentTraceBundle } from "./index.ts";

function argValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) return undefined;
  return requireValue(argv, index);
}

export async function main(argv: readonly string[] = []): Promise<number> {
  try {
    const project = argValue(argv, "--project") ?? process.env.DATACORE_PROJECT ?? "datacore-platform";
    const runtimeUrl = argValue(argv, "--runtime-url")
      ?? process.env.DATACORE_HTTP_BASE_URL
      ?? "http://127.0.0.1:53123";
    const runtimeToken = (
      argValue(argv, "--runtime-token")
      ?? process.env.DATACORE_RUNTIME_BEARER_TOKEN
      ?? ""
    ).trim();
    if (!runtimeToken) {
      console.error("Missing Runtime token. Pass --runtime-token or set DATACORE_RUNTIME_BEARER_TOKEN.");
      return 2;
    }
    // Each instance owns its bridge state directory. Exact embedded project/task
    // metadata now prevents a wrong instance's logs from being shipped, but a
    // fixed default would still turn an operator mistake into an empty/incomplete
    // bundle. There is no safe guess about which instance was intended.
    const explicitRunsDir = argValue(argv, "--runs-dir");
    const bridgeStateDir = process.env.DATACORE_WORKER_BRIDGE_STATE_DIR?.trim();
    const datacoreHome = process.env.DATACORE_HOME?.trim();
    const unresolvedRunsDir = explicitRunsDir
      ?? (bridgeStateDir ? join(expandHomePath(bridgeStateDir), "runs") : undefined)
      ?? (datacoreHome ? join(expandHomePath(datacoreHome), "host-worker-bridge", "runs") : undefined);
    if (unresolvedRunsDir === undefined) {
      console.error(
        "Cannot tell which instance's run logs to bundle. Pass --runs-dir, or set "
        + "DATACORE_WORKER_BRIDGE_STATE_DIR or DATACORE_HOME. Refusing to fall back to a "
        + "fixed path: that silently ships a different instance's sessions.",
      );
      return 2;
    }
    const runsDir = expandHomePath(unresolvedRunsDir);
    const outDir = expandHomePath(argValue(argv, "--out-dir")
      ?? join(process.cwd(), ".tmp", "agent-traces", `${project}-${new Date().toISOString().replace(/[:.]/g, "-")}`));

    mkdirSync(outDir, { recursive: true });
    const result = await buildAgentTraceBundle({ outDir, project, runsDir, runtimeToken, runtimeUrl });

    console.log(`agent-trace-bundle: ${result.eventCount} event(s), ${result.runLogCount}/${result.discoveredRunLogCount} run log(s) shipped, ${result.taskCount} task(s), ${result.renderedCount} trajectory file(s)`);
    console.log(`agent-trace-bundle: wrote ${result.outDir}`);
    if (result.excludedRunLogCount > 0) {
      console.error(`agent-trace-bundle: WARNING excluded ${result.excludedRunLogCount} run log(s) without exact project metadata; contents were not copied.`);
    }
    if (result.unassignedWorkflowEventCount > 0) {
      console.error(`agent-trace-bundle: WARNING ${result.unassignedWorkflowEventCount} task-scoped event(s) could not be joined; inspect MIGRATION-GAPS.md.`);
    }
    if (result.runLogCount === 0 && !existsSync(runsDir)) {
      console.error(`agent-trace-bundle: WARNING no run logs — ${runsDir} does not exist. Pass --runs-dir.`);
    }
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
