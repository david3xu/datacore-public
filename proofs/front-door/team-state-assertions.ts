import type { JsonObject } from "./common";
import { categorySet, environmentValue, fail, jsonObjectOrEmpty, reviewerIsolationReason } from "./common";

export function assertPositiveTeamState(payload: JsonObject, reviewAgent = environmentValue("REVIEW_AGENT")): void {
  if (payload.status !== "in_progress") fail("Positive team-state status did not reach in_progress.");
  const latest = jsonObjectOrEmpty(payload.latest_action_request);
  if (latest.action !== "delegate") fail("Positive team-state latest action was not delegate.");
  if (latest.requested_assigned_to !== reviewAgent) fail("Positive team-state requested_assigned_to did not preserve the review assignee.");
  if (payload.current_assigned_to !== reviewAgent) fail("Positive team-state current_assigned_to did not move to the delegated worker target.");
}

export function assertNegativeTeamState(payload: JsonObject, implementationAgent = environmentValue("IMPLEMENTATION_AGENT")): void {
  if (payload.status !== "created") fail("Negative team-state should remain created after escalation.");
  if (payload.phase !== "review") fail("Negative team-state phase should remain review.");
  if (payload.current_assigned_to !== implementationAgent) fail("Negative team-state current_assigned_to should remain the implementation agent.");
  const latest = jsonObjectOrEmpty(payload.latest_action_request);
  if (latest.action !== "review") fail("Negative team-state latest action was not review.");
  const wake = jsonObjectOrEmpty(payload.wake_readiness);
  if (wake.state !== "no_eligible_worker") fail("Negative team-state wake_readiness.state should be no_eligible_worker.");
  if (wake.blocked_agent_id !== implementationAgent) fail("Negative team-state blocked_agent_id should be the implementation agent.");
  if (!String(wake.reason ?? "").includes(reviewerIsolationReason)) fail("Negative team-state reason did not preserve reviewer-isolation explanation.");
}

export function assertReworkHttpTeamState(payload: JsonObject): void {
  if (payload.status !== "rework") fail("Rework team-state should be status=rework.");
  if (payload.phase !== "rework") fail("Rework team-state should be phase=rework.");
  const lifecycle = jsonObjectOrEmpty(payload.lifecycle_readiness);
  const categories = categorySet(lifecycle);
  if (!categories.has("active_rework")) fail("Rework team-state did not surface active_rework.");
  if (!String(lifecycle.summary ?? "").includes("Task is in rework")) fail("Rework team-state did not preserve the rework summary.");
}

export function assertCloseReadyHttpTeamState(payload: JsonObject): void {
  if (payload.status !== "assigned") fail("Close-ready team-state should be status=assigned.");
  if (payload.phase !== "close") fail("Close-ready team-state should be phase=close.");
  const wake = jsonObjectOrEmpty(payload.wake_readiness);
  const state = wake.state;
  const reason = String(wake.reason ?? "");
  const lifecycle = jsonObjectOrEmpty(payload.lifecycle_readiness);
  const categories = categorySet(lifecycle);
  if (state === "no_eligible_worker") {
    if (!reason.includes('phase "close"')) fail("Close-ready team-state did not explain the close-phase worker gap.");
    if (!categories.has("no_eligible_worker")) fail("Close-ready team-state did not surface no_eligible_worker in lifecycle_readiness.");
    return;
  }
  if (state === "leased") {
    if (!reason.includes("currently leased by")) fail("Close-ready team-state did not explain the active lease.");
    if (!String(lifecycle.summary ?? "").includes("ready for close")) fail("Close-ready team-state did not preserve the close-ready lifecycle summary under lease.");
    return;
  }
  fail("Close-ready team-state should surface either leased or no_eligible_worker.");
}
