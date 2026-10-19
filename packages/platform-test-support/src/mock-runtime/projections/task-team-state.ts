import {
  readOptionalString,
  readOptionalStringArray,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_STATUS,
  TASK_WAKE_READINESS_STATE,
} from "@datacore/lifecycle-vocabulary";

import { errorResponse, jsonResponse, readRequiredString } from "../helpers.ts";
import { MockRuntimeStore } from "../store/runtime-store.ts";
import { readProjectQuery } from "../query-params.ts";

export function listTaskTeamState(store: MockRuntimeStore, url: URL): Response {
  const project = readProjectQuery(url, store.defaultProject);
  const taskId = readRequiredString(url.searchParams.get("task_id"), "task_id");
  const task = store.tasks.get(store.taskKey(project, taskId));
  if (!task) {
    return errorResponse(404, "Task not found.");
  }

  const latestActionEvent = [...store.events]
    .filter((event) => event.project === project)
    .filter((event) => event.type === "task_action_request")
    .filter((event) => readOptionalString(event.context?.task_id) === taskId)
    .sort((left, right) => right.timestamp.localeCompare(left.timestamp))[0];
  const latestReviewVerdict = [...store.events]
    .filter((event) => event.project === project)
    .filter((event) => event.type === "task_review_verdict")
    .filter((event) => readOptionalString(event.context?.task_id) === taskId)
    .sort((left, right) => right.timestamp.localeCompare(left.timestamp))[0];

  const lease = store.leases.get(store.taskKey(project, taskId));
  const activeLease =
    lease && !lease.released_at && new Date(lease.expires_at).getTime() > Date.now()
      ? lease
      : undefined;

  const eligibleWorkers = task.assigned_to
    ? [
        {
          agent_id: task.assigned_to,
          live: false,
          registered: true,
        },
      ]
    : [];
  const lifecycleReadiness =
    task.status === TASK_STATUS.blocked
      ? {
          blockers: [
            {
              category: TASK_LIFECYCLE_BLOCKER_CATEGORY.taskBlocked,
              reason:
                "Task is currently marked blocked and will not progress until it is released.",
            },
          ],
          ready: false,
          summary: "Task is currently marked blocked and will not progress until it is released.",
        }
      : eligibleWorkers.length === 0
        ? {
            blockers: [
              {
                category: TASK_LIFECYCLE_BLOCKER_CATEGORY.noEligibleWorker,
                reason: "No registered workers are available in Datacore.",
              },
            ],
            ready: false,
            summary: "No registered workers are available in Datacore.",
          }
        : {
            blockers: [],
            ready: true,
            summary: "No Runtime lifecycle blocker is currently preventing progress.",
          };

  return jsonResponse({
    current_assigned_to: task.assigned_to ?? null,
    eligible_workers: eligibleWorkers,
    lifecycle_readiness: lifecycleReadiness,
    latest_action_request: latestActionEvent
      ? {
          action: readRequiredString(latestActionEvent.context?.action, "action"),
          event_id: latestActionEvent.event_id,
          requested_assigned_to:
            readOptionalString(latestActionEvent.context?.requested_assigned_to) ?? null,
          source: latestActionEvent.source,
          timestamp: latestActionEvent.timestamp,
        }
      : null,
    latest_review_verdict: latestReviewVerdict
      ? {
          content: latestReviewVerdict.content,
          evidence: readOptionalStringArray(latestReviewVerdict.context?.evidence),
          event_id: latestReviewVerdict.event_id,
          source: latestReviewVerdict.source,
          timestamp: latestReviewVerdict.timestamp,
          verdict: readRequiredString(
            latestReviewVerdict.context?.review_verdict,
            "review_verdict",
          ),
        }
      : null,
    lease: activeLease
      ? {
          claimed_at: activeLease.claimed_at,
          claimant_agent_id: activeLease.claimant_agent_id,
          expires_at: activeLease.expires_at,
          lease_id: activeLease.lease_id,
          project: activeLease.project,
          released_at: activeLease.released_at ?? null,
          task_id: activeLease.task_id,
          task_type: activeLease.task_type ?? null,
          work_kind: "task",
        }
      : null,
    phase: task.phase ?? null,
    project,
    review_for: task.review_for ?? null,
    rework_of: task.rework_of ?? null,
    status: task.status,
    summary: task.summary,
    task_id: task.task_id,
    wake_readiness: activeLease
      ? {
          blocked_agent_id: null,
          reason: `Task is currently leased by ${activeLease.claimant_agent_id} until ${activeLease.expires_at}.`,
          state: TASK_WAKE_READINESS_STATE.leased,
        }
      : eligibleWorkers.length > 0
        ? {
            blocked_agent_id: null,
            reason: "1 eligible worker matches the current lifecycle state.",
            state: TASK_WAKE_READINESS_STATE.ready,
          }
        : {
            blocked_agent_id: null,
            reason: "No registered workers are available in Datacore.",
            state: TASK_WAKE_READINESS_STATE.noEligibleWorker,
          },
  });
}
