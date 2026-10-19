import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { StoredAgentCredential } from "../../adapters/storage/contract.js";
import { ConfigurationError, PermanentError } from "../errors/index.js";
import type {
  AgentScope,
  AuthenticatedRequestIdentity,
} from "./index.js";

const LEGACY_SHARED_AGENT_ID = "legacy-shared";

// Transitional read/write scopes only. Admin operations require a named
// per-agent token; see ADR 0029.
const LEGACY_SHARED_SCOPES: readonly AgentScope[] = [
  "events:read",
  "events:write",
  "tasks:read",
  "tasks:write",
  "facts:read",
  "facts:rebuild",
];

export function normalizeAgentId(value: string, parameter = "agent_id"): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new ConfigurationError(`"${parameter}" must be a non-empty string.`, 422, {
      parameter,
      value,
    });
  }

  return normalized;
}

function parseBearerToken(request: Request): string {
  const authorization = request.headers.get("authorization");
  if (!authorization) {
    throw new PermanentError("Unauthorized.", 401);
  }

  const [scheme, token, ...rest] = authorization.split(" ");
  if (
    typeof scheme !== "string" ||
    typeof token !== "string" ||
    rest.length > 0 ||
    scheme.toLowerCase() !== "bearer" ||
    !token
  ) {
    throw new PermanentError("Unauthorized.", 401);
  }

  return token;
}

function safeTokenEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return timingSafeEqual(leftBuffer, rightBuffer);
}

function readForwardedAgentId(request: Request): string | undefined {
  const value = request.headers.get("x-datacore-forwarded-agent");
  if (value === null) {
    return undefined;
  }

  return normalizeAgentId(value, "x-datacore-forwarded-agent");
}

function createTokenPrefix(agentId: string): string {
  const sanitized = agentId
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return sanitized || "agent";
}

export function createAgentToken(agentId: string): string {
  return `dc_${createTokenPrefix(agentId)}_${randomBytes(24).toString("hex")}`;
}

export function createAgentTokenDigest(token: string, encryptionKey: string): string {
  return createHmac("sha256", encryptionKey).update(token).digest("hex");
}

export async function authenticateAgentRequest(input: {
  readonly request: Request;
  readonly legacySharedApiKey: string;
  readonly encryptionKey: string;
  readonly findActiveAgentByTokenDigest: (tokenDigest: string) => Promise<StoredAgentCredential | null>;
  readonly normalizeAgentScopes: (scopes: readonly string[]) => readonly AgentScope[];
  readonly now?: () => Date;
}): Promise<AuthenticatedRequestIdentity> {
  const token = parseBearerToken(input.request);
  const forwardedAgentId = readForwardedAgentId(input.request);

  if (safeTokenEqual(token, input.legacySharedApiKey)) {
    if (forwardedAgentId) {
      throw new PermanentError(
        "Forwarded identity is unavailable for the legacy shared key.",
        403,
        {
          authenticated_agent_id: LEGACY_SHARED_AGENT_ID,
          header: "x-datacore-forwarded-agent",
        },
      );
    }

    return {
      authenticatedAgentId: LEGACY_SHARED_AGENT_ID,
      effectiveAgentId: LEGACY_SHARED_AGENT_ID,
      legacyShared: true,
      scopes: LEGACY_SHARED_SCOPES,
    };
  }

  const agent = await input.findActiveAgentByTokenDigest(
    createAgentTokenDigest(token, input.encryptionKey),
  );
  if (!agent) {
    throw new PermanentError("Unauthorized.", 401);
  }
  // Token lifecycle part C: an expiry, when the token has one, is final. A
  // token with no expiresAt (every token minted before expiry existed, and
  // worker tokens minted without a lifetime) never expires.
  if (agent.expiresAt !== undefined && (input.now?.() ?? new Date()).getTime() >= Date.parse(agent.expiresAt)) {
    throw new PermanentError(`Token for agent "${agent.agentId}" expired at ${agent.expiresAt}.`, 401, {
      agent_id: agent.agentId,
      expires_at: agent.expiresAt,
    });
  }

  const scopes = input.normalizeAgentScopes(agent.scopes);
  if (forwardedAgentId) {
    if (!scopes.includes("forward_identity")) {
      throw new PermanentError(
        "Forwarded identity requires the forward_identity scope.",
        403,
        {
          authenticated_agent_id: agent.agentId,
          header: "x-datacore-forwarded-agent",
        },
      );
    }

    return {
      authenticatedAgentId: agent.agentId,
      effectiveAgentId: forwardedAgentId,
      forwardedAgentId,
      legacyShared: false,
      scopes,
    };
  }

  return {
    authenticatedAgentId: agent.agentId,
    effectiveAgentId: agent.agentId,
    legacyShared: false,
    scopes,
  };
}
