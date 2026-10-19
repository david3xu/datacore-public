import type { JsonObject } from "@datacore/runtime-contracts/json";

export interface ProofOptions {
  readonly runtimeUrl: string;
  readonly token: string;
  readonly project: string;
  readonly source: string;
  readonly datacoreHome: string;
  readonly statusScriptPath: string;
  readonly bunPath: string;
  readonly matchingAssignedTo: string;
  readonly nonMatchingAssignedTo: string;
}

export interface ProjectionAssertResult {
  readonly path: string;
  readonly contract: string;
  readonly capability_count: number;
  readonly age_seconds: number;
}

export interface WakePreflightOutcome {
  readonly task_id: string;
  readonly assigned_to: string;
  readonly status: string;
  readonly reason: string | undefined;
  readonly remediation: string | undefined;
  readonly projection_version: string | undefined;
}

export interface CliTaskRow {
  readonly task_id: string;
  readonly dispatch_preflight?: { readonly status: string; readonly reason?: string };
}

export type ToolContent = JsonObject;
