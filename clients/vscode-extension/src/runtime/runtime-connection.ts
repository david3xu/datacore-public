// Shared result types for Runtime connectivity and the task-backed chat
// fallback. These are plain data describing what the client observed; the
// controller turns them into transcript text and header headlines. Keeping
// them in their own module avoids an import cycle between the adapter, the
// capability helpers, and the controller.

export type RuntimeReadiness = "ready" | "degraded";

// Outcome of resolving the caller identity at GET /api/v1/auth/resolve.
// agentId is the Runtime effective agent id (not a secret) and is safe to
// show. The token value never appears here.
export type RuntimeAuthResult =
  | { readonly kind: "no-token" }
  | { readonly kind: "resolved"; readonly agentId: string }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "error"; readonly detail: string };

// Outcome of probing the Runtime. "reachable" means GET /health answered; the
// readiness and auth fields describe the follow-up GET /ready and identity
// checks.
export type RuntimeConnection =
  | { readonly kind: "not-configured" }
  | { readonly kind: "invalid-url"; readonly detail: string }
  | { readonly kind: "unreachable"; readonly url: string; readonly detail: string }
  | {
      readonly kind: "reachable";
      readonly url: string;
      readonly readiness: RuntimeReadiness;
      readonly auth: RuntimeAuthResult;
    };

// Outcome of the task-backed fallback through POST /api/v1/tasks. taskId is the
// client-generated id that was sent; eventId is the Runtime event id returned
// for the recorded task_start.
export type TaskFallbackOutcome =
  | { readonly kind: "created"; readonly taskId: string; readonly eventId: string }
  | { readonly kind: "missing-project" }
  | { readonly kind: "no-token" }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "unreachable"; readonly detail: string }
  | { readonly kind: "failed"; readonly detail: string };
