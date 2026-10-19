import { jsonResponse, readJsonObject } from "../http/index.js";
import {
  createValidationService,
  toSchemaValidationConfigurationError,
  type ValidationService,
} from "../validation/index.js";
import {
  toApiAuthenticatedIdentity,
  type AuthenticatedRequestIdentity,
  type IdentityService,
} from "./index.js";

export function handleResolveAuthIdentity(
  identity: AuthenticatedRequestIdentity,
): Response {
  return jsonResponse(toApiAuthenticatedIdentity(identity));
}

const validation: ValidationService = createValidationService();
const AGENT_CREATE_REQUEST_SCHEMA_KEY = "http/agent-create-request.json";
const AGENT_REVOKE_REQUEST_SCHEMA_KEY = "http/agent-revoke-request.json";

interface CreateAgentRequest {
  readonly agentId: string;
  readonly expiresInDays?: number;
  readonly scopes: readonly string[];
}

async function readCreateAgentRequest(request: Request): Promise<CreateAgentRequest> {
  const payload = await readJsonObject(request);
  const errors = validation.validateAgainst(AGENT_CREATE_REQUEST_SCHEMA_KEY, payload);
  if (errors.length > 0) {
    throw toSchemaValidationConfigurationError(errors, {
      fieldPathFormat: "json-pointer",
    });
  }
  // Ajv already confirmed the shape (agent_id: non-empty string, scopes:
  // string[]); these narrowings just give TypeScript what it already knows
  // to be true rather than re-deriving the same checks.
  const agentId = payload.agent_id as string;
  const scopes = payload.scopes as readonly string[];
  const expiresInDays = payload.expires_in_days as number | undefined;
  return { agentId, scopes, ...(expiresInDays !== undefined ? { expiresInDays } : {}) };
}

/**
 * C3: mints a new agent token over an authenticated HTTPS call. Gated by
 * requiredScopes: ["admin"] in endpoints.ts -- the caller must already hold
 * an admin-scoped per-agent token before this handler is ever reached; the
 * transitional shared key no longer carries admin. There is no additional
 * authorization check here because the scope gate already ran.
 *
 * Delegates straight to identityService.createAgent, the same platform
 * method the docker-exec-only `agent-create` CLI command calls -- this is
 * a second entry point onto existing, already-validated agent-creation
 * logic (duplicate-id rejection, scope normalization), not a parallel
 * implementation of it.
 */
export async function handleCreateAgent(
  request: Request,
  identityService: IdentityService,
): Promise<Response> {
  const { agentId, expiresInDays, scopes } = await readCreateAgentRequest(request);
  const agent = await identityService.createAgent({
    agentId,
    scopes,
    ...(expiresInDays !== undefined ? { expiresInDays } : {}),
  });
  return jsonResponse(
    {
      agent_id: agent.agentId,
      created_at: agent.createdAt,
      // null when the token never expires, so a caller can tell the two apart.
      expires_at: agent.expiresAt ?? null,
      scopes: agent.scopes,
      status: "ok",
      token: agent.token,
    },
    201,
  );
}

/**
 * Revokes an agent token over an authenticated HTTPS call (token lifecycle
 * proposal part A, approved 2026-09-25). Before this, revocation existed only
 * in the Runtime CLI, which on a hosted deployment needs an interactive
 * `az containerapp exec`, so a retired identity kept a working token.
 *
 * Gated by requiredScopes: ["admin"] in endpoints.ts, like minting; a
 * non-admin agent cannot revoke, not even itself. Delegates to
 * identityService.revokeAgent, the method the `agent-revoke` CLI calls:
 * unknown or already-revoked agents are a 404, and authentication already
 * refuses a revoked token because lookup is over active agents only. The
 * response carries no token material.
 */
export async function handleRevokeAgent(
  request: Request,
  identityService: IdentityService,
): Promise<Response> {
  const payload = await readJsonObject(request);
  const errors = validation.validateAgainst(AGENT_REVOKE_REQUEST_SCHEMA_KEY, payload);
  if (errors.length > 0) {
    throw toSchemaValidationConfigurationError(errors, {
      fieldPathFormat: "json-pointer",
    });
  }
  const agent = await identityService.revokeAgent(payload.agent_id as string);
  return jsonResponse({
    agent_id: agent.agentId,
    created_at: agent.createdAt,
    revoked_at: agent.revokedAt,
    scopes: agent.scopes,
    status: "revoked",
  });
}
