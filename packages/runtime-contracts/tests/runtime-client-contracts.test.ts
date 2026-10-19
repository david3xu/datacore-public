import { describe, expect, test } from "bun:test";
import {
  mapRuntimeIdentityResponse,
  mapRuntimeTaskClaimResponse,
  mapRuntimeTaskTeamStateResponse,
  mapRuntimeWorkerSessionResponse,
} from "@datacore/runtime-contracts/runtime-client-contracts";

describe("@datacore/runtime-contracts Runtime client response contracts", () => {
test("maps runtime wire responses into stable client shapes", () => {
    expect(
      mapRuntimeIdentityResponse({
        authenticated_agent_id: "gateway-service",
        effective_agent_id: "codex-worker",
        forwarded_agent_id: "codex-worker",
        legacy_shared: false,
        scopes: ["events:write", "forward_identity"],
      }),
    ).toEqual({
      authenticatedAgentId: "gateway-service",
      effectiveAgentId: "codex-worker",
      forwardedAgentId: "codex-worker",
      legacyShared: false,
      scopes: ["events:write", "forward_identity"],
    });

    expect(
      mapRuntimeTaskClaimResponse({
        claimed_at: "2026-05-02T00:00:00.000Z",
        claimant_agent_id: "coordinator-agent",
        expires_at: "2026-05-02T00:05:00.000Z",
        lease_id: "lease-1",
        project: "pkg-runtime-contracts",
        released_at: null,
        task_id: "PKG-1",
        task_type: "implementation",
        work_kind: "task",
      }),
    ).toEqual({
      claimedAt: "2026-05-02T00:00:00.000Z",
      claimantAgentId: "coordinator-agent",
      expiresAt: "2026-05-02T00:05:00.000Z",
      leaseId: "lease-1",
      project: "pkg-runtime-contracts",
      releasedAt: undefined,
      taskId: "PKG-1",
      taskType: "implementation",
      workKind: "task",
    });

    expect(
      mapRuntimeWorkerSessionResponse({
        closed_at: null,
        event_id: "session-1",
        external_session_id: "codex-thread-1",
        last_resumed_at: "2026-05-02T00:05:00.000Z",
        last_used_at: "2026-05-02T00:06:00.000Z",
        opened_at: "2026-05-02T00:00:00.000Z",
        owner_agent: "codex",
        project: "pkg-runtime-contracts",
        resume_supported: true,
        state: "active",
        task_id: "PKG-1",
        tool: "codex",
        updated_at: "2026-05-02T00:06:00.000Z",
      }),
    ).toEqual({
      closedAt: undefined,
      eventId: "session-1",
      externalSessionId: "codex-thread-1",
      lastResumedAt: "2026-05-02T00:05:00.000Z",
      lastUsedAt: "2026-05-02T00:06:00.000Z",
      openedAt: "2026-05-02T00:00:00.000Z",
      ownerAgent: "codex",
      project: "pkg-runtime-contracts",
      resumeSupported: true,
      state: "active",
      taskId: "PKG-1",
      tool: "codex",
      updatedAt: "2026-05-02T00:06:00.000Z",
    });
  });
test("maps nested task team-state responses into the exported client contract", () => {
    const mapped = mapRuntimeTaskTeamStateResponse({
      current_assigned_to: "codex-worker",
      eligible_workers: [
        {
          agent_id: "codex-worker",
          cli: "codex",
          last_heartbeat_at: "2026-05-02T00:00:10.000Z",
          launcher: "codex-local",
          live: true,
          live_session_started_at: "2026-05-02T00:00:00.000Z",
          liveness_reason: "Worker heartbeat is fresh within 120 seconds.",
          liveness_state: "heartbeat_live",
          model_alias: "gpt-5.2-codex",
          registered: true,
          stale_after_seconds: 120,
        },
      ],
      latest_action_request: {
        action: "review",
        event_id: "action-1",
        requested_assigned_to: "reviewer-agent",
        source: "coordinator",
        timestamp: "2026-05-02T00:02:00.000Z",
      },
      latest_review_verdict: {
        content: "Looks good.",
        evidence: ["diff_link"],
        event_id: "verdict-1",
        source: "reviewer",
        timestamp: "2026-05-02T00:03:00.000Z",
        verdict: "approved",
      },
      lease: {
        claimed_at: "2026-05-02T00:01:00.000Z",
        claimant_agent_id: "coordinator",
        expires_at: "2026-05-02T00:06:00.000Z",
        lease_id: "lease-1",
        project: "pkg-runtime-contracts",
        released_at: null,
        task_id: "PKG-1",
        task_type: "implementation",
        work_kind: "task",
      },
      lifecycle_readiness: {
        blockers: [
          {
            category: "missing_required_evidence",
            escalation_reason: "executor profile missing",
            missing_evidence: ["review_note"],
            reason: "Review note still missing.",
            related_task_id: "PKG-REVIEW-1",
          },
        ],
        ready: false,
        summary: "Review note still missing.",
      },
      phase: "review",
      project: "pkg-runtime-contracts",
      review_for: "PKG-1",
      rework_of: null,
      status: "in_progress",
      summary: "Review package-owned runtime client contract proof",
      task_id: "PKG-REVIEW-1",
      wake_readiness: {
        blocked_agent_id: "codex-worker",
        reason: "Task is leased.",
        state: "leased",
      },
    });

    expect(mapped).toEqual({
      currentAssignedTo: "codex-worker",
      eligibleWorkers: [
        {
          agentId: "codex-worker",
          cli: "codex",
          lastHeartbeatAt: "2026-05-02T00:00:10.000Z",
          launcher: "codex-local",
          live: true,
          liveSessionStartedAt: "2026-05-02T00:00:00.000Z",
          livenessReason: "Worker heartbeat is fresh within 120 seconds.",
          livenessState: "heartbeat_live",
          modelAlias: "gpt-5.2-codex",
          registered: true,
          staleAfterSeconds: 120,
        },
      ],
      latestActionRequest: {
        action: "review",
        eventId: "action-1",
        requestedAssignedTo: "reviewer-agent",
        source: "coordinator",
        timestamp: "2026-05-02T00:02:00.000Z",
      },
      latestReviewVerdict: {
        content: "Looks good.",
        evidence: ["diff_link"],
        eventId: "verdict-1",
        source: "reviewer",
        timestamp: "2026-05-02T00:03:00.000Z",
        verdict: "approved",
      },
      lease: {
        claimedAt: "2026-05-02T00:01:00.000Z",
        claimantAgentId: "coordinator",
        expiresAt: "2026-05-02T00:06:00.000Z",
        leaseId: "lease-1",
        project: "pkg-runtime-contracts",
        releasedAt: undefined,
        taskId: "PKG-1",
        taskType: "implementation",
        workKind: "task",
      },
      lifecycleReadiness: {
        blockers: [
          {
            category: "missing_required_evidence",
            escalationReason: "executor profile missing",
            missingEvidence: ["review_note"],
            reason: "Review note still missing.",
            relatedTaskId: "PKG-REVIEW-1",
          },
        ],
        ready: false,
        summary: "Review note still missing.",
      },
      phase: "review",
      project: "pkg-runtime-contracts",
      reviewFor: "PKG-1",
      reworkOf: undefined,
      status: "in_progress",
      summary: "Review package-owned runtime client contract proof",
      taskId: "PKG-REVIEW-1",
      wakeReadiness: {
        blockedAgentId: "codex-worker",
        reason: "Task is leased.",
        state: "leased",
      },
    });
  });
});
