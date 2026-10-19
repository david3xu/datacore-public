import type { StorageAdapter } from "../../adapters/storage/contract.js";
import { readOptionalString as readOptionalQueryString } from "@datacore/lifecycle-vocabulary";
import { PermanentError } from "../../platform/errors/index.js";
import { jsonResponse } from "../../platform/http/index.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import { parseOptionalIntegerQueryParameter } from "../shared/query.js";
import { readRequestJson } from "../shared/request-json.js";

/**
 * HTTP surface for dispatch intents (ADR 0027).
 *
 * Coordinator records a `coordination_dispatch_requested` event; the host worker
 * bridge polls the unclaimed list here and takes an exclusive claim before
 * spawning. This replaces the pushed `POST /dispatch` call, so the bridge needs
 * no inbound address.
 *
 * Fail closed: a claim conflict answers 409 rather than reassigning the claim,
 * because double-spawning two workers against one live git worktree is worse than
 * a missed dispatch.
 */

const STATUS_UNPROCESSABLE = 422;
const STATUS_CONFLICT = 409;
const STATUS_NOT_FOUND = 404;
const DEFAULT_INTENT_LIMIT = 20;
const MAX_INTENT_LIMIT = 100;
const DEFAULT_CLAIM_LEASE_SECONDS = 900;
const MIN_CLAIM_LEASE_SECONDS = 1;
const MAX_CLAIM_LEASE_SECONDS = 3600;

interface ClaimRequestBody {
  readonly intent_id?: unknown;
  readonly lease_seconds?: unknown;
  readonly project?: unknown;
}

function requiredBodyString(
  body: Record<string, unknown>,
  field: string,
): string {
  const value = body[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new PermanentError(
      `Field '${field}' must be a non-empty string.`,
      STATUS_UNPROCESSABLE,
      { field },
    );
  }
  return value.trim();
}

function resolveLeaseSeconds(body: Record<string, unknown>): number {
  const raw = (body as ClaimRequestBody).lease_seconds;
  if (raw === undefined) {
    return DEFAULT_CLAIM_LEASE_SECONDS;
  }
  if (
    typeof raw !== "number"
    || !Number.isInteger(raw)
    || raw < MIN_CLAIM_LEASE_SECONDS
    || raw > MAX_CLAIM_LEASE_SECONDS
  ) {
    throw new PermanentError(
      `Field 'lease_seconds' must be an integer between ${MIN_CLAIM_LEASE_SECONDS} and ${MAX_CLAIM_LEASE_SECONDS}.`,
      STATUS_UNPROCESSABLE,
      { field: "lease_seconds" },
    );
  }
  return raw;
}

async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const body = await readRequestJson(request);
  if (!isPlainObject(body)) {
    throw new PermanentError(
      "Request body must be a JSON object.",
      STATUS_UNPROCESSABLE,
      { field: "body" },
    );
  }
  return body as Record<string, unknown>;
}

export async function handleListUnclaimedDispatchIntents(
  request: Request,
  eventStore: StorageAdapter,
): Promise<Response> {
  const url = new URL(request.url);
  const requestedLimit = parseOptionalIntegerQueryParameter(
    url.searchParams.get("limit"),
    "limit",
  );
  if (
    requestedLimit !== undefined
    && (requestedLimit < 1 || requestedLimit > MAX_INTENT_LIMIT)
  ) {
    throw new PermanentError(
      `Query parameter 'limit' must be between 1 and ${MAX_INTENT_LIMIT}.`,
      STATUS_UNPROCESSABLE,
      { field: "limit" },
    );
  }
  const project = readOptionalQueryString(url.searchParams.get("project"));

  const intents = await eventStore.listUnclaimedDispatchIntents(
    project,
    requestedLimit ?? DEFAULT_INTENT_LIMIT,
  );

  return jsonResponse({
    count: intents.length,
    intents: intents.map((event) => ({
      content: event.content,
      context: event.context ?? {},
      event_id: event.eventId,
      project: event.project,
      source: event.source,
      timestamp: event.timestamp,
    })),
  });
}

export async function handleClaimDispatchIntent(
  request: Request,
  eventStore: StorageAdapter,
  claimantAgentId: string,
): Promise<Response> {
  const body = await readJsonObject(request);
  const intentId = requiredBodyString(body, "intent_id");
  const project = requiredBodyString(body, "project");
  const leaseSeconds = resolveLeaseSeconds(body);

  const claim = await eventStore.claimDispatchIntent({
    claimantAgentId,
    intentId,
    leaseSeconds,
    project,
  });

  if (!claim) {
    // Already claimed. Report who holds it so an operator inspecting a wedged
    // intent can see the claimant without a second call, and so the poller has
    // an unambiguous skip signal rather than a silent empty success.
    const existing = await eventStore.getDispatchIntentClaim(intentId);
    throw new PermanentError(
      "Dispatch intent is already claimed and claims are not reassigned.",
      STATUS_CONFLICT,
      {
        claimant_agent_id: existing?.claimantAgentId,
        field: "intent_id",
        intent_id: intentId,
        spawn_attempted_at: existing?.spawnAttemptedAt ?? null,
      },
    );
  }

  return jsonResponse({
    claimant_agent_id: claim.claimantAgentId,
    claimed_at: claim.claimedAt,
    expires_at: claim.expiresAt,
    intent_id: claim.intentId,
    project: claim.project,
    spawn_attempted_at: claim.spawnAttemptedAt,
  });
}

/**
 * Record that the claim holder attempted a spawn.
 *
 * This exists so a future re-claim path can refuse rather than assume the first
 * attempt failed, which is why the storage layer keeps the first timestamp instead
 * of overwriting it. Recording is idempotent: calling twice reports the original
 * attempt time rather than moving it.
 *
 * An unclaimed intent answers 404 rather than creating a claim implicitly. Claiming
 * must be an explicit act, because it is the step that makes double-spawning
 * impossible.
 */
export async function handleRecordDispatchIntentSpawnAttempt(
  request: Request,
  eventStore: StorageAdapter,
  callerAgentId: string,
): Promise<Response> {
  const body = await readJsonObject(request);
  const intentId = requiredBodyString(body, "intent_id");

  const existing = await eventStore.getDispatchIntentClaim(intentId);
  if (!existing) {
    throw new PermanentError(
      "Dispatch intent has no claim, so no spawn attempt can be recorded.",
      STATUS_NOT_FOUND,
      { field: "intent_id", intent_id: intentId },
    );
  }
  if (existing.claimantAgentId !== callerAgentId) {
    throw new PermanentError(
      "Only the claim holder may record a spawn attempt.",
      STATUS_CONFLICT,
      {
        claimant_agent_id: existing.claimantAgentId,
        field: "intent_id",
        intent_id: intentId,
      },
    );
  }

  const claim = await eventStore.recordDispatchIntentSpawnAttempt(intentId);
  if (!claim) {
    throw new PermanentError(
      "Dispatch intent claim disappeared while recording the spawn attempt.",
      STATUS_NOT_FOUND,
      { field: "intent_id", intent_id: intentId },
    );
  }

  return jsonResponse({
    claimant_agent_id: claim.claimantAgentId,
    claimed_at: claim.claimedAt,
    expires_at: claim.expiresAt,
    intent_id: claim.intentId,
    project: claim.project,
    spawn_attempted_at: claim.spawnAttemptedAt,
  });
}
