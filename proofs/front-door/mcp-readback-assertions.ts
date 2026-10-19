import type { JsonObject } from "./common";
import { categorySet, environmentValue, fail, jsonObjectOrEmpty, resultContent, reviewerIsolationReason } from "./common";

export function assertPositiveMcpReadback(payload: JsonObject, implementationAgent = environmentValue("IMPLEMENTATION_AGENT"), reviewAgent = environmentValue("REVIEW_AGENT")): void {
  const content = resultContent(payload);
  if (content.current_assigned_to !== implementationAgent) fail("Positive team-state readback did not preserve the implementation assignee.");
  const latest = jsonObjectOrEmpty(content.latest_action_request);
  if (latest.action !== "delegate") fail("Positive team-state readback did not surface delegate as the latest action.");
  if (latest.requested_assigned_to !== reviewAgent) fail("Positive team-state readback did not preserve the review assignee.");
}

export function assertNegativeMcpReadback(payload: JsonObject, implementationAgent = environmentValue("IMPLEMENTATION_AGENT")): void {
  const content = resultContent(payload);
  const wake = jsonObjectOrEmpty(content.wake_readiness);
  if (wake.state !== "no_eligible_worker") fail("Negative team-state readback did not surface no_eligible_worker.");
  if (wake.blocked_agent_id !== implementationAgent) fail("Negative team-state readback did not preserve the blocked implementation agent.");
  if (!String(wake.reason ?? "").includes(reviewerIsolationReason)) fail("Negative team-state readback did not preserve the reviewer-isolation reason.");
}

export function assertDecisionBlockedMcpReadback(payload: JsonObject): void {
  const content = resultContent(payload);
  if (content.phase !== "implementation") fail("Decision-blocked task did not preserve phase=implementation.");
  if (content.status !== "blocked") fail("Decision-blocked task should remain blocked.");
  const lifecycle = jsonObjectOrEmpty(content.lifecycle_readiness);
  if (lifecycle.ready !== false) fail("Decision-blocked lifecycle_readiness.ready should be false.");
  const categories = categorySet(lifecycle);
  const missing = ["missing_decision_readiness", "task_blocked"].filter((category) => !categories.has(category));
  if (missing.length > 0) fail(`Decision-blocked task was missing lifecycle blockers: ${JSON.stringify(missing)}`);
  if (!String(lifecycle.summary ?? "").includes("decision_ref or linked design/decision task")) fail("Decision-blocked task did not surface the expected Runtime summary.");
}

export function assertReworkVerdictMcpReadback(payload: JsonObject): void {
  const content = resultContent(payload);
  const latest = jsonObjectOrEmpty(content.latest_review_verdict);
  if (latest.verdict !== "rework_requested") fail("Review verdict readback did not preserve verdict=rework_requested.");
  if (!Array.isArray(latest.evidence) || !latest.evidence.includes("review_note")) fail("Review verdict readback did not preserve evidence=review_note.");
  const categories = categorySet(jsonObjectOrEmpty(content.lifecycle_readiness));
  if (categories.has("missing_review_verdict")) fail("Review verdict readback still reported missing_review_verdict after verdict write.");
}
