export interface ProofOptions {
  readonly runtimeUrl: string;
  readonly token: string;
  /** Must equal the identity --token was issued for; Runtime rejects a source mismatch. */
  readonly source: string;
  readonly project: string;
  readonly sampleCount: number;
  /** null means no threshold configured -- the gate is informational only. */
  readonly passUnderMs: number | null;
  readonly noGoAtMs: number | null;
}

export interface LatencyStats {
  readonly count: number;
  readonly minMs: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

export type LatencyVerdict = "pass" | "warn" | "no-go" | "no-threshold-configured";
