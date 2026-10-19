import {
  assertMcpToolsAvailable,
  type AssertMcpToolsAvailableResult,
} from "@datacore/operator-diagnostics/basic-local-entry";
import {
  MCP_TOOL_CLOSE_PLANNING_LEDGER,
  MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
  MCP_TOOL_GET_PLANNING_LEDGERS,
  MCP_TOOL_LINK_PLANNING_LEDGER,
  MCP_TOOL_LOG_EVENT,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_REVISE_PLANNING_LEDGER,
  MCP_TOOL_START_LIFECYCLE_WORK,
  MCP_TOOL_UPDATE_TASK,
} from "@datacore/runtime-contracts/runtime-mcp";
import type { McpSurfaceCheckMetrics, PreflightResult, ProofOptions } from "./types";

/**
 * The set of MCP tools the auto-workflow lifecycle (run-proof.ts) actually
 * calls. Sourced from `@datacore/runtime-contracts/runtime-mcp` constants
 * — NEVER inline literals — per the rule the plan's revision-6 self-audit
 * established and revision-2 of the developer-instructions doc codified.
 *
 * If `run-proof.ts` ever calls a new MCP tool, it must be added here so
 * the preflight catches "runtime is behind the contract" before the
 * lifecycle starts.
 */
export const AUTO_WORKFLOW_REQUIRED_MCP_TOOLS = [
  MCP_TOOL_START_LIFECYCLE_WORK,
  MCP_TOOL_REVISE_PLANNING_LEDGER,
  MCP_TOOL_UPDATE_TASK,
  MCP_TOOL_LINK_PLANNING_LEDGER,
  MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_LOG_EVENT,
  MCP_TOOL_CLOSE_PLANNING_LEDGER,
  MCP_TOOL_GET_PLANNING_LEDGERS,
] as const;

/**
 * Failure-mode category prefix on every preflight error so a future
 * operator (or test) can grep the message and tell which stage failed
 * without having to parse the rest of the diagnostic.
 */
export const PREFLIGHT_FAILURE_PREFIX = {
  mcpSurface: "[preflight: mcp-surface]",
} as const;

/**
 * Injectable dependencies for {@link runPreflight}. Production callers
 * leave them undefined and get the real implementations; tests pass
 * mocks to verify invocation order and per-stage error paths.
 */
export interface PreflightDependencies {
  readonly assertMcpToolsAvailableImpl?: typeof assertMcpToolsAvailable;
  /** Override the now-clock used to measure mcp-surface check duration. */
  readonly nowMs?: () => number;
  /** Stream-style logger for human-readable progress lines. Defaults
   * to console.error so JSON stdout output stays clean. */
  readonly logger?: (message: string) => void;
}

export interface RunPreflightOptions {
  readonly args: ProofOptions;
  readonly deps?: PreflightDependencies;
  /** Required-tools override for tests. Production callers omit and
   * get {@link AUTO_WORKFLOW_REQUIRED_MCP_TOOLS}. */
  readonly requiredTools?: readonly string[];
}

async function runMcpSurfaceStage(args: {
  readonly runtimeUrl: string;
  readonly token: string;
  readonly requiredTools: readonly string[];
  readonly deps: PreflightDependencies;
}): Promise<McpSurfaceCheckMetrics> {
  const impl = args.deps.assertMcpToolsAvailableImpl ?? assertMcpToolsAvailable;
  const now = args.deps.nowMs ?? (() => Date.now());
  const startedAt = now();
  const result: AssertMcpToolsAvailableResult = await impl({
    runtimeMcpUrl: args.runtimeUrl,
    token: args.token,
    requiredTools: args.requiredTools,
  });
  const durationMs = now() - startedAt;

  switch (result.status) {
    case "ok":
      return { availableToolCount: result.availableTools.length, durationMs };
    case "missing-tools":
      throw new Error(
        `${PREFLIGHT_FAILURE_PREFIX.mcpSurface} runtime at ${args.runtimeUrl} is missing ${result.missing.length} required tool(s): ` +
          `[${result.missing.join(", ")}]. ${result.remediation}`,
      );
    case "request-failed": {
      const httpFragment = result.httpStatus === null ? "no HTTP status (transport-level failure)" : `HTTP ${result.httpStatus}`;
      throw new Error(
        `${PREFLIGHT_FAILURE_PREFIX.mcpSurface} request to ${args.runtimeUrl} failed (${httpFragment}): ${result.diagnostic}`,
      );
    }
    case "malformed-response":
      throw new Error(
        `${PREFLIGHT_FAILURE_PREFIX.mcpSurface} ${args.runtimeUrl} returned a malformed response: ${result.diagnostic} ` +
          `Body (truncated): ${result.raw}`,
      );
  }
}

/**
 * Run the pre-lifecycle preflight: assert every required MCP tool is
 * available at the already-resolved runtime URL before any lifecycle call
 * is made. Target resolution (local or hosted) happens entirely upstream,
 * in `parseOptions` — this stage never discovers or derives a target
 * itself, so there is no path by which a run silently ends up validating
 * a different target than the one it was configured with.
 *
 * Returns the same `ProofOptions` it was given, plus structured metadata
 * for the proof's JSON output.
 */
export async function runPreflight(opts: RunPreflightOptions): Promise<PreflightResult> {
  const args = opts.args;
  const deps = opts.deps ?? {};
  const requiredTools = opts.requiredTools ?? AUTO_WORKFLOW_REQUIRED_MCP_TOOLS;
  const log = deps.logger ?? ((msg: string) => console.error(msg));

  log(`preflight: asserting ${requiredTools.length} required MCP tool(s) are available at ${args.runtimeUrl}...`);
  const surfaceCheck = await runMcpSurfaceStage({ runtimeUrl: args.runtimeUrl, token: args.token, requiredTools, deps });
  log(`preflight: MCP surface check passed (${surfaceCheck.availableToolCount} tools available, ${surfaceCheck.durationMs}ms).`);

  return {
    proofOptions: args,
    mcpSurfaceCheck: surfaceCheck,
  };
}
