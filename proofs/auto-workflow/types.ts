export interface ProofOptions {
  readonly assignedTo?: string;
  readonly project: string;
  readonly runtimeUrl: string;
  readonly source: string;
  readonly token: string;
}

export interface ClosedLedgerExpectation {
  readonly evidenceEventId: string;
  readonly implementationTaskId: string;
  readonly ledgerId: string;
  readonly lessonEventId: string;
  readonly reviewEventId: string;
  readonly reviewTaskId: string;
}

/**
 * Cost metadata for the MCP surface check, surfaced in the proof's
 * output so future debugging can attribute slow runs to the surface
 * check vs the lifecycle.
 */
export interface McpSurfaceCheckMetrics {
  readonly availableToolCount: number;
  readonly durationMs: number;
}

export interface PreflightResult {
  readonly proofOptions: ProofOptions;
  readonly mcpSurfaceCheck: McpSurfaceCheckMetrics;
}
