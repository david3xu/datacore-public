export interface RuntimeTaskClaimResponse {
  readonly claimed_at: string;
  readonly claimant_agent_id: string;
  readonly expires_at: string;
  readonly lease_id: string;
  readonly project: string;
  readonly released_at?: string | null;
  readonly task_id: string;
  readonly task_type?: string | null;
  readonly work_kind: "task";
}

export interface RuntimeTaskClaim {
  readonly claimedAt: string;
  readonly claimantAgentId: string;
  readonly expiresAt: string;
  readonly leaseId: string;
  readonly project: string;
  readonly releasedAt?: string;
  readonly taskId: string;
  readonly taskType?: string;
  readonly workKind: "task";
}

export function mapRuntimeTaskClaimResponse(
  response: RuntimeTaskClaimResponse,
): RuntimeTaskClaim {
  return {
    claimedAt: response.claimed_at,
    claimantAgentId: response.claimant_agent_id,
    expiresAt: response.expires_at,
    leaseId: response.lease_id,
    project: response.project,
    releasedAt: response.released_at ?? undefined,
    taskId: response.task_id,
    taskType: response.task_type ?? undefined,
    workKind: response.work_kind,
  };
}
