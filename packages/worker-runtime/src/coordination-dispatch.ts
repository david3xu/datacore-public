import {
  RUNTIME_DISPATCH_INTENT_CLAIMS_PATH,
  RUNTIME_DISPATCH_INTENT_SPAWN_ATTEMPTS_PATH,
  RUNTIME_DISPATCH_INTENTS_PATH,
  RUNTIME_EVENTS_PATH,
} from "@datacore/runtime-contracts";
import {
  collectLogSecretsFromEnv,
  redactLiteralSecrets,
  redactLogValue,
} from "@datacore/workspace-tooling/secret-redaction";

import {
  parseRuntimeHttpJsonBody,
  readWorkerRuntimeHttpJson,
  runtimeBearerHeaders,
  runtimeTarget,
  writeWorkerRuntimeHttpJson,
} from "./runtime-http.ts";

/**
 * Coordination dispatch transport for the host worker bridge (ADR 0027).
 *
 * This module exists because the bridge must not own Runtime event-API behavior
 * (deployTopology boundary). The same reasoning already puts worker_session
 * appends in `appendWorkerSessionEvent` rather than in the bridge, and dispatch
 * intents follow it.
 *
 * ## Why outcomes are authored as the bridge, not forwarded as the worker
 *
 * Session events forward identity so the event reads as the worker's own
 * statement. Dispatch outcomes deliberately do not, for two reasons:
 *
 * 1. **Accuracy.** `coordination_dispatched` from the bridge asserts "I spawned
 *    this process". That is the bridge's observation. The worker has not acted
 *    yet, so attributing the claim to the worker would put words in its mouth.
 *    Under the retired push path the event meant "the wrapper exited zero",
 *    which was likewise the dispatcher speaking, not the worker.
 * 2. **Least privilege.** Forwarding requires the `forward_identity` scope, which
 *    would let the bridge author events as any agent. A bridge that cannot forward
 *    cannot impersonate, and it does not need to.
 *
 * Per-worker attribution is not lost: `context.target_agent` carries the worker
 * agent id on every outcome, which is where consumers should read it from.
 */

type CoordinationOutcomeType =
  | "coordination_dispatched"
  | "coordination_failed";

interface RuntimeConnection {
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
}

interface AppendCoordinationOutcomeEventInput extends RuntimeConnection {
  readonly content: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly project: string;
  /** Must match the identity the bearer token was issued to. */
  readonly source: string;
  readonly type: CoordinationOutcomeType;
}

interface ListUnclaimedDispatchIntentsInput extends RuntimeConnection {
  readonly limit: number;
  readonly project?: string;
}

interface ClaimDispatchIntentInput extends RuntimeConnection {
  readonly intentId: string;
  readonly project: string;
}

interface RecordDispatchIntentSpawnAttemptInput extends RuntimeConnection {
  readonly intentId: string;
}

interface RuntimeJsonResult {
  readonly body: unknown;
  readonly status: number;
}

export async function appendCoordinationOutcomeEvent(
  input: AppendCoordinationOutcomeEventInput,
): Promise<void> {
  const secrets = [...collectLogSecretsFromEnv(), input.runtimeToken];
  const result = await writeWorkerRuntimeHttpJson(
    runtimeTarget(input.runtimeUrl, RUNTIME_EVENTS_PATH).href,
    {
      headers: runtimeBearerHeaders(input.runtimeToken),
      method: "POST",
      payload: {
        content: redactLiteralSecrets(input.content, secrets),
        context: redactLogValue(input.context, secrets),
        project: input.project,
        source: input.source,
        type: input.type,
      },
    },
  );

  // writeWorkerRuntimeHttpJson RETURNS the status rather than throwing on it, so
  // discarding the result -- which this function used to do -- meant a rejected
  // write was indistinguishable from a successful one. Coordination outcomes are
  // exactly the wrong place for that: Runtime schema-validates the context of
  // coordination_failed (it requires attempt, executor_id, failure_class,
  // lease_id, work_id and work_kind), so a caller that omits one gets a 4xx, sees
  // a resolved promise, and logs that it recorded a failure it did not record.
  // Observed 2026-08-26: a dispatch-failure guard reported success twice while
  // Runtime held no such event, which let the re-dispatch loop it was written to
  // stop keep running.
  //
  // Throwing is safe for the existing caller: the poller wraps this in
  // appendOutcomeSafely, which catches and logs dispatch_intent_poll_outcome_write_failed.
  // A loud log beats a false success.
  if (result.status < 200 || result.status >= 300) {
    throw new Error(
      `Runtime rejected ${input.type} for project ${input.project} `
        + `with status ${result.status}: ${result.bodyText.slice(0, 300)}`,
    );
  }
}

export async function listUnclaimedDispatchIntents(
  input: ListUnclaimedDispatchIntentsInput,
): Promise<RuntimeJsonResult> {
  const target = runtimeTarget(input.runtimeUrl, RUNTIME_DISPATCH_INTENTS_PATH);
  target.searchParams.set("limit", String(input.limit));
  if (input.project) {
    target.searchParams.set("project", input.project);
  }
  const result = await readWorkerRuntimeHttpJson(target.href, {
    headers: runtimeBearerHeaders(input.runtimeToken),
  });
  return { body: parseRuntimeHttpJsonBody(result.bodyText), status: result.status };
}

export async function claimDispatchIntent(
  input: ClaimDispatchIntentInput,
): Promise<RuntimeJsonResult> {
  const result = await writeWorkerRuntimeHttpJson(
    runtimeTarget(input.runtimeUrl, RUNTIME_DISPATCH_INTENT_CLAIMS_PATH).href,
    {
      headers: runtimeBearerHeaders(input.runtimeToken),
      method: "POST",
      payload: { intent_id: input.intentId, project: input.project },
    },
  );
  return { body: parseRuntimeHttpJsonBody(result.bodyText), status: result.status };
}

export async function recordDispatchIntentSpawnAttempt(
  input: RecordDispatchIntentSpawnAttemptInput,
): Promise<RuntimeJsonResult> {
  const result = await writeWorkerRuntimeHttpJson(
    runtimeTarget(input.runtimeUrl, RUNTIME_DISPATCH_INTENT_SPAWN_ATTEMPTS_PATH).href,
    {
      headers: runtimeBearerHeaders(input.runtimeToken),
      method: "POST",
      payload: { intent_id: input.intentId },
    },
  );
  return { body: parseRuntimeHttpJsonBody(result.bodyText), status: result.status };
}
