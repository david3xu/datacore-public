import type { RuntimeConfig } from "../config/index.js";
import type {
  StorageAdapter,
  StoredAgentRecord,
} from "../../adapters/storage/contract.js";
import { ConfigurationError, PermanentError } from "../errors/index.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import {
  authenticateAgentRequest,
  createAgentToken,
  createAgentTokenDigest,
  normalizeAgentId,
} from "./auth.js";

const AGENT_SCOPES = [
  "events:read",
  "events:write",
  "tasks:read",
  "tasks:write",
  "facts:read",
  "facts:rebuild",
  "forward_identity",
  "admin",
] as const;

export type AgentScope = (typeof AGENT_SCOPES)[number];

const AGENT_TOKEN_DIGEST_VERSION = 1;
const AGENT_SCOPE_SET = new Set<AgentScope>(AGENT_SCOPES);

export interface AuthenticatedRequestIdentity {
  readonly authenticatedAgentId: string;
  readonly effectiveAgentId: string;
  readonly forwardedAgentId?: string;
  readonly legacyShared: boolean;
  readonly scopes: readonly AgentScope[];
}

export function toApiAuthenticatedIdentity(
  identity: AuthenticatedRequestIdentity,
): Record<string, unknown> {
  return {
    authenticated_agent_id: identity.authenticatedAgentId,
    effective_agent_id: identity.effectiveAgentId,
    forwarded_agent_id: identity.forwardedAgentId,
    legacy_shared: identity.legacyShared,
    scopes: [...identity.scopes],
  };
}

interface CreatedAgentRecord extends StoredAgentRecord {
  readonly token: string;
}

function orderedUniqueScopes(scopes: readonly AgentScope[]): readonly AgentScope[] {
  const scopeSet = new Set(scopes);
  return AGENT_SCOPES.filter((scope) => scopeSet.has(scope));
}

export function normalizeAgentScopes(
  scopes: readonly string[],
  parameter = "scopes",
): readonly AgentScope[] {
  if (scopes.length === 0) {
    throw new ConfigurationError(`"${parameter}" must include at least one scope.`, 422, {
      parameter,
      value: scopes,
    });
  }

  const normalized: AgentScope[] = scopes.map((scope) => {
    const candidate = scope.trim();
    if (!AGENT_SCOPE_SET.has(candidate as AgentScope)) {
      throw new ConfigurationError(`"${parameter}" contains an unsupported scope.`, 422, {
        parameter,
        value: scope,
        supported_scopes: [...AGENT_SCOPES],
      });
    }

    return candidate as AgentScope;
  });

  return orderedUniqueScopes(normalized);
}

export function assertRequiredScopes(
  identity: AuthenticatedRequestIdentity,
  requiredScopes: readonly AgentScope[],
): void {
  const missing = requiredScopes.filter((scope) => !identity.scopes.includes(scope));
  if (missing.length > 0) {
    throw new PermanentError("Authenticated agent lacks the required scope.", 403, {
      authenticated_agent_id: identity.authenticatedAgentId,
      missing_scopes: missing,
      remediation: {
        action_required:
          "Refresh or replace the agent token with an identity that has the required Runtime scopes, then retry the write.",
        authenticated_agent_id: identity.authenticatedAgentId,
        current_scopes: identity.scopes,
        remediation_kind: "runtime_agent_scope_required",
        required_scopes: requiredScopes,
      },
      required_scopes: requiredScopes,
    });
  }
}

export function applyAuthenticatedWriteContext(
  payload: Record<string, unknown>,
  identity: AuthenticatedRequestIdentity,
): Record<string, unknown> {
  const rawSource = payload.source;
  if (typeof rawSource !== "string" || !rawSource.trim()) {
    throw new ConfigurationError('"source" must be a non-empty string.', 422, {
      field: "source",
      parameter: "source",
      value: rawSource,
    });
  }

  const source = rawSource.trim();
  if (!identity.legacyShared && source !== identity.effectiveAgentId) {
    throw new PermanentError(
      "Authenticated agent cannot write events for a different source.",
      403,
      {
        authenticated_agent_id: identity.authenticatedAgentId,
        effective_agent_id: identity.effectiveAgentId,
        remediation: {
          action_required:
            "Use source equal to the authenticated effective agent, or route the write through an agent with forward_identity.",
          authenticated_agent_id: identity.authenticatedAgentId,
          effective_agent_id: identity.effectiveAgentId,
          remediation_kind: "runtime_write_source_mismatch",
          requested_source: source,
        },
        source,
      },
    );
  }

  const rawContext = payload.context;
  if (rawContext !== undefined && !isPlainObject(rawContext)) {
    throw new ConfigurationError('"context" must be a JSON object when present.', 422, {
      field: "context",
      parameter: "context",
      value: rawContext,
    });
  }

  const context: Record<string, unknown> = {
    ...(isPlainObject(rawContext) ? rawContext : {}),
    auth_mode: identity.legacyShared ? "legacy_shared_key" : "agent_token",
    authenticated_agent_id: identity.authenticatedAgentId,
  };
  if (identity.forwardedAgentId) {
    context.forwarded_agent_id = identity.forwardedAgentId;
  }

  return {
    ...payload,
    context,
    source,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Token lifecycle part C: admin tokens are the ones worth stealing, so they expire by default. */
const ADMIN_TOKEN_DEFAULT_LIFETIME_DAYS = 30;
const MAX_TOKEN_LIFETIME_DAYS = 365;

export class IdentityService {
  private readonly encryptionKey: string;
  private readonly legacySharedApiKey: string;
  private readonly now: () => Date;

  constructor(
    private readonly storage: StorageAdapter,
    config: Pick<RuntimeConfig, "encryptionKey" | "httpApiKey">,
    options: { readonly now?: () => Date } = {},
  ) {
    this.encryptionKey = config.encryptionKey;
    this.legacySharedApiKey = config.httpApiKey;
    this.now = options.now ?? (() => new Date());
  }

  async authenticateRequest(request: Request): Promise<AuthenticatedRequestIdentity> {
    return await authenticateAgentRequest({
      encryptionKey: this.encryptionKey,
      findActiveAgentByTokenDigest: async (tokenDigest) =>
        await this.storage.findActiveAgentByTokenDigest(tokenDigest),
      legacySharedApiKey: this.legacySharedApiKey,
      normalizeAgentScopes,
      now: this.now,
      request,
    });
  }

  async createAgent(input: {
    readonly agentId: string;
    readonly scopes: readonly string[];
    /**
     * Token lifetime in whole days, 1 to 365. Tokens with the admin scope
     * default to ADMIN_TOKEN_DEFAULT_LIFETIME_DAYS; other tokens have no
     * default and never expire unless a lifetime is given (token lifecycle
     * part C, approved 2026-09-25).
     */
    readonly expiresInDays?: number;
  }): Promise<CreatedAgentRecord> {
    const agentId = normalizeAgentId(input.agentId);
    const scopes = normalizeAgentScopes(input.scopes);
    const lifetimeDays = input.expiresInDays
      ?? (scopes.includes("admin") ? ADMIN_TOKEN_DEFAULT_LIFETIME_DAYS : undefined);
    if (
      lifetimeDays !== undefined
      && (!Number.isInteger(lifetimeDays) || lifetimeDays < 1 || lifetimeDays > MAX_TOKEN_LIFETIME_DAYS)
    ) {
      throw new ConfigurationError(
        `Token lifetime must be a whole number of days from 1 to ${MAX_TOKEN_LIFETIME_DAYS}.`,
        422,
        { field: "expires_in_days", value: lifetimeDays },
      );
    }
    const existing = await this.storage.findActiveAgentById(agentId);
    if (existing) {
      throw new ConfigurationError(`Agent "${agentId}" already exists.`, 409, {
        agent_id: agentId,
      });
    }

    const token = createAgentToken(agentId);
    const record = await this.storage.createAgent({
      agentId,
      digestVersion: AGENT_TOKEN_DIGEST_VERSION,
      ...(lifetimeDays !== undefined
        ? { expiresAt: new Date(this.now().getTime() + lifetimeDays * DAY_MS).toISOString() }
        : {}),
      scopes,
      tokenDigest: createAgentTokenDigest(token, this.encryptionKey),
    });

    return {
      ...record,
      scopes: normalizeAgentScopes(record.scopes),
      token,
    };
  }

  async revokeAgent(agentId: string): Promise<StoredAgentRecord> {
    const normalizedAgentId = normalizeAgentId(agentId);
    const record = await this.storage.revokeAgent(normalizedAgentId);
    if (!record) {
      throw new PermanentError(`Agent "${normalizedAgentId}" was not found or is already revoked.`, 404, {
        agent_id: normalizedAgentId,
      });
    }

    return {
      ...record,
      scopes: normalizeAgentScopes(record.scopes),
    };
  }

  async listAgents(options: {
    readonly includeRevoked?: boolean;
  } = {}): Promise<readonly StoredAgentRecord[]> {
    const agents = await this.storage.listAgents(options.includeRevoked === true);
    return agents.map((agent) => ({
      ...agent,
      scopes: normalizeAgentScopes(agent.scopes),
    }));
  }
}
