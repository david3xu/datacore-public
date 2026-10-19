import { resolve } from "node:path";
import { stringField } from "./artifacts";
import type { JsonObject } from "./types";

export function createSummary(frontSummaryPath: string, frontSummary: JsonObject): JsonObject {
  return {
    status: "ok",
    proof: "human-to-ai-team-execution-flow",
    front_door_proof_summary_path: resolve(frontSummaryPath),
    project: stringField(frontSummary, "project"),
    sample_tasks: {
      front_door_delegated_task_id: stringField(frontSummary, "positive_task_id"),
      decision_gated_implementation_task_id: stringField(frontSummary, "lifecycle_rework_task_id"),
      rework_review_task_id: stringField(frontSummary, "lifecycle_rework_review_task_id"),
      approval_implementation_task_id: stringField(frontSummary, "lifecycle_approve_task_id"),
      approval_review_task_id: stringField(frontSummary, "lifecycle_approve_review_task_id"),
    },
    verified_steps: [
      "Claude Desktop style MCP config contains datacore",
      "Runtime MCP exposes front-door and lifecycle tools",
      "front door can read task team state",
      "Runtime blocks implementation without decision readiness",
      "front door can release decision-linked implementation work",
      "Coordinator dispatch/readback path is covered by front-door proof",
      "Runtime review verdict follow-through covers rework and approval",
      "close path requires and records Runtime truth before completion",
      "Gateway provider response shape and usage metrics are verified",
      "Gateway usage attribution is linked to the approved close task",
    ],
  };
}
