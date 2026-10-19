import { parseOptions } from "./args";
import { runPreflight } from "./preflight";
import { runAutoWorkflowProof } from "./run-proof";

export async function handleRunCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  if (command !== "run") return undefined;

  const args = parseOptions(rest);
  const preflight = await runPreflight({ args });
  const proofSummary = await runAutoWorkflowProof(preflight.proofOptions);

  // Surface preflight metadata in the proof's JSON output. Future debugging
  // can attribute slow runs to the surface check vs the lifecycle.
  const summary = {
    ...proofSummary,
    preflight: {
      mcp_surface_check: {
        available_tool_count: preflight.mcpSurfaceCheck.availableToolCount,
        duration_ms: preflight.mcpSurfaceCheck.durationMs,
      },
    },
  };

  console.log(JSON.stringify(summary, null, 2));
  return 0;
}
